// Live Shuttleport, Starport Ticket Purchase & Hyperspace Travel Map runtime.
// Wires directly to existing SWG parity codecs & state models:
//   - index.js                     (parseParityMessage)
//   - galaxy-messages.js           (GALAXY_MESSAGE_NAMES, parseEnterTicketPurchaseModeMessage, parsePlanetTravelPointListResponse)
//   - space-messages.js            (SPACE_MESSAGE_OPCODES, parseHyperspaceMessage)
//   - ui-mediators-tier6.js        (TicketTravelModel, SWG_TRAVEL_LIMITS)
//   - ui-mediators-space-custom.js (HyperspaceMapModel, SWG_HYPERSPACE_ZONES)
//
// Pure, zero-host-path, browser/Node-safe ESM (zero Node-only imports or globals).

import { parseParityMessage } from './index.js';
import {
  GALAXY_MESSAGE_NAMES,
  parseEnterTicketPurchaseModeMessage,
  parsePlanetTravelPointListResponse,
} from './galaxy-messages.js';
import {
  SPACE_MESSAGE_OPCODES,
  parseHyperspaceMessage,
} from './space-messages.js';
import {
  SWG_TRAVEL_LIMITS,
  TicketTravelModel,
} from './ui-mediators-tier6.js';
import {
  HyperspaceMapModel,
  SWG_HYPERSPACE_ZONES,
} from './ui-mediators-space-custom.js';

export { SWG_HYPERSPACE_ZONES, SWG_TRAVEL_LIMITS };

export const TRAVEL_MODES = Object.freeze([
  'shuttleport',
  'starport',
  'hyperspace',
]);

export const TRAVEL_LIMITS = Object.freeze({
  maxPlanets: 64,
  maxPointsPerPlanet: 64,
  maxSectors: 64,
  maxHistory: 64,
  maxSubscribers: 64,
  maxFareCredits: 1_000_000_000,
  maxFuel: 100_000,
  defaultFuel: 100,
  defaultMaxFuel: 100,
  defaultCooldownMs: 5_000,
  defaultChargeDurationMs: 0,
  terminalMaxRange: SWG_TRAVEL_LIMITS.terminalMaxRange,
});

// Canonical SWG hyperspace zones with deterministic 3D galaxy map coordinates.
export const DEFAULT_HYPERSPACE_SECTORS = Object.freeze([
  Object.freeze({ id: 'space_corellia', planet: 'corellia', label: 'Corellia System', x: 0, y: 0, z: 0, fuelCost: 15, factionControl: 'rebel' }),
  Object.freeze({ id: 'space_talus', planet: 'talus', label: 'Talus System', x: 180, y: 20, z: 120, fuelCost: 12, factionControl: 'neutral' }),
  Object.freeze({ id: 'space_naboo', planet: 'naboo', label: 'Naboo System', x: -320, y: -40, z: 260, fuelCost: 20, factionControl: 'rebel' }),
  Object.freeze({ id: 'space_rori', planet: 'rori', label: 'Rori System', x: -360, y: -25, z: 310, fuelCost: 18, factionControl: 'neutral' }),
  Object.freeze({ id: 'space_tatooine', planet: 'tatooine', label: 'Tatooine System', x: 420, y: 60, z: -280, fuelCost: 18, factionControl: 'neutral' }),
  Object.freeze({ id: 'space_dantooine', planet: 'dantooine', label: 'Dantooine System', x: -640, y: 90, z: -410, fuelCost: 25, factionControl: 'rebel' }),
  Object.freeze({ id: 'space_dathomir', planet: 'dathomir', label: 'Dathomir System', x: -510, y: 140, z: 590, fuelCost: 28, factionControl: 'imperial' }),
  Object.freeze({ id: 'space_endor', planet: 'endor', label: 'Endor System', x: 740, y: -80, z: 520, fuelCost: 30, factionControl: 'imperial' }),
  Object.freeze({ id: 'space_lok', planet: 'lok', label: 'Lok System', x: 560, y: -110, z: -610, fuelCost: 26, factionControl: 'neutral' }),
  Object.freeze({ id: 'space_yavin4', planet: 'yavin4', label: 'Yavin 4 System', x: 820, y: 160, z: -140, fuelCost: 32, factionControl: 'rebel' }),
  Object.freeze({ id: 'space_kashyyyk', planet: 'kashyyyk', label: 'Kashyyyk System', x: -780, y: 40, z: -120, fuelCost: 30, factionControl: 'imperial' }),
  Object.freeze({ id: 'space_ord_mantell', planet: 'ord_mantell', label: 'Ord Mantell System', x: -140, y: -90, z: -760, fuelCost: 22, factionControl: 'neutral' }),
]);

const MODE_SET = new Set(TRAVEL_MODES);
const ZONE_SET = new Set(SWG_HYPERSPACE_ZONES);
const FACTION_SET = new Set(['rebel', 'imperial', 'neutral']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const HANDLED_GALAXY_TYPES = new Set(
  GALAXY_MESSAGE_NAMES.filter(
    (name) => name === 'EnterTicketPurchaseModeMessage' || name === 'PlanetTravelPointListResponse',
  ),
);
const HANDLED_SPACE_TYPE = 'HyperspaceMessage';
const HYPERSPACE_OPCODE = SPACE_MESSAGE_OPCODES.HyperspaceMessage;

function isForbiddenKey(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim().toLowerCase();
  return FORBIDDEN_KEYS.has(trimmed);
}

function isPlainKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegFinite(value) {
  return isFiniteNum(value) && value >= 0;
}

function sanitizeText(input, maxLength = 64) {
  if (input === null || input === undefined) return '';
  let raw = '';
  if (typeof input === 'string') raw = input;
  else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  } else {
    return '';
  }
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function toSafeKey(raw, prefix = 'tp') {
  if (typeof raw !== 'string' || isForbiddenKey(raw)) return null;
  const cleaned = sanitizeText(raw, 128)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned)) return null;
  const bounded = cleaned.slice(0, 64);
  if (!SAFE_KEY_RE.test(bounded) || FORBIDDEN_KEYS.has(bounded)) {
    return `${prefix}_item`;
  }
  return bounded;
}

function clampInt(value, min, max, fallback) {
  if (!isFiniteNum(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function isDenseArray(value) {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!Object.hasOwn(value, i)) return false;
  }
  return true;
}

function isUsableByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function readU32LE(bytes, offset) {
  if (!isUsableByteView(bytes) || offset < 0 || offset + 4 > bytes.byteLength) return null;
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, code, error, ...extra });
}

function defaultClock() {
  if (typeof globalThis.performance?.now === 'function') return globalThis.performance.now();
  return Date.now();
}

function makeMonotonicReader(clockFn) {
  const fn = typeof clockFn === 'function' ? clockFn : defaultClock;
  let last = -Infinity;
  return (explicitNow) => {
    const raw = explicitNow !== undefined ? explicitNow : fn();
    const val = isFiniteNum(raw) ? raw : (last === -Infinity ? 0 : last);
    if (val < last) return last;
    last = val;
    return val;
  };
}

function freezeCoords(vec) {
  if (!vec || typeof vec !== 'object') return null;
  const { x, y, z } = vec;
  if (!isFiniteNum(x) || !isFiniteNum(y) || !isFiniteNum(z)) return null;
  return Object.freeze({ x, y, z });
}

function distance3D(a, b) {
  if (!a || !b) return 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const d = Math.hypot(dx, dy, dz);
  return isFiniteNum(d) ? d : 0;
}

function round2(value) {
  if (!isFiniteNum(value)) return 0;
  return Math.round(value * 100) / 100;
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeSector(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
  if (!ZONE_SET.has(id) || isForbiddenKey(id)) return null;
  const x = isFiniteNum(raw.x) ? raw.x : 0;
  const y = isFiniteNum(raw.y) ? raw.y : 0;
  const z = isFiniteNum(raw.z) ? raw.z : 0;
  const fuelCost = clampInt(raw.fuelCost, 0, TRAVEL_LIMITS.maxFuel, 15);
  const planet = toSafeKey(raw.planet ?? id.replace(/^space_/, ''), 'planet') ?? id.replace(/^space_/, '');
  const label = sanitizeText(raw.label ?? id, 64) || id;
  const factionControl = FACTION_SET.has(raw.factionControl) ? raw.factionControl : 'neutral';
  return Object.freeze({
    id,
    planet,
    label,
    x,
    y,
    z,
    fuelCost,
    factionControl,
  });
}

function parseWirePacket(bytes) {
  const parsed = parseParityMessage(bytes);
  if (parsed !== undefined) return parsed;
  // Direct fallback for HyperspaceMessage / galaxy travel packets if called on exact opcodes.
  const cmd = readU32LE(bytes, 2);
  if (cmd === HYPERSPACE_OPCODE) return parseHyperspaceMessage(bytes);
  return undefined;
}

export function createTicketTravelMapRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};

  const maxPlanets = clampInt(options.maxPlanets, 1, 256, TRAVEL_LIMITS.maxPlanets);
  const maxPointsPerPlanet = clampInt(options.maxPointsPerPlanet, 1, 256, TRAVEL_LIMITS.maxPointsPerPlanet);
  const maxSectors = clampInt(options.maxSectors, 1, 64, TRAVEL_LIMITS.maxSectors);
  const maxHistory = clampInt(options.maxHistory, 1, 256, TRAVEL_LIMITS.maxHistory);
  const maxSubscribers = clampInt(options.maxSubscribers, 1, 256, TRAVEL_LIMITS.maxSubscribers);
  const maxFuel = clampInt(options.maxFuel, 1, TRAVEL_LIMITS.maxFuel, TRAVEL_LIMITS.defaultMaxFuel);
  const initialFuel = clampInt(options.fuel, 0, maxFuel, maxFuel);
  const cooldownMs = clampInt(options.cooldownMs, 0, 3_600_000, TRAVEL_LIMITS.defaultCooldownMs);
  const chargeDurationMs = clampInt(options.chargeDurationMs, 0, 600_000, TRAVEL_LIMITS.defaultChargeDurationMs);
  const interplanetarySurcharge = clampInt(options.interplanetarySurcharge, 0, TRAVEL_LIMITS.maxFareCredits, 0);
  const initialTerminalDistance = isNonNegFinite(options.terminalDistance)
    ? options.terminalDistance
    : 0;
  const initialMode = typeof options.mode === 'string' && MODE_SET.has(options.mode.trim().toLowerCase())
    ? options.mode.trim().toLowerCase()
    : 'starport';
  const initialSector = typeof options.currentSector === 'string' && ZONE_SET.has(options.currentSector.trim().toLowerCase())
    ? options.currentSector.trim().toLowerCase()
    : 'space_tatooine';
  const clockFn = typeof options.clock === 'function' ? options.clock : defaultClock;
  const readNow = makeMonotonicReader(clockFn);

  // Sector catalog (seeded deterministically from DEFAULT_HYPERSPACE_SECTORS, optional overrides).
  const initialSectorSpecs = [];
  for (const s of DEFAULT_HYPERSPACE_SECTORS) {
    initialSectorSpecs.push(s);
  }
  if (Array.isArray(options.sectors)) {
    for (const raw of options.sectors) {
      const norm = normalizeSector(raw);
      if (!norm) continue;
      const idx = initialSectorSpecs.findIndex((s) => s.id === norm.id);
      if (idx >= 0) initialSectorSpecs[idx] = norm;
      else if (initialSectorSpecs.length < maxSectors) initialSectorSpecs.push(norm);
    }
  }

  let mode = initialMode;
  let ticketTravel = new TicketTravelModel();
  let hyperspaceMap = new HyperspaceMapModel({
    currentZone: initialSector,
    chargeDurationMs,
    clock: clockFn,
  });

  // planet -> Map(pointNameLower -> entry)
  let planetPoints = new Map();
  // pointKey -> entry
  let pointsByKey = new Map();
  // sectorId -> frozen sector entry
  let sectors = new Map();

  let originKey = null;
  let destinationKey = null;
  let roundTrip = false;
  let terminal = Object.freeze({
    active: false,
    planet: null,
    pointName: null,
    instantTravel: false,
  });
  let terminalDistance = initialTerminalDistance;
  let inventoryFreeSlots = clampInt(options.inventoryFreeSlots, 0, 1000, 1);

  let currentSectorId = initialSector;
  let selectedSectorId = null;
  let fuel = initialFuel;
  let cooldownUntilMs = 0;
  let hyperdriveReady = options.hyperdriveReady !== false;
  let inCombat = Boolean(options.inCombat);
  let disrupted = Boolean(options.disrupted);
  let activeHyperspaceMessage = null;

  let purchaseSeq = 0;
  let jumpSeq = 0;
  let lastPurchase = null;
  let purchaseHistory = [];
  let lastJump = null;
  let jumpHistory = [];
  let stats = {
    packetsApplied: 0,
    packetsRejected: 0,
    messagesApplied: 0,
    messagesRejected: 0,
    purchasesCompleted: 0,
    jumpsBuilt: 0,
  };

  const subscribers = new Set();

  function populateSectors() {
    sectors = new Map();
    for (const s of initialSectorSpecs) {
      if (sectors.size >= maxSectors) break;
      sectors.set(s.id, s);
      hyperspaceMap.setZoneControl(s.id, s.factionControl);
      hyperspaceMap.registerPoint(s.id, 'system_center', {
        label: s.label,
        x: s.x,
        y: s.y,
        z: s.z,
      });
    }
  }

  function makePointKey(planet, name) {
    const raw = `tp_${planet}_${name}`;
    const safe = toSafeKey(raw, 'tp');
    if (safe && isPlainKey(safe)) return safe;
    return null;
  }

  function registerTravelPoint(planet, name, position, cost, interplanetary) {
    if (isForbiddenKey(planet) || isForbiddenKey(name)) return null;
    const cleanPlanet = toSafeKey(planet, 'planet');
    const cleanName = sanitizeText(name, 64);
    if (!cleanPlanet || !cleanName) return null;
    if (isForbiddenKey(cleanPlanet) || isForbiddenKey(cleanName)) return null;
    if (!isFiniteNum(cost) || cost < 0 || cost > TRAVEL_LIMITS.maxFareCredits) return null;
    const coords = position ? freezeCoords(position) : Object.freeze({ x: 0, y: 0, z: 0 });
    if (!coords) return null;

    let map = planetPoints.get(cleanPlanet);
    if (!map) {
      if (planetPoints.size >= maxPlanets) return null;
      map = new Map();
      planetPoints.set(cleanPlanet, map);
    }

    const nameKey = cleanName.toLowerCase();
    if (!map.has(nameKey) && map.size >= maxPointsPerPlanet) return null;

    const existing = map.get(nameKey);
    const pointKey = existing?.key ?? makePointKey(cleanPlanet, nameKey);
    if (!pointKey) return null;

    // Avoid key collisions when two distinct point names sanitize to the same key.
    const existingByKey = pointsByKey.get(pointKey);
    if (existingByKey && (existingByKey.planet !== cleanPlanet || existingByKey.name.toLowerCase() !== nameKey)) {
      return null;
    }

    const isInterplanetary = Boolean(interplanetary);
    const intCost = Math.trunc(cost);
    const entry = Object.freeze({
      key: pointKey,
      planet: cleanPlanet,
      name: cleanName,
      x: coords.x,
      y: coords.y,
      z: coords.z,
      cost: intCost,
      interplanetary: isInterplanetary,
      kind: isInterplanetary ? 'starport' : 'shuttleport',
      shuttlePresent: true,
    });

    const registered = ticketTravel.registerPoint({
      key: entry.key,
      planet: entry.planet,
      name: entry.name,
      cost: entry.cost,
      interplanetary: entry.interplanetary,
      shuttlePresent: entry.shuttlePresent,
    });
    if (!registered) return null;

    map.set(nameKey, entry);
    pointsByKey.set(entry.key, entry);
    return entry;
  }

  function findPoint(planet, point) {
    if (isForbiddenKey(planet) || (point !== undefined && point !== null && isForbiddenKey(point))) {
      return { error: fail('invalid_key', 'Prototype or unsafe key rejected.') };
    }
    if (typeof planet !== 'string' || !planet.trim()) {
      return { error: fail('invalid_planet', 'Planet name is required.') };
    }
    const cleanPlanet = toSafeKey(planet, 'planet');
    if (!cleanPlanet) {
      return { error: fail('invalid_planet', 'Planet name is invalid.') };
    }
    const map = planetPoints.get(cleanPlanet);
    if (!map || map.size === 0) {
      return { error: fail('unknown_point', `No travel points registered for planet "${cleanPlanet}".`) };
    }
    if (point === undefined || point === null || point === '') {
      const sorted = [...map.values()].sort((a, b) => compareText(a.name.toLowerCase(), b.name.toLowerCase()));
      const preferred = mode === 'starport'
        ? (sorted.find((p) => p.interplanetary) ?? sorted[0])
        : (sorted.find((p) => !p.interplanetary) ?? sorted[0]);
      return { entry: preferred };
    }
    if (typeof point !== 'string') {
      return { error: fail('invalid_point', 'Travel point name must be a string.') };
    }
    const trimmed = sanitizeText(point, 64);
    const direct = map.get(trimmed.toLowerCase());
    if (direct) return { entry: direct };
    const byKey = pointsByKey.get(trimmed);
    if (byKey && byKey.planet === cleanPlanet) return { entry: byKey };
    return { error: fail('unknown_point', `Travel point "${trimmed}" not found on "${cleanPlanet}".`) };
  }

  function pushBounded(list, item) {
    if (list.length >= maxHistory) list.shift();
    list.push(item);
  }

  function syncHyperspaceClock(now) {
    const t = readNow(now);
    const hs = hyperspaceMap.tick({ now: t });
    if (hs.state === 'jumping' && chargeDurationMs > 0 && hyperspaceMap.completeArrival()) {
      currentSectorId = hyperspaceMap.getSnapshot({ now: t }).currentZone;
    }
    return t;
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays healthy.
      }
    }
  }

  function setMode(nextMode) {
    if (typeof nextMode !== 'string') {
      return fail('invalid_mode', 'Mode must be a string.');
    }
    const normalized = nextMode.trim().toLowerCase();
    if (!MODE_SET.has(normalized)) {
      return fail('invalid_mode', `Unsupported travel mode: "${sanitizeText(nextMode, 32)}".`);
    }
    mode = normalized;
    emit();
    return ok({ mode });
  }

  function selectOrigin(planet, point) {
    const res = findPoint(planet, point);
    if (res.error) return res.error;
    const check = ticketTravel.selectDeparture(res.entry.key);
    if (!check.ok) return check;
    originKey = res.entry.key;
    emit();
    return ok({ origin: res.entry });
  }

  function selectDestination(planet, point) {
    const res = findPoint(planet, point);
    if (res.error) return res.error;
    const check = ticketTravel.selectDestination(res.entry.key);
    if (!check.ok) return check;
    destinationKey = res.entry.key;
    emit();
    return ok({ destination: res.entry });
  }

  function toggleRoundTrip(flag) {
    if (flag === undefined) {
      roundTrip = !roundTrip;
    } else {
      roundTrip = Boolean(flag);
    }
    emit();
    return ok({ roundTrip });
  }

  function computeQuoteInternal() {
    if (!originKey || !destinationKey) {
      return fail('incomplete_route', 'Both origin and destination must be selected.');
    }
    const origin = pointsByKey.get(originKey);
    const destination = pointsByKey.get(destinationKey);
    if (!origin || !destination) {
      return fail('unknown_point', 'Selected travel point no longer exists.');
    }
    if (origin.key === destination.key) {
      return fail('same_location', 'Origin and destination cannot be identical.');
    }

    const isInterplanetary = origin.planet !== destination.planet;
    if (mode === 'shuttleport' && isInterplanetary) {
      return fail('shuttleport_intraplanet_only', 'Shuttleport mode supports intra-planetary routes only.');
    }

    // Reuse TicketTravelModel's terminal range, slot, and interplanetary validation.
    const modelCheck = ticketTravel.validatePurchase({
      availableCredits: Number.MAX_SAFE_INTEGER,
      inventoryFreeSlots,
      terminalDistance,
    });
    if (!modelCheck.ok) {
      return modelCheck;
    }

    const baseFare = modelCheck.ticket.cost;
    const surcharge = isInterplanetary ? interplanetarySurcharge : 0;
    const oneWayFare = baseFare + surcharge;
    if (!Number.isSafeInteger(oneWayFare) || oneWayFare < 0) {
      return fail('price_overflow', 'Ticket fare exceeds safe integer bounds.');
    }
    const totalFare = roundTrip ? oneWayFare * 2 : oneWayFare;
    if (!Number.isSafeInteger(totalFare) || totalFare < 0) {
      return fail('price_overflow', 'Round-trip fare exceeds safe integer bounds.');
    }

    const dist = isInterplanetary ? 0 : round2(distance3D(origin, destination));
    const instantEligible = ticketTravel.checkInstantTravel({
      hasTicket: true,
      inCombat,
      cooldownReady: readNow() >= cooldownUntilMs,
    }).ok;

    return ok({
      quote: Object.freeze({
        mode,
        routeType: isInterplanetary ? 'interplanetary' : 'intraplanetary',
        origin,
        destination,
        roundTrip,
        baseFare,
        interplanetarySurcharge: surcharge,
        oneWayFare,
        totalFare,
        distance: dist,
        terminalDistance,
        instantTravelEligible: instantEligible,
      }),
    });
  }

  function buildPurchaseQuote() {
    return computeQuoteInternal();
  }

  function commitTicketPurchase(creditsAvailable) {
    if (!isFiniteNum(creditsAvailable) || creditsAvailable < 0) {
      return fail('invalid_credits', 'Available credits must be a finite non-negative number.');
    }
    const quoteRes = computeQuoteInternal();
    if (!quoteRes.ok) return quoteRes;
    const { quote } = quoteRes;

    const modelCheck = ticketTravel.validatePurchase({
      availableCredits: creditsAvailable,
      inventoryFreeSlots,
      terminalDistance,
    });
    if (!modelCheck.ok) return modelCheck;

    if (creditsAvailable < quote.totalFare) {
      return fail('insufficient_credits', 'Insufficient credits for ticket.', {
        required: quote.totalFare,
        available: creditsAvailable,
      });
    }

    const remainingCredits = creditsAvailable - quote.totalFare;
    if (!isFiniteNum(remainingCredits) || remainingCredits < 0) {
      return fail('invalid_credits', 'Computed remaining credits are invalid.');
    }

    purchaseSeq += 1;
    stats.purchasesCompleted += 1;
    const ticket = Object.freeze({
      ticketId: `tkt_${purchaseSeq}`,
      mode: quote.mode,
      routeType: quote.routeType,
      origin: quote.origin,
      destination: quote.destination,
      roundTrip: quote.roundTrip,
      oneWayFare: quote.oneWayFare,
      totalFare: quote.totalFare,
      remainingCredits,
      timestampMs: readNow(),
    });
    lastPurchase = ticket;
    pushBounded(purchaseHistory, ticket);
    emit();
    return ok({ ticket, remainingCredits });
  }

  function selectHyperspaceSector(sectorId) {
    if (typeof sectorId !== 'string' || !sectorId.trim() || isForbiddenKey(sectorId)) {
      return fail('invalid_sector', 'Hyperspace sector ID is invalid.');
    }
    const id = sectorId.trim().toLowerCase();
    const sector = sectors.get(id);
    if (!sector) {
      return fail('unknown_sector', `Unknown hyperspace sector: "${sanitizeText(id, 48)}".`);
    }
    const res = hyperspaceMap.selectDestination(sector.id);
    if (!res.ok) return res;
    selectedSectorId = sector.id;
    emit();
    return ok({ sector });
  }

  function buildHyperspaceJump(sectorId) {
    const now = syncHyperspaceClock();
    let targetId = selectedSectorId;
    if (sectorId !== undefined && sectorId !== null) {
      if (typeof sectorId !== 'string' || !sectorId.trim() || isForbiddenKey(sectorId)) {
        return fail('invalid_sector', 'Hyperspace sector ID is invalid.');
      }
      targetId = sectorId.trim().toLowerCase();
    }
    if (!targetId) {
      return fail('no_destination', 'No destination hyperspace sector selected.');
    }
    const target = sectors.get(targetId);
    if (!target) {
      return fail('unknown_sector', `Unknown hyperspace sector: "${sanitizeText(targetId, 48)}".`);
    }
    const origin = sectors.get(currentSectorId);
    if (target.id === currentSectorId) {
      return fail('same_zone', 'Already in selected hyperspace sector.');
    }

    // Ensure HyperspaceMapModel points to the target sector for eligibility validation.
    const prevSelected = selectedSectorId;
    const selRes = hyperspaceMap.selectDestination(target.id);
    if (!selRes.ok) return selRes;

    const elig = hyperspaceMap.checkRouteEligibility({
      hyperdriveReady,
      inCombat,
      disrupted,
    });
    if (!elig.ok) {
      if (prevSelected && prevSelected !== target.id && sectors.has(prevSelected)) {
        hyperspaceMap.selectDestination(prevSelected);
      }
      return elig;
    }

    const cooldownRemainingMs = Math.max(0, cooldownUntilMs - now);
    if (cooldownRemainingMs > 0) {
      if (prevSelected && prevSelected !== target.id && sectors.has(prevSelected)) {
        hyperspaceMap.selectDestination(prevSelected);
      }
      return fail('on_cooldown', 'Hyperdrive is still cooling down.', {
        cooldownRemainingMs,
      });
    }

    const fuelCost = target.fuelCost;
    if (!isFiniteNum(fuel) || fuel < fuelCost) {
      if (prevSelected && prevSelected !== target.id && sectors.has(prevSelected)) {
        hyperspaceMap.selectDestination(prevSelected);
      }
      return fail('insufficient_fuel', 'Insufficient hyperdrive fuel for jump.', {
        required: fuelCost,
        available: fuel,
      });
    }

    const startRes = hyperspaceMap.startJump({ hyperdriveReady, inCombat, disrupted }, { now });
    if (!startRes.ok) return startRes;

    selectedSectorId = target.id;
    fuel = Math.max(0, fuel - fuelCost);
    cooldownUntilMs = now + cooldownMs;

    if (chargeDurationMs === 0) {
      hyperspaceMap.completeArrival();
      currentSectorId = target.id;
    }

    jumpSeq += 1;
    stats.jumpsBuilt += 1;
    const dist = origin ? round2(distance3D(origin, target)) : 0;
    const jump = Object.freeze({
      jumpId: `hyp_${jumpSeq}`,
      fromSectorId: origin?.id ?? currentSectorId,
      toSectorId: target.id,
      label: target.label,
      coordinates: Object.freeze({ x: target.x, y: target.y, z: target.z }),
      distance: dist,
      fuelCost,
      fuelRemaining: fuel,
      factionControl: target.factionControl,
      chargeDurationMs,
      cooldownMs,
      cooldownReadyAtMs: cooldownUntilMs,
      timestampMs: now,
    });
    lastJump = jump;
    pushBounded(jumpHistory, jump);
    emit();
    return ok({ jump });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      stats.messagesRejected += 1;
      return fail('invalid_message', 'Message must be an object with a string type.');
    }

    if (msg.type === 'EnterTicketPurchaseModeMessage') {
      if (isForbiddenKey(msg.planetName) || isForbiddenKey(msg.travelPointName)) {
        stats.messagesRejected += 1;
        return fail('invalid_key', 'Prototype or unsafe key rejected.');
      }
      const planet = toSafeKey(msg.planetName, 'planet');
      const pointName = sanitizeText(msg.travelPointName, 64);
      if (!planet || !pointName) {
        stats.messagesRejected += 1;
        return fail('invalid_message', 'EnterTicketPurchaseModeMessage requires planetName and travelPointName.');
      }
      const instantTravel = Boolean(msg.instantTravel);
      terminal = Object.freeze({
        active: true,
        planet,
        pointName,
        instantTravel,
      });

      const found = findPoint(planet, pointName);
      if (found.entry) {
        originKey = found.entry.key;
        ticketTravel.selectDeparture(found.entry.key);
        mode = found.entry.interplanetary ? 'starport' : 'shuttleport';
      } else {
        mode = instantTravel ? 'starport' : 'shuttleport';
      }
      stats.messagesApplied += 1;
      emit();
      return ok({ handled: true, type: msg.type, terminal });
    }

    if (msg.type === 'PlanetTravelPointListResponse') {
      if (isForbiddenKey(msg.planetName)) {
        stats.messagesRejected += 1;
        return fail('invalid_key', 'Prototype or unsafe planet key rejected.');
      }
      const planet = toSafeKey(msg.planetName, 'planet');
      const names = msg.travelPointNameList;
      const positions = msg.travelPointPointList;
      const costs = msg.travelPointCostList;
      const interplanetary = msg.travelPointInterplanetaryList;
      if (
        !planet ||
        !isDenseArray(names) ||
        !isDenseArray(positions) ||
        !isDenseArray(costs) ||
        !isDenseArray(interplanetary)
      ) {
        stats.messagesRejected += 1;
        return fail('invalid_message', 'PlanetTravelPointListResponse requires dense parallel arrays.');
      }
      const count = names.length;
      if (positions.length !== count || costs.length !== count || interplanetary.length !== count) {
        stats.messagesRejected += 1;
        return fail('length_mismatch', 'PlanetTravelPointListResponse array lengths must match.');
      }

      let added = 0;
      let skipped = 0;
      for (let i = 0; i < count; i += 1) {
        const entry = registerTravelPoint(planet, names[i], positions[i], costs[i], interplanetary[i]);
        if (entry) added += 1;
        else skipped += 1;
      }

      // If a pending terminal origin belongs to this planet, resolve it now.
      if (terminal.active && terminal.planet === planet && terminal.pointName) {
        const match = findPoint(planet, terminal.pointName);
        if (match.entry) {
          originKey = match.entry.key;
          ticketTravel.selectDeparture(match.entry.key);
          mode = match.entry.interplanetary ? 'starport' : 'shuttleport';
        }
      }

      stats.messagesApplied += 1;
      emit();
      return ok({ handled: true, type: msg.type, planet, added, skipped });
    }

    if (msg.type === HANDLED_SPACE_TYPE) {
      const ownerRaw = msg.ownerId;
      if (
        (typeof ownerRaw !== 'string' && typeof ownerRaw !== 'number' && typeof ownerRaw !== 'bigint') ||
        isForbiddenKey(String(ownerRaw))
      ) {
        stats.messagesRejected += 1;
        return fail('invalid_owner', 'HyperspaceMessage requires a valid ownerId.');
      }
      const ownerId = sanitizeText(ownerRaw, 64);
      if (!ownerId) {
        stats.messagesRejected += 1;
        return fail('invalid_owner', 'HyperspaceMessage ownerId cannot be empty.');
      }
      const now = syncHyperspaceClock();
      const prevCount = activeHyperspaceMessage?.ownerId === ownerId ? activeHyperspaceMessage.count : 0;
      activeHyperspaceMessage = Object.freeze({
        ownerId,
        active: true,
        count: prevCount + 1,
        timestampMs: now,
      });
      stats.messagesApplied += 1;
      emit();
      return ok({ handled: true, type: msg.type, hyperspace: activeHyperspaceMessage });
    }

    return ok({ handled: false, type: msg.type });
  }

  function applyPacket(bytes) {
    if (!isUsableByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsRejected += 1;
      return fail('invalid_packet', 'Packet must be a non-detached Uint8Array of at least 6 bytes.');
    }

    let parsed;
    try {
      parsed = parseWirePacket(bytes);
    } catch {
      stats.packetsRejected += 1;
      return fail('protocol_error', 'Failed to decode wire packet.');
    }

    if (!parsed || typeof parsed !== 'object') {
      return ok({ handled: false, type: null });
    }

    // Re-validate explicitly via module-specific codecs when dispatching travel/hyperspace packets.
    if (parsed.type === 'EnterTicketPurchaseModeMessage') {
      try {
        parsed = parseEnterTicketPurchaseModeMessage(bytes);
      } catch {
        stats.packetsRejected += 1;
        return fail('protocol_error', 'Malformed EnterTicketPurchaseModeMessage.');
      }
    } else if (parsed.type === 'PlanetTravelPointListResponse') {
      try {
        parsed = parsePlanetTravelPointListResponse(bytes);
      } catch {
        stats.packetsRejected += 1;
        return fail('protocol_error', 'Malformed PlanetTravelPointListResponse.');
      }
    } else if (parsed.type === HANDLED_SPACE_TYPE) {
      try {
        parsed = parseHyperspaceMessage(bytes);
      } catch {
        stats.packetsRejected += 1;
        return fail('protocol_error', 'Malformed HyperspaceMessage.');
      }
    } else if (!HANDLED_GALAXY_TYPES.has(parsed.type)) {
      return ok({ handled: false, type: parsed.type ?? null });
    }

    const res = applyMessage(parsed);
    if (res.ok && res.handled) stats.packetsApplied += 1;
    else if (!res.ok) stats.packetsRejected += 1;
    return res;
  }

  function getSnapshot() {
    const now = syncHyperspaceClock();
    const planets = [...planetPoints.keys()].sort(compareText);
    const travelPoints = [...pointsByKey.values()].sort(
      (a, b) => compareText(a.planet, b.planet) || compareText(a.name.toLowerCase(), b.name.toLowerCase()),
    );
    const sectorList = [...sectors.values()].sort((a, b) => compareText(a.id, b.id));
    const origin = originKey ? (pointsByKey.get(originKey) ?? null) : null;
    const destination = destinationKey ? (pointsByKey.get(destinationKey) ?? null) : null;
    const quoteResult = origin && destination ? computeQuoteInternal() : null;
    const cooldownRemainingMs = Math.max(0, cooldownUntilMs - now);
    const hsSnap = hyperspaceMap.getSnapshot({ now });

    return Object.freeze({
      mode,
      terminal,
      terminalDistance,
      planets: Object.freeze(planets),
      travelPoints: Object.freeze(travelPoints),
      origin,
      destination,
      roundTrip,
      quote: quoteResult?.ok ? quoteResult.quote : null,
      quoteError: quoteResult && !quoteResult.ok ? quoteResult.code : null,
      lastPurchase,
      purchaseHistory: Object.freeze([...purchaseHistory]),
      sectors: Object.freeze(sectorList),
      currentSectorId,
      selectedSectorId,
      selectedSector: selectedSectorId ? (sectors.get(selectedSectorId) ?? null) : null,
      fuel,
      maxFuel,
      cooldownMs,
      cooldownRemainingMs,
      cooldownReady: cooldownRemainingMs === 0,
      hyperdriveReady,
      inCombat,
      disrupted,
      hyperspaceState: hsSnap,
      hyperspaceMessage: activeHyperspaceMessage,
      lastJump,
      jumpHistory: Object.freeze([...jumpHistory]),
      stats: Object.freeze({ ...stats }),
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) return () => {};
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    mode = initialMode;
    ticketTravel = new TicketTravelModel();
    hyperspaceMap = new HyperspaceMapModel({
      currentZone: initialSector,
      chargeDurationMs,
      clock: clockFn,
    });
    planetPoints = new Map();
    pointsByKey = new Map();
    populateSectors();

    originKey = null;
    destinationKey = null;
    roundTrip = false;
    terminal = Object.freeze({
      active: false,
      planet: null,
      pointName: null,
      instantTravel: false,
    });
    terminalDistance = initialTerminalDistance;
    inventoryFreeSlots = clampInt(options.inventoryFreeSlots, 0, 1000, 1);

    currentSectorId = initialSector;
    selectedSectorId = null;
    fuel = initialFuel;
    cooldownUntilMs = 0;
    hyperdriveReady = options.hyperdriveReady !== false;
    inCombat = Boolean(options.inCombat);
    disrupted = Boolean(options.disrupted);
    activeHyperspaceMessage = null;

    purchaseSeq = 0;
    jumpSeq = 0;
    lastPurchase = null;
    purchaseHistory = [];
    lastJump = null;
    jumpHistory = [];
    stats = {
      packetsApplied: 0,
      packetsRejected: 0,
      messagesApplied: 0,
      messagesRejected: 0,
      purchasesCompleted: 0,
      jumpsBuilt: 0,
    };

    if (Array.isArray(options.travelPoints)) {
      for (const p of options.travelPoints) {
        if (!p || typeof p !== 'object') continue;
        registerTravelPoint(p.planet, p.name, p.position ?? { x: p.x, y: p.y, z: p.z }, p.cost ?? 0, p.interplanetary);
      }
    }
    emit();
  }

  // Initial seed.
  populateSectors();
  if (Array.isArray(options.travelPoints)) {
    for (const p of options.travelPoints) {
      if (!p || typeof p !== 'object') continue;
      registerTravelPoint(p.planet, p.name, p.position ?? { x: p.x, y: p.y, z: p.z }, p.cost ?? 0, p.interplanetary);
    }
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    setMode,
    selectOrigin,
    selectDestination,
    toggleRoundTrip,
    buildPurchaseQuote,
    commitTicketPurchase,
    selectHyperspaceSector,
    buildHyperspaceJump,
    getSnapshot,
    subscribe,
    reset,
  });
}

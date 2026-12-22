// Live Space Stations, Repair Docks & Hyperspace Toll Network runtime.
// Wires directly to:
//   - index.js                     (parseParityMessage, getParityWireOwner)
//   - space-messages.js            (SPACE_MESSAGE_OPCODES, parseHyperspaceMessage, SpaceFlightTracker)
//   - ui-mediators-space-custom.js (SWG_HYPERSPACE_ZONES)
//   - ui-mediators.js              (SAFE_KEY_RE)
//
// Pure, zero-host-path, browser/Node-safe ESM (zero Node-only imports or globals).

import { getParityWireOwner, parseParityMessage } from './index.js';
import {
  SPACE_MESSAGE_OPCODES,
  SpaceFlightTracker,
  parseHyperspaceMessage,
} from './space-messages.js';
import { SWG_HYPERSPACE_ZONES } from './ui-mediators-space-custom.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export { SWG_HYPERSPACE_ZONES };

export const STATION_FACTIONS = Object.freeze(['neutral', 'rebel', 'imperial']);

export const DOCK_LIMITS = Object.freeze({
  maxStations: 32,
  maxSlots: 32,
  maxPortsPerStation: 16,
  maxCredits: 1_000_000_000,
  maxHistory: 64,
  maxSubscribers: 64,
  maxCoord: 1_000_000,
  maxPoolValue: 1_000_000,
  defaultDockCooldownMs: 3_000,
  defaultLandCooldownMs: 5_000,
  defaultDockingRange: 600,
  defaultCredits: 5_000,
  destroyedSurchargeMultiplier: 1.25,
  friendlyDiscountMultiplier: 0.85,
});

const HYPERSPACE_ZONE_SET = new Set(SWG_HYPERSPACE_ZONES);
const FACTION_SET = new Set(STATION_FACTIONS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const HYPERSPACE_OPCODE = SPACE_MESSAGE_OPCODES.HyperspaceMessage;
const TRACKER_TYPES = new Set(Object.keys(SPACE_MESSAGE_OPCODES));

function makePort(planet, starport, label, feeCredits = 0) {
  return Object.freeze({ planet, starport, label, feeCredits });
}

// Canonical SWG JTL space stations covering every SWG_HYPERSPACE_ZONES sector.
export const DEFAULT_SPACE_STATIONS = Object.freeze([
  Object.freeze({
    id: 'tatooine_station',
    name: 'Tatooine Space Station',
    zone: 'space_tatooine',
    position: Object.freeze({ x: 0, y: 0, z: 0 }),
    dockingRange: 600,
    faction: 'neutral',
    tollCredits: 100,
    repairRatePerHp: 1.0,
    refuelRatePerUnit: 1.0,
    landingPorts: Object.freeze([
      makePort('tatooine', 'mos_eisley', 'Mos Eisley Starport', 50),
      makePort('tatooine', 'bestine', 'Bestine Starport', 50),
      makePort('tatooine', 'mos_entha', 'Mos Entha Starport', 50),
      makePort('tatooine', 'mos_espa', 'Mos Espa Starport', 50),
    ]),
  }),
  Object.freeze({
    id: 'corellia_station',
    name: 'Corellia Space Station',
    zone: 'space_corellia',
    position: Object.freeze({ x: 1200, y: 150, z: -800 }),
    dockingRange: 650,
    faction: 'rebel',
    tollCredits: 150,
    repairRatePerHp: 1.2,
    refuelRatePerUnit: 1.0,
    landingPorts: Object.freeze([
      makePort('corellia', 'coronet', 'Coronet Starport', 75),
      makePort('corellia', 'tyrena', 'Tyrena Starport', 75),
      makePort('corellia', 'kor_vella', 'Kor Vella Starport', 75),
      makePort('corellia', 'doaba_guerfel', 'Doaba Guerfel Starport', 75),
    ]),
  }),
  Object.freeze({
    id: 'naboo_station',
    name: 'Naboo Space Station',
    zone: 'space_naboo',
    position: Object.freeze({ x: -900, y: 100, z: 600 }),
    dockingRange: 650,
    faction: 'rebel',
    tollCredits: 150,
    repairRatePerHp: 1.15,
    refuelRatePerUnit: 1.0,
    landingPorts: Object.freeze([
      makePort('naboo', 'theed', 'Theed Spaceport', 75),
      makePort('naboo', 'moenia', 'Moenia Starport', 60),
      makePort('naboo', 'keren', 'Keren Starport', 60),
      makePort('naboo', 'kaadara', 'Kaadara Starport', 60),
    ]),
  }),
  Object.freeze({
    id: 'rori_station',
    name: 'Rori Space Station',
    zone: 'space_rori',
    position: Object.freeze({ x: -400, y: -120, z: 950 }),
    dockingRange: 600,
    faction: 'neutral',
    tollCredits: 120,
    repairRatePerHp: 1.1,
    refuelRatePerUnit: 1.0,
    landingPorts: Object.freeze([
      makePort('rori', 'narmle', 'Narmle Starport', 60),
      makePort('rori', 'restuss', 'Restuss Starport', 60),
    ]),
  }),
  Object.freeze({
    id: 'talus_station',
    name: 'Talus Space Station',
    zone: 'space_talus',
    position: Object.freeze({ x: 1450, y: -80, z: 320 }),
    dockingRange: 600,
    faction: 'neutral',
    tollCredits: 120,
    repairRatePerHp: 1.1,
    refuelRatePerUnit: 1.0,
    landingPorts: Object.freeze([
      makePort('talus', 'dearic', 'Dearic Starport', 60),
      makePort('talus', 'nashal', 'Nashal Starport', 60),
    ]),
  }),
  Object.freeze({
    id: 'lok_station',
    name: 'Lok Space Station',
    zone: 'space_lok',
    position: Object.freeze({ x: 600, y: -250, z: -1500 }),
    dockingRange: 550,
    faction: 'neutral',
    tollCredits: 200,
    repairRatePerHp: 1.5,
    refuelRatePerUnit: 1.25,
    landingPorts: Object.freeze([
      makePort('lok', 'nyms_stronghold', "Nym's Stronghold Starport", 100),
    ]),
  }),
  Object.freeze({
    id: 'dantooine_station',
    name: 'Dantooine Space Station',
    zone: 'space_dantooine',
    position: Object.freeze({ x: -1600, y: 200, z: -1100 }),
    dockingRange: 600,
    faction: 'rebel',
    tollCredits: 220,
    repairRatePerHp: 1.35,
    refuelRatePerUnit: 1.15,
    landingPorts: Object.freeze([
      makePort('dantooine', 'agro_outpost', 'Agro Outpost Landing', 90),
      makePort('dantooine', 'mining_outpost', 'Mining Outpost Landing', 90),
      makePort('dantooine', 'imperial_outpost', 'Imperial Outpost Landing', 90),
    ]),
  }),
  Object.freeze({
    id: 'dathomir_station',
    name: 'Dathomir Space Station',
    zone: 'space_dathomir',
    position: Object.freeze({ x: -1350, y: 310, z: 1420 }),
    dockingRange: 550,
    faction: 'imperial',
    tollCredits: 280,
    repairRatePerHp: 1.6,
    refuelRatePerUnit: 1.3,
    landingPorts: Object.freeze([
      makePort('dathomir', 'science_outpost', 'Science Outpost Landing', 120),
      makePort('dathomir', 'trade_outpost', 'Trade Outpost Landing', 120),
    ]),
  }),
  Object.freeze({
    id: 'endor_station',
    name: 'Endor Space Station',
    zone: 'space_endor',
    position: Object.freeze({ x: 1850, y: -180, z: 1250 }),
    dockingRange: 600,
    faction: 'imperial',
    tollCredits: 300,
    repairRatePerHp: 1.55,
    refuelRatePerUnit: 1.25,
    landingPorts: Object.freeze([
      makePort('endor', 'smuggler_outpost', 'Smuggler Outpost Landing', 125),
      makePort('endor', 'research_outpost', 'Research Outpost Landing', 125),
    ]),
  }),
  Object.freeze({
    id: 'yavin4_station',
    name: 'Yavin 4 Space Station',
    zone: 'space_yavin4',
    position: Object.freeze({ x: 2100, y: 400, z: -350 }),
    dockingRange: 600,
    faction: 'rebel',
    tollCredits: 260,
    repairRatePerHp: 1.45,
    refuelRatePerUnit: 1.2,
    landingPorts: Object.freeze([
      makePort('yavin4', 'labor_outpost', 'Labor Outpost Landing', 110),
      makePort('yavin4', 'mining_outpost', 'Mining Outpost Landing', 110),
    ]),
  }),
  Object.freeze({
    id: 'kashyyyk_station',
    name: 'Kashyyyk Space Station',
    zone: 'space_kashyyyk',
    position: Object.freeze({ x: -1950, y: 80, z: -260 }),
    dockingRange: 650,
    faction: 'imperial',
    tollCredits: 250,
    repairRatePerHp: 1.4,
    refuelRatePerUnit: 1.2,
    landingPorts: Object.freeze([
      makePort('kashyyyk', 'kachirho', 'Kachirho Spaceport', 100),
    ]),
  }),
  Object.freeze({
    id: 'ord_mantell_station',
    name: 'Ord Mantell Space Station',
    zone: 'space_ord_mantell',
    position: Object.freeze({ x: -300, y: -220, z: -1800 }),
    dockingRange: 600,
    faction: 'neutral',
    tollCredits: 180,
    repairRatePerHp: 1.25,
    refuelRatePerUnit: 1.1,
    landingPorts: Object.freeze([
      makePort('ord_mantell', 'station_terminal', 'Ord Mantell Docking Bay', 80),
    ]),
  }),
]);

export const DEFAULT_SHIP_COMPONENTS = Object.freeze([
  Object.freeze({ slot: 'hull', label: 'Chassis Hull', kind: 'hull', hp: 620, maxHp: 1000, destroyed: false }),
  Object.freeze({ slot: 'reactor', label: 'Mk II Reactor', kind: 'reactor', hp: 380, maxHp: 500, destroyed: false }),
  Object.freeze({ slot: 'engine', label: 'Ion Drive Engine', kind: 'engine', hp: 450, maxHp: 450, destroyed: false }),
  Object.freeze({ slot: 'shield_0', label: 'Deflector Shield', kind: 'shield', hp: 200, maxHp: 400, destroyed: false }),
  Object.freeze({ slot: 'armor_0', label: 'Fore Armor Plate', kind: 'armor', hp: 0, maxHp: 350, destroyed: true }),
  Object.freeze({ slot: 'armor_1', label: 'Aft Armor Plate', kind: 'armor', hp: 310, maxHp: 350, destroyed: false }),
  Object.freeze({ slot: 'weapon_0', label: 'Laser Cannon', kind: 'weapon', hp: 240, maxHp: 300, destroyed: false }),
]);

function isForbiddenKey(raw) {
  if (typeof raw !== 'string') return false;
  return FORBIDDEN_KEYS.has(raw) || FORBIDDEN_KEYS.has(raw.trim().toLowerCase());
}

function isPlainKey(value) {
  return typeof value === 'string' && !isForbiddenKey(value) && SAFE_KEY_RE.test(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegFinite(value) {
  return isFiniteNum(value) && value >= 0;
}

function clamp(value, min, max) {
  if (!isFiniteNum(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, min, max, fallback) {
  if (!isFiniteNum(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function sanitizeText(input, maxLength = 64) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'boolean') return '';
  const raw = String(input);
  if (!raw) return '';
  const cleaned = raw
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (k === 'length' && Array.isArray(value)) continue;
    const desc = Object.getOwnPropertyDescriptor(value, k);
    if (desc && 'value' in desc) {
      deepFreeze(desc.value, seen);
    }
  }
  return Object.freeze(value);
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function defaultClock() {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function validateCoords(pos) {
  if (!pos || typeof pos !== 'object') return null;
  const { x, y, z } = pos;
  if (!isFiniteNum(x) || !isFiniteNum(y) || !isFiniteNum(z)) return null;
  if (
    Math.abs(x) > DOCK_LIMITS.maxCoord ||
    Math.abs(y) > DOCK_LIMITS.maxCoord ||
    Math.abs(z) > DOCK_LIMITS.maxCoord
  ) {
    return null;
  }
  return { x, y, z };
}

function distance3D(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function isFactionHostile(playerFaction, stationFaction) {
  if (playerFaction === 'rebel' && stationFaction === 'imperial') return true;
  if (playerFaction === 'imperial' && stationFaction === 'rebel') return true;
  return false;
}

function factionCostMultiplier(playerFaction, stationFaction) {
  if (stationFaction !== 'neutral' && playerFaction === stationFaction) {
    return DOCK_LIMITS.friendlyDiscountMultiplier;
  }
  return 1;
}

function normalizePort(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isPlainKey(raw.planet) || !isPlainKey(raw.starport)) return null;
  const feeCredits = clampInt(raw.feeCredits ?? 0, 0, DOCK_LIMITS.maxCredits, 0);
  const label = sanitizeText(raw.label ?? raw.starport, 64) || raw.starport;
  return Object.freeze({
    planet: raw.planet,
    starport: raw.starport,
    label,
    feeCredits,
  });
}

function normalizeStation(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isPlainKey(raw.id)) return null;
  if (typeof raw.zone !== 'string' || !HYPERSPACE_ZONE_SET.has(raw.zone)) return null;
  const position = validateCoords(raw.position);
  if (!position) return null;
  const dockingRange = isFiniteNum(raw.dockingRange) && raw.dockingRange > 0
    ? clamp(raw.dockingRange, 10, DOCK_LIMITS.maxCoord)
    : DOCK_LIMITS.defaultDockingRange;
  const faction = FACTION_SET.has(raw.faction) ? raw.faction : 'neutral';
  const tollCredits = clampInt(raw.tollCredits ?? 0, 0, DOCK_LIMITS.maxCredits, 0);
  const repairRatePerHp = isFiniteNum(raw.repairRatePerHp) && raw.repairRatePerHp >= 0
    ? clamp(raw.repairRatePerHp, 0, 10_000)
    : 1;
  const refuelRatePerUnit = isFiniteNum(raw.refuelRatePerUnit) && raw.refuelRatePerUnit >= 0
    ? clamp(raw.refuelRatePerUnit, 0, 10_000)
    : 1;
  const name = sanitizeText(raw.name ?? raw.id, 64) || raw.id;

  const landingPorts = [];
  const seenPorts = new Set();
  if (Array.isArray(raw.landingPorts)) {
    for (let i = 0; i < raw.landingPorts.length && landingPorts.length < DOCK_LIMITS.maxPortsPerStation; i += 1) {
      const port = normalizePort(raw.landingPorts[i]);
      if (!port) continue;
      const key = `${port.planet}:${port.starport}`;
      if (seenPorts.has(key)) continue;
      seenPorts.add(key);
      landingPorts.push(port);
    }
  }

  return deepFreeze({
    id: raw.id,
    name,
    zone: raw.zone,
    position,
    dockingRange,
    faction,
    tollCredits,
    repairRatePerHp,
    refuelRatePerUnit,
    landingPorts,
  });
}

function normalizeComponent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isPlainKey(raw.slot)) return null;
  const maxHp = isFiniteNum(raw.maxHp) && raw.maxHp > 0
    ? Math.trunc(clamp(raw.maxHp, 1, DOCK_LIMITS.maxPoolValue))
    : 100;
  const hp = isNonNegFinite(raw.hp) ? Math.trunc(clamp(raw.hp, 0, maxHp)) : maxHp;
  const kind = sanitizeText(raw.kind ?? raw.slot, 32).toLowerCase() || 'component';
  const label = sanitizeText(raw.label ?? raw.slot, 64) || raw.slot;
  const destroyed = Boolean(raw.destroyed) || hp === 0;
  return {
    slot: raw.slot,
    label,
    kind,
    hp,
    maxHp,
    destroyed,
  };
}

function normalizePool(raw, defaultCurrent, defaultMax) {
  if (!raw || typeof raw !== 'object') {
    return { current: defaultCurrent, max: defaultMax };
  }
  const max = isFiniteNum(raw.max) && raw.max > 0
    ? Math.trunc(clamp(raw.max, 1, DOCK_LIMITS.maxPoolValue))
    : defaultMax;
  const current = isNonNegFinite(raw.current)
    ? Math.trunc(clamp(raw.current, 0, max))
    : Math.min(defaultCurrent, max);
  return { current, max };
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

/**
 * Decodes a space or hyperspace wire packet using parity index & space-messages codecs.
 * Returns a frozen result describing the owner module and parsed message, or null if invalid.
 */
export function decodeStationHyperspacePacket(packet) {
  if (!isUsableByteView(packet) || packet.byteLength < 6) return null;
  const cmd = readU32LE(packet, 2);
  if (cmd === null) return null;
  try {
    if (cmd === HYPERSPACE_OPCODE) {
      const msg = parseHyperspaceMessage(packet);
      if (!msg) return null;
      return deepFreeze({
        owner: getParityWireOwner(HYPERSPACE_OPCODE) ?? 'space-messages',
        opcode: cmd,
        message: msg,
      });
    }
    const parsed = parseParityMessage(packet);
    if (!parsed) return null;
    return deepFreeze({
      owner: getParityWireOwner(cmd),
      opcode: cmd,
      message: parsed,
    });
  } catch {
    return null;
  }
}

/**
 * Creates a deterministic, browser/Node-safe Space Station, Repair Dock & Hyperspace Toll runtime.
 *
 * Returns frozen:
 *   { selectStation, requestDocking, undock, quoteRepair, commitRepair,
 *     requestLand, tick, getSnapshot, subscribe, reset }
 */
export function createSpaceStationDockRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : defaultClock;

  const initialPlayerFaction = FACTION_SET.has(options.playerFaction)
    ? options.playerFaction
    : 'neutral';
  const initialCredits = clampInt(options.credits, 0, DOCK_LIMITS.maxCredits, DOCK_LIMITS.defaultCredits);
  const dockCooldownMs = isNonNegFinite(options.dockCooldownMs)
    ? Math.trunc(options.dockCooldownMs)
    : DOCK_LIMITS.defaultDockCooldownMs;
  const landCooldownMs = isNonNegFinite(options.landCooldownMs)
    ? Math.trunc(options.landCooldownMs)
    : DOCK_LIMITS.defaultLandCooldownMs;

  const stationList = [];
  const stationMap = new Map();
  const sourceStations = Array.isArray(options.stations) ? options.stations : DEFAULT_SPACE_STATIONS;
  for (let i = 0; i < sourceStations.length && stationList.length < DOCK_LIMITS.maxStations; i += 1) {
    const normalized = normalizeStation(sourceStations[i]);
    if (!normalized || stationMap.has(normalized.id)) continue;
    stationList.push(normalized);
    stationMap.set(normalized.id, normalized);
  }
  if (stationList.length === 0) {
    for (let i = 0; i < DEFAULT_SPACE_STATIONS.length; i += 1) {
      const s = DEFAULT_SPACE_STATIONS[i];
      stationList.push(s);
      stationMap.set(s.id, s);
    }
  }

  const initialShipPos = validateCoords(options.shipPos) ?? {
    x: stationList[0].position.x + 120,
    y: stationList[0].position.y,
    z: stationList[0].position.z,
  };

  const initialSelectedStationId =
    isPlainKey(options.selectedStationId) && stationMap.has(options.selectedStationId)
      ? options.selectedStationId
      : stationList[0].id;

  const initialComponents = [];
  const sourceComponents = Array.isArray(options.components) ? options.components : DEFAULT_SHIP_COMPONENTS;
  const seenSlots = new Set();
  for (let i = 0; i < sourceComponents.length && initialComponents.length < DOCK_LIMITS.maxSlots; i += 1) {
    const comp = normalizeComponent(sourceComponents[i]);
    if (!comp || seenSlots.has(comp.slot)) continue;
    seenSlots.add(comp.slot);
    initialComponents.push(comp);
  }
  if (initialComponents.length === 0) {
    for (let i = 0; i < DEFAULT_SHIP_COMPONENTS.length; i += 1) {
      initialComponents.push({ ...DEFAULT_SHIP_COMPONENTS[i] });
    }
  }

  const initialBooster = normalizePool(options.booster, 320, 800);
  const initialCapacitor = normalizePool(options.capacitor, 450, 1000);
  const initialNowMs = isNonNegFinite(options.initialNowMs) ? options.initialNowMs : 0;

  const subscribers = new Set();
  let tracker = new SpaceFlightTracker({ maxLightningEvents: 16 });
  let decodedPackets = 0;
  let lastHyperspaceEvent = null;

  let currentNowMs = initialNowMs;
  let playerFaction = initialPlayerFaction;
  let credits = initialCredits;
  let shipPos = { ...initialShipPos };
  let selectedStationId = initialSelectedStationId;
  let docked = false;
  let dockedStationId = null;
  let dockedAtMs = null;
  let dockCooldownUntilMs = 0;
  let landCooldownUntilMs = 0;
  let lastLanding = null;
  let components = new Map();
  let booster = { ...initialBooster };
  let capacitor = { ...initialCapacitor };
  let history = [];
  let seq = 0;
  let totalTollsPaid = 0;
  let totalRepairSpent = 0;
  let totalLandingFeesPaid = 0;

  function readNow(explicitNow) {
    const candidate = explicitNow !== undefined ? explicitNow : clockFn();
    if (isNonNegFinite(candidate) && candidate >= currentNowMs) {
      currentNowMs = candidate;
    }
    return currentNowMs;
  }

  function peekNow(explicitNow) {
    if (explicitNow !== undefined) {
      return isNonNegFinite(explicitNow) && explicitNow >= currentNowMs ? explicitNow : currentNowMs;
    }
    const candidate = clockFn();
    return isNonNegFinite(candidate) && candidate >= currentNowMs ? candidate : currentNowMs;
  }

  function pushHistory(entry) {
    seq += 1;
    history.push({ seq, ...entry });
    if (history.length > DOCK_LIMITS.maxHistory) {
      history.splice(0, history.length - DOCK_LIMITS.maxHistory);
    }
  }

  function ingestInitialPackets() {
    if (!Array.isArray(options.initialPackets)) return;
    for (let i = 0; i < options.initialPackets.length; i += 1) {
      const decoded = decodeStationHyperspacePacket(options.initialPackets[i]);
      if (!decoded || !decoded.message) continue;
      if (TRACKER_TYPES.has(decoded.message.type)) {
        if (tracker.apply(decoded.message)) {
          decodedPackets += 1;
          if (decoded.message.type === 'HyperspaceMessage') {
            lastHyperspaceEvent = {
              opcode: decoded.opcode,
              owner: decoded.owner,
              type: decoded.message.type,
              ownerId: decoded.message.ownerId !== undefined ? String(decoded.message.ownerId) : null,
            };
          }
        }
      }
    }
  }

  function initState() {
    tracker = new SpaceFlightTracker({ maxLightningEvents: 16 });
    decodedPackets = 0;
    lastHyperspaceEvent = null;
    currentNowMs = initialNowMs;
    playerFaction = initialPlayerFaction;
    credits = initialCredits;
    shipPos = { ...initialShipPos };
    selectedStationId = initialSelectedStationId;
    docked = false;
    dockedStationId = null;
    dockedAtMs = null;
    dockCooldownUntilMs = 0;
    landCooldownUntilMs = 0;
    lastLanding = null;
    components = new Map();
    for (let i = 0; i < initialComponents.length; i += 1) {
      const c = initialComponents[i];
      components.set(c.slot, { ...c });
    }
    booster = { ...initialBooster };
    capacitor = { ...initialCapacitor };
    history = [];
    seq = 0;
    totalTollsPaid = 0;
    totalRepairSpent = 0;
    totalLandingFeesPaid = 0;
    ingestInitialPackets();
  }

  function buildSnapshot(nowMs) {
    const stationsSnap = stationList.map((st) => {
      const dist = distance3D(shipPos, st.position);
      const hostile = isFactionHostile(playerFaction, st.faction);
      const mult = factionCostMultiplier(playerFaction, st.faction);
      return {
        id: st.id,
        name: st.name,
        zone: st.zone,
        position: { ...st.position },
        dockingRange: st.dockingRange,
        faction: st.faction,
        tollCredits: st.tollCredits,
        repairRatePerHp: st.repairRatePerHp,
        refuelRatePerUnit: st.refuelRatePerUnit,
        effectiveRepairRate: st.repairRatePerHp * mult,
        effectiveRefuelRate: st.refuelRatePerUnit * mult,
        distance: Math.round(dist * 100) / 100,
        inRange: dist <= st.dockingRange,
        hostile,
        landingPorts: st.landingPorts.map((p) => ({ ...p })),
      };
    });

    const componentsSnap = [];
    for (const comp of components.values()) {
      const missingHp = Math.max(0, comp.maxHp - comp.hp);
      componentsSnap.push({
        slot: comp.slot,
        label: comp.label,
        kind: comp.kind,
        hp: comp.hp,
        maxHp: comp.maxHp,
        missingHp,
        ratio: comp.maxHp > 0 ? comp.hp / comp.maxHp : 0,
        destroyed: comp.destroyed,
      });
    }

    const hullComp = components.get('hull');
    const hullSummary = hullComp
      ? {
          hp: hullComp.hp,
          maxHp: hullComp.maxHp,
          missingHp: Math.max(0, hullComp.maxHp - hullComp.hp),
          ratio: hullComp.maxHp > 0 ? hullComp.hp / hullComp.maxHp : 0,
        }
      : { hp: 0, maxHp: 0, missingHp: 0, ratio: 0 };

    const activeStationId = docked ? dockedStationId : selectedStationId;
    const activeStation = activeStationId ? stationMap.get(activeStationId) : null;
    const availablePorts = activeStation
      ? activeStation.landingPorts.map((p) => ({ ...p }))
      : [];

    const dockCooldownRemainingMs = Math.max(0, dockCooldownUntilMs - nowMs);
    const landCooldownRemainingMs = Math.max(0, landCooldownUntilMs - nowMs);

    const rawTrackerStats = tracker.getStats();
    const trackerStats = {
      applied: rawTrackerStats.applied ?? 0,
      staleTransforms: rawTrackerStats.staleTransforms ?? 0,
      ignored: rawTrackerStats.ignored ?? 0,
      decodedPackets,
      lastHyperspaceEvent: lastHyperspaceEvent ? { ...lastHyperspaceEvent } : null,
    };

    return deepFreeze({
      nowMs,
      playerFaction,
      credits,
      shipPos: { ...shipPos },
      selectedStationId,
      docked,
      dockedStationId,
      dockedAtMs,
      dockCooldownUntilMs,
      dockCooldownRemainingMs,
      landCooldownUntilMs,
      landCooldownRemainingMs,
      lastLanding: lastLanding ? { ...lastLanding } : null,
      stations: stationsSnap,
      components: componentsSnap,
      hullSummary,
      booster: {
        current: booster.current,
        max: booster.max,
        missing: Math.max(0, booster.max - booster.current),
        ratio: booster.max > 0 ? booster.current / booster.max : 0,
      },
      capacitor: {
        current: capacitor.current,
        max: capacitor.max,
        missing: Math.max(0, capacitor.max - capacitor.current),
        ratio: capacitor.max > 0 ? capacitor.current / capacitor.max : 0,
      },
      availablePorts,
      hyperspaceZones: [...SWG_HYPERSPACE_ZONES],
      trackerStats,
      totalTollsPaid,
      totalRepairSpent,
      totalLandingFeesPaid,
      history: history.map((h) => ({ ...h })),
    });
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not break runtime transitions.
      }
    }
  }

  function computeQuote(target) {
    if (!docked || !dockedStationId) {
      return fail('not_docked', 'Must be docked at a space station to quote repairs.');
    }
    if (!isPlainKey(target)) {
      return fail('invalid_slot', 'Invalid repair slot identifier.');
    }
    const station = stationMap.get(dockedStationId);
    if (!station) {
      return fail('unknown_station', 'Docked station not found.');
    }

    const mult = factionCostMultiplier(playerFaction, station.faction);
    const items = [];
    let repairCost = 0;
    let refuelCost = 0;
    let missingHpTotal = 0;
    let boosterMissing = 0;
    let capacitorMissing = 0;

    function addComponentItem(comp) {
      const missing = Math.max(0, comp.maxHp - comp.hp);
      if (missing <= 0 && !comp.destroyed) return;
      const destroyedMult = comp.destroyed && comp.hp === 0 ? DOCK_LIMITS.destroyedSurchargeMultiplier : 1;
      const cost = Math.ceil(missing * station.repairRatePerHp * mult * destroyedMult);
      repairCost += cost;
      missingHpTotal += missing;
      items.push({
        target: comp.slot,
        label: comp.label,
        category: 'repair',
        missing,
        cost,
        destroyed: comp.destroyed,
      });
    }

    function addBoosterItem() {
      const missing = Math.max(0, booster.max - booster.current);
      if (missing <= 0) return;
      const cost = Math.ceil(missing * station.refuelRatePerUnit * mult);
      refuelCost += cost;
      boosterMissing += missing;
      items.push({
        target: 'booster',
        label: 'Booster Fuel',
        category: 'refuel',
        missing,
        cost,
        destroyed: false,
      });
    }

    function addCapacitorItem() {
      const missing = Math.max(0, capacitor.max - capacitor.current);
      if (missing <= 0) return;
      const cost = Math.ceil(missing * station.refuelRatePerUnit * mult);
      refuelCost += cost;
      capacitorMissing += missing;
      items.push({
        target: 'capacitor',
        label: 'Capacitor Charge',
        category: 'refuel',
        missing,
        cost,
        destroyed: false,
      });
    }

    if (target === 'all') {
      for (const comp of components.values()) addComponentItem(comp);
      addBoosterItem();
      addCapacitorItem();
    } else if (target === 'refuel') {
      addBoosterItem();
      addCapacitorItem();
    } else if (target === 'booster') {
      addBoosterItem();
    } else if (target === 'capacitor') {
      addCapacitorItem();
    } else {
      const comp = components.get(target);
      if (!comp) {
        return fail('unknown_slot', `Unknown repair slot: ${target}`);
      }
      addComponentItem(comp);
    }

    const totalCost = repairCost + refuelCost;
    return ok({
      target,
      stationId: station.id,
      factionMultiplier: mult,
      repairCost,
      refuelCost,
      totalCost,
      missingHp: missingHpTotal,
      boosterMissing,
      capacitorMissing,
      items,
      affordable: credits >= totalCost,
      creditsAvailable: credits,
    });
  }

  function selectStation(id) {
    if (!isPlainKey(id)) {
      return fail('invalid_station_id', 'Invalid station identifier.');
    }
    const station = stationMap.get(id);
    if (!station) {
      return fail('unknown_station', `Unknown station: ${id}`);
    }
    if (docked && dockedStationId !== id) {
      return fail('currently_docked', 'Undock before selecting a different station.');
    }
    selectedStationId = id;
    emit();
    return ok({
      stationId: station.id,
      station: {
        id: station.id,
        name: station.name,
        zone: station.zone,
        faction: station.faction,
        dockingRange: station.dockingRange,
        tollCredits: station.tollCredits,
      },
    });
  }

  function requestDocking(pos) {
    const now = readNow();
    if (!selectedStationId || !stationMap.has(selectedStationId)) {
      return fail('no_station_selected', 'No space station selected.');
    }
    if (docked) {
      return fail('already_docked', 'Ship is already docked.');
    }

    let nextPos = shipPos;
    if (pos !== undefined) {
      const validated = validateCoords(pos);
      if (!validated) {
        return fail('invalid_position', 'Ship position must have finite x, y, z coordinates.');
      }
      nextPos = validated;
    }

    if (now < dockCooldownUntilMs) {
      const remainingMs = dockCooldownUntilMs - now;
      return fail('dock_cooldown', 'Docking clamp is on cooldown.', { remainingMs, cooldownUntilMs: dockCooldownUntilMs });
    }

    const station = stationMap.get(selectedStationId);
    if (isFactionHostile(playerFaction, station.faction)) {
      return fail('faction_hostile', `${station.name} denies docking to ${playerFaction} ships.`, {
        stationFaction: station.faction,
        playerFaction,
      });
    }

    const dist = distance3D(nextPos, station.position);
    if (dist > station.dockingRange) {
      return fail('out_of_range', 'Ship is outside station docking range.', {
        distance: Math.round(dist * 100) / 100,
        dockingRange: station.dockingRange,
      });
    }

    if (credits < station.tollCredits) {
      return fail('insufficient_credits', 'Insufficient credits for station hyperspace toll.', {
        required: station.tollCredits,
        available: credits,
      });
    }

    shipPos = { ...nextPos };
    credits -= station.tollCredits;
    totalTollsPaid += station.tollCredits;
    docked = true;
    dockedStationId = station.id;
    dockedAtMs = now;

    pushHistory({
      type: 'dock',
      stationId: station.id,
      zone: station.zone,
      creditsDelta: -station.tollCredits,
      atMs: now,
    });
    emit();

    return ok({
      stationId: station.id,
      zone: station.zone,
      distance: Math.round(dist * 100) / 100,
      tollPaid: station.tollCredits,
      credits,
      dockedAtMs: now,
    });
  }

  function undock() {
    const now = readNow();
    if (!docked || !dockedStationId) {
      return fail('not_docked', 'Ship is not currently docked.');
    }
    const stationId = dockedStationId;
    docked = false;
    dockedStationId = null;
    dockedAtMs = null;
    dockCooldownUntilMs = now + dockCooldownMs;

    pushHistory({
      type: 'undock',
      stationId,
      creditsDelta: 0,
      atMs: now,
    });
    emit();

    return ok({
      stationId,
      cooldownMs: dockCooldownMs,
      cooldownUntilMs: dockCooldownUntilMs,
    });
  }

  function quoteRepair(slotOrAll = 'all') {
    return computeQuote(slotOrAll);
  }

  function commitRepair(slotOrAll = 'all', callerCredits) {
    const now = readNow();
    const quote = computeQuote(slotOrAll);
    if (!quote.ok) return quote;

    let budget = credits;
    if (callerCredits !== undefined) {
      if (!isNonNegFinite(callerCredits) || callerCredits > DOCK_LIMITS.maxCredits) {
        return fail('invalid_credits', 'Credits argument must be a finite non-negative number.');
      }
      budget = Math.floor(callerCredits);
    }

    if (quote.totalCost === 0) {
      return ok({
        target: quote.target,
        stationId: quote.stationId,
        alreadyFull: true,
        creditsCharged: 0,
        creditsRemaining: credits,
        callerBudgetRemaining: budget,
        repairedSlots: [],
        refueled: false,
      });
    }

    if (budget < quote.totalCost) {
      return fail('insufficient_credits', 'Provided credits are insufficient for repair quote.', {
        required: quote.totalCost,
        available: budget,
      });
    }
    if (credits < quote.totalCost) {
      return fail('insufficient_credits', 'Insufficient credits for repair quote.', {
        required: quote.totalCost,
        available: credits,
      });
    }

    const repairedSlots = [];
    let refueled = false;

    for (let i = 0; i < quote.items.length; i += 1) {
      const item = quote.items[i];
      if (item.category === 'repair') {
        const comp = components.get(item.target);
        if (comp) {
          comp.hp = comp.maxHp;
          comp.destroyed = false;
          repairedSlots.push(comp.slot);
        }
      } else if (item.target === 'booster') {
        booster.current = booster.max;
        refueled = true;
      } else if (item.target === 'capacitor') {
        capacitor.current = capacitor.max;
        refueled = true;
      }
    }

    credits -= quote.totalCost;
    totalRepairSpent += quote.totalCost;

    pushHistory({
      type: 'repair',
      stationId: quote.stationId,
      target: quote.target,
      creditsDelta: -quote.totalCost,
      atMs: now,
    });
    emit();

    return ok({
      target: quote.target,
      stationId: quote.stationId,
      alreadyFull: false,
      creditsCharged: quote.totalCost,
      creditsRemaining: credits,
      callerBudgetRemaining: budget - quote.totalCost,
      repairedSlots,
      refueled,
    });
  }

  function requestLand(planet, starport) {
    const now = readNow();
    if (!isPlainKey(planet)) {
      return fail('invalid_planet', 'Invalid planet identifier.');
    }
    if (!isPlainKey(starport)) {
      return fail('invalid_starport', 'Invalid starport identifier.');
    }
    if (!docked || !dockedStationId) {
      return fail('not_docked', 'Must be docked at a space station to request planetary landing.');
    }
    if (now < landCooldownUntilMs) {
      return fail('land_cooldown', 'Planetary landing clearance is on cooldown.', {
        remainingMs: landCooldownUntilMs - now,
        cooldownUntilMs: landCooldownUntilMs,
      });
    }

    const station = stationMap.get(dockedStationId);
    if (!station) {
      return fail('unknown_station', 'Docked station not found.');
    }
    const port = station.landingPorts.find((p) => p.planet === planet && p.starport === starport);
    if (!port) {
      return fail('invalid_landing_port', `Landing port ${planet}/${starport} is not served by ${station.name}.`);
    }
    if (credits < port.feeCredits) {
      return fail('insufficient_credits', 'Insufficient credits for starport landing fee.', {
        required: port.feeCredits,
        available: credits,
      });
    }

    credits -= port.feeCredits;
    totalLandingFeesPaid += port.feeCredits;
    docked = false;
    dockedStationId = null;
    dockedAtMs = null;
    landCooldownUntilMs = now + landCooldownMs;

    lastLanding = {
      planet: port.planet,
      starport: port.starport,
      label: port.label,
      stationId: station.id,
      zone: station.zone,
      feePaid: port.feeCredits,
      landedAtMs: now,
    };

    pushHistory({
      type: 'land',
      stationId: station.id,
      planet: port.planet,
      starport: port.starport,
      creditsDelta: -port.feeCredits,
      atMs: now,
    });
    emit();

    return ok({
      planet: port.planet,
      starport: port.starport,
      label: port.label,
      stationId: station.id,
      feePaid: port.feeCredits,
      creditsRemaining: credits,
      landedAtMs: now,
      cooldownUntilMs: landCooldownUntilMs,
    });
  }

  function tick(nowMs) {
    if (isNonNegFinite(nowMs) && nowMs >= currentNowMs) {
      const prevDockCd = currentNowMs < dockCooldownUntilMs;
      const prevLandCd = currentNowMs < landCooldownUntilMs;
      currentNowMs = nowMs;
      const nextDockCd = currentNowMs < dockCooldownUntilMs;
      const nextLandCd = currentNowMs < landCooldownUntilMs;
      if (prevDockCd !== nextDockCd || prevLandCd !== nextLandCd) {
        emit();
      }
    }
    return buildSnapshot(currentNowMs);
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(peekNow(nowMs));
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function.');
    }
    if (subscribers.size >= DOCK_LIMITS.maxSubscribers && !subscribers.has(fn)) {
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
    initState();
    emit();
    return buildSnapshot(currentNowMs);
  }

  initState();

  return Object.freeze({
    selectStation,
    requestDocking,
    undock,
    quoteRepair,
    commitRepair,
    requestLand,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

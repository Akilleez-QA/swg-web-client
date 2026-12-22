// Live POB Ship Interior, Turrets & Engineering Stations runtime.
// Wires directly to:
//   - object-baselines-ship.js     (SHIP_OBJECT_TAGS, BASELINE_PACKAGE_IDS, MAP_DELTA_CMDS, parseShipObjectMessage)
//   - space-messages.js            (SPACE_MESSAGE_OPCODES, SpaceFlightTracker, parseSpaceMessage)
//   - ui-mediators-space-custom.js (ShipComponentModel, SWG_SHIP_LIMITS)
//   - ui-mediators.js              (SAFE_KEY_RE)
//   - index.js                     (parseParityMessage, parseParityObjectMessage)
//
// Pure, zero-host-path ESM: zero Node built-ins, pure typed arrays only.

import {
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import {
  BASELINE_PACKAGE_IDS,
  MAP_DELTA_CMDS,
  SHIP_OBJECT_TAGS,
  parseShipObjectMessage,
} from './object-baselines-ship.js';
import {
  SPACE_MESSAGE_OPCODES,
  SpaceFlightTracker,
  parseSpaceMessage,
} from './space-messages.js';
import {
  SWG_SHIP_LIMITS,
  ShipComponentModel,
} from './ui-mediators-space-custom.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const POWER_SCALE = 1_000;
const SHIELD_SCALE = 1_000;
const SPACE_MESSAGE_TYPE_SET = new Set(Object.keys(SPACE_MESSAGE_OPCODES));

export const POB_STATION_TYPES = Object.freeze([
  'pilot',
  'upper_turret',
  'lower_turret',
  'engineering',
  'droid',
]);

const STATION_TYPE_SET = new Set(POB_STATION_TYPES);

export const POB_POWER_SYSTEMS = Object.freeze([
  'weapons',
  'shields',
  'engines',
  'capacitor',
  'booster',
]);

const POWER_SYSTEM_SET = new Set(POB_POWER_SYSTEMS);

export const POB_LIMITS = Object.freeze({
  maxStations: 16,
  maxStationsCap: 64,
  maxComponents: SWG_SHIP_LIMITS.maxSlots,
  maxEvents: 64,
  maxEventsCap: 256,
  maxSubscribers: 64,
  maxSubscribersCap: 256,
  maxTextLength: 64,
  maxPowerTotal: 1_000_000,
  maxShieldValue: 1_000_000,
  maxCooldownMs: 3_600_000,
  defaultPowerTotal: 100,
  defaultShieldFrontMax: 500,
  defaultShieldBackMax: 500,
  defaultShieldFrontPct: 50,
  defaultChassisHpMax: 2_500,
});

// Canonical SWG ShipChassisSlotType index mapping for POB interior & engineering systems.
export const POB_COMPONENT_SLOTS = Object.freeze({
  0: Object.freeze({ slotKey: 'reactor', kind: 'reactor', name: 'Main Reactor' }),
  1: Object.freeze({ slotKey: 'engine', kind: 'engine', name: 'Sublight Engine' }),
  2: Object.freeze({ slotKey: 'shield_0', kind: 'shield', name: 'Primary Deflector' }),
  3: Object.freeze({ slotKey: 'shield_1', kind: 'shield', name: 'Secondary Deflector' }),
  4: Object.freeze({ slotKey: 'armor_0', kind: 'armor', name: 'Fore Armor' }),
  5: Object.freeze({ slotKey: 'armor_1', kind: 'armor', name: 'Aft Armor' }),
  6: Object.freeze({ slotKey: 'capacitor', kind: 'capacitor', name: 'Weapon Capacitor' }),
  7: Object.freeze({ slotKey: 'booster', kind: 'booster', name: 'Thruster Booster' }),
  8: Object.freeze({ slotKey: 'droid_interface', kind: 'droid', name: 'Droid Interface' }),
  9: Object.freeze({ slotKey: 'bridge', kind: 'bridge', name: 'Bridge Core' }),
  10: Object.freeze({ slotKey: 'hangar', kind: 'hangar', name: 'Hangar Bay' }),
  11: Object.freeze({ slotKey: 'targeting_station', kind: 'targeting', name: 'Targeting Array' }),
  12: Object.freeze({ slotKey: 'cargo_hold', kind: 'cargo', name: 'Cargo Hold' }),
  15: Object.freeze({ slotKey: 'weapon_0', kind: 'weapon', name: 'Upper Turret Cannon' }),
  16: Object.freeze({ slotKey: 'weapon_1', kind: 'weapon', name: 'Lower Turret Cannon' }),
  17: Object.freeze({ slotKey: 'weapon_2', kind: 'weapon', name: 'Forward Laser 1' }),
  18: Object.freeze({ slotKey: 'weapon_3', kind: 'weapon', name: 'Forward Laser 2' }),
});

const DEFAULT_INSTALLED_COMPONENTS = Object.freeze([
  Object.freeze({ slotKey: 'reactor', kind: 'reactor', key: 'pob_reactor_mk1', name: 'Main Reactor', mass: 12_000, energyDrain: 0, energyGeneration: 24_000, armor: 400, maxArmor: 400, hitpoints: 600, maxHitpoints: 600 }),
  Object.freeze({ slotKey: 'engine', kind: 'engine', key: 'pob_engine_mk1', name: 'Sublight Engine', mass: 10_000, energyDrain: 4_000, energyGeneration: 0, armor: 350, maxArmor: 350, hitpoints: 500, maxHitpoints: 500 }),
  Object.freeze({ slotKey: 'shield_0', kind: 'shield', key: 'pob_shield_mk1', name: 'Primary Deflector', mass: 9_000, energyDrain: 4_500, energyGeneration: 0, armor: 300, maxArmor: 300, hitpoints: 500, maxHitpoints: 500 }),
  Object.freeze({ slotKey: 'capacitor', kind: 'capacitor', key: 'pob_cap_mk1', name: 'Weapon Capacitor', mass: 6_000, energyDrain: 3_000, energyGeneration: 0, armor: 200, maxArmor: 200, hitpoints: 400, maxHitpoints: 400 }),
  Object.freeze({ slotKey: 'booster', kind: 'booster', key: 'pob_booster_mk1', name: 'Thruster Booster', mass: 5_500, energyDrain: 2_500, energyGeneration: 0, armor: 200, maxArmor: 200, hitpoints: 350, maxHitpoints: 350 }),
  Object.freeze({ slotKey: 'droid_interface', kind: 'droid', key: 'pob_droid_if_mk1', name: 'Droid Interface', mass: 2_500, energyDrain: 1_000, energyGeneration: 0, armor: 150, maxArmor: 150, hitpoints: 300, maxHitpoints: 300 }),
  Object.freeze({ slotKey: 'bridge', kind: 'bridge', key: 'pob_bridge_mk1', name: 'Bridge Core', mass: 4_000, energyDrain: 1_500, energyGeneration: 0, armor: 300, maxArmor: 300, hitpoints: 450, maxHitpoints: 450 }),
  Object.freeze({ slotKey: 'weapon_0', kind: 'weapon', key: 'pob_turret_upper_mk1', name: 'Upper Turret Cannon', mass: 3_500, energyDrain: 2_000, energyGeneration: 0, armor: 200, maxArmor: 200, hitpoints: 350, maxHitpoints: 350 }),
  Object.freeze({ slotKey: 'weapon_1', kind: 'weapon', key: 'pob_turret_lower_mk1', name: 'Lower Turret Cannon', mass: 3_500, energyDrain: 2_000, energyGeneration: 0, armor: 200, maxArmor: 200, hitpoints: 350, maxHitpoints: 350 }),
]);

const SLOT_TO_STATION_TYPE = Object.freeze({
  bridge: 'pilot',
  droid_interface: 'droid',
  reactor: 'engineering',
  weapon_0: 'upper_turret',
  weapon_1: 'lower_turret',
});

export const DEFAULT_POB_STATIONS = Object.freeze([
  Object.freeze({ id: 'pilot_chair', label: 'Pilot Chair', deck: 'bridge', type: 'pilot' }),
  Object.freeze({ id: 'turret_upper', label: 'Upper Turret', deck: 'upper_deck', type: 'upper_turret' }),
  Object.freeze({ id: 'turret_lower', label: 'Lower Turret', deck: 'lower_deck', type: 'lower_turret' }),
  Object.freeze({ id: 'eng_console', label: 'Engineering Console', deck: 'engineering', type: 'engineering' }),
  Object.freeze({ id: 'droid_bay', label: 'Droid Interface Bay', deck: 'engineering', type: 'droid' }),
]);

export const POB_DROID_COMMANDS = Object.freeze({
  repair_hull: Object.freeze({
    id: 'repair_hull',
    label: 'Repair Hull',
    kind: 'repair',
    description: 'Patches chassis integrity and stabilizes worn hull plating.',
    cooldownMs: 15_000,
    repairAmount: 150,
  }),
  recharge_shields: Object.freeze({
    id: 'recharge_shields',
    label: 'Boost Shields',
    kind: 'shield_boost',
    description: 'Injects reserve energy into fore and aft deflectors.',
    cooldownMs: 20_000,
    boostAmount: 160,
  }),
  boost_capacitor: Object.freeze({
    id: 'boost_capacitor',
    label: 'Overcharge Capacitor',
    kind: 'capacitor_boost',
    description: 'Shunts spare engine output into weapon capacitor reserves.',
    cooldownMs: 12_000,
    powerShift: 10,
    energyBoost: 150,
  }),
  boost_engine: Object.freeze({
    id: 'boost_engine',
    label: 'Engine Overdrive',
    kind: 'engine_boost',
    description: 'Temporarily boosts thruster response and sublight speed.',
    cooldownMs: 18_000,
    durationMs: 6_000,
    multiplier: 1.25,
  }),
  repair_systems: Object.freeze({
    id: 'repair_systems',
    label: 'Repair Critical Component',
    kind: 'component_repair',
    description: 'Runs emergency diagnostics on the most damaged module.',
    cooldownMs: 30_000,
    repairAmount: 200,
  }),
});

const DEFAULT_POWER_WEIGHTS = Object.freeze({
  weapons: 0.25,
  shields: 0.25,
  engines: 0.20,
  capacitor: 0.15,
  booster: 0.15,
});

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function toSafeInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function sanitizeText(input, maxLength = POB_LIMITS.maxTextLength) {
  let raw = '';
  if (typeof input === 'string') {
    raw = input;
  } else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  }
  if (!raw) return '';
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : POB_LIMITS.maxTextLength;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (ArrayBuffer.isView(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
    return Object.freeze(value);
  }
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function unitsToNum(units, scale) {
  return units / scale;
}

function allocateInitialPowerUnits(totalUnits, customInitial) {
  const units = new Map();
  let assigned = 0;

  if (customInitial && typeof customInitial === 'object') {
    const rawWeights = new Map();
    let maxWeight = 0;
    for (const sys of POB_POWER_SYSTEMS) {
      const candidate = Object.hasOwn(customInitial, sys) ? customInitial[sys] : 0;
      const clean = isFiniteNumber(candidate) && candidate > 0 ? candidate : 0;
      rawWeights.set(sys, clean);
      if (clean > maxWeight) maxWeight = clean;
    }
    if (maxWeight > 0) {
      const normWeights = new Map();
      let weightSum = 0;
      for (const sys of POB_POWER_SYSTEMS) {
        const norm = rawWeights.get(sys) / maxWeight;
        const safeNorm = Number.isFinite(norm) && norm > 0 ? norm : 0;
        normWeights.set(sys, safeNorm);
        weightSum += safeNorm;
      }
      if (weightSum > 0 && Number.isFinite(weightSum)) {
        for (let i = 0; i < POB_POWER_SYSTEMS.length; i += 1) {
          const sys = POB_POWER_SYSTEMS[i];
          if (i === POB_POWER_SYSTEMS.length - 1) {
            units.set(sys, Math.max(0, totalUnits - assigned));
          } else {
            const rawShare = (totalUnits * normWeights.get(sys)) / weightSum;
            const share = Number.isFinite(rawShare)
              ? Math.min(totalUnits - assigned, Math.max(0, Math.round(rawShare)))
              : 0;
            units.set(sys, share);
            assigned += share;
          }
        }
        return units;
      }
    }
  }

  for (let i = 0; i < POB_POWER_SYSTEMS.length; i += 1) {
    const sys = POB_POWER_SYSTEMS[i];
    if (i === POB_POWER_SYSTEMS.length - 1) {
      units.set(sys, Math.max(0, totalUnits - assigned));
    } else {
      const share = Math.min(totalUnits - assigned, Math.round(totalUnits * DEFAULT_POWER_WEIGHTS[sys]));
      units.set(sys, share);
      assigned += share;
    }
  }
  return units;
}

function classifyComponentHealth(comp) {
  if (!comp) return 'empty';
  if (comp.destroyed || (comp.hpMax > 0 && comp.hpCurrent <= 0)) return 'destroyed';
  if (comp.hpMax <= 0) return 'operational';
  const ratio = comp.hpCurrent / comp.hpMax;
  if (ratio < 0.25) return 'critical';
  if (ratio < 0.75) return 'damaged';
  return 'operational';
}

function normalizeCommandDef(id, raw) {
  if (!isSafeKey(id) || !raw || typeof raw !== 'object') return null;
  const kind = sanitizeText(raw.kind ?? 'repair', 32).toLowerCase() || 'repair';
  const cooldownMs = isFiniteNumber(raw.cooldownMs) && raw.cooldownMs >= 0
    ? Math.min(POB_LIMITS.maxCooldownMs, Math.round(raw.cooldownMs))
    : 10_000;
  return Object.freeze({
    id,
    label: sanitizeText(raw.label ?? id, POB_LIMITS.maxTextLength) || id,
    kind,
    description: sanitizeText(raw.description ?? '', 128),
    cooldownMs,
    repairAmount: isFiniteNumber(raw.repairAmount) && raw.repairAmount > 0 ? raw.repairAmount : 150,
    boostAmount: isFiniteNumber(raw.boostAmount) && raw.boostAmount > 0 ? raw.boostAmount : 150,
    powerShift: isFiniteNumber(raw.powerShift) && raw.powerShift > 0 ? raw.powerShift : 10,
    energyBoost: isFiniteNumber(raw.energyBoost) && raw.energyBoost > 0 ? raw.energyBoost : 150,
    durationMs: isFiniteNumber(raw.durationMs) && raw.durationMs > 0 ? Math.round(raw.durationMs) : 6_000,
    multiplier: isFiniteNumber(raw.multiplier) && raw.multiplier > 0 ? raw.multiplier : 1.25,
  });
}

function extractPackedMapEntries(fieldVal) {
  if (!fieldVal || typeof fieldVal !== 'object') return [];
  if (Array.isArray(fieldVal.entries)) return fieldVal.entries;
  return [];
}

function computeRebalancedShieldUnits(totalUnits, frontMaxUnits, backMaxUnits, targetFrontPct) {
  const safeTotal = Math.max(0, Math.min(totalUnits, frontMaxUnits + backMaxUnits));
  const desiredFront = Math.round((safeTotal * clamp(targetFrontPct, 0, 100)) / 100);
  const minFront = Math.max(0, safeTotal - backMaxUnits);
  const maxFront = Math.min(safeTotal, frontMaxUnits);
  const front = Math.max(minFront, Math.min(maxFront, desiredFront));
  const back = safeTotal - front;
  return { front, back };
}

export function createSpacePobInteriorRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxStations = toSafeInt(options.maxStations, POB_LIMITS.maxStations, 1, POB_LIMITS.maxStationsCap);
  const maxEvents = toSafeInt(options.maxEvents, POB_LIMITS.maxEvents, 1, POB_LIMITS.maxEventsCap);
  const maxSubscribers = toSafeInt(options.maxSubscribers, POB_LIMITS.maxSubscribers, 1, POB_LIMITS.maxSubscribersCap);
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;

  const rawPowerTotal = isFiniteNumber(options.powerTotal) && options.powerTotal > 0
    ? Math.min(options.powerTotal, POB_LIMITS.maxPowerTotal)
    : POB_LIMITS.defaultPowerTotal;
  const totalPowerUnits = Math.max(1, Math.round(rawPowerTotal * POWER_SCALE));

  const initFrontMax = isFiniteNumber(options.shieldFrontMax) && options.shieldFrontMax >= 0
    ? Math.min(options.shieldFrontMax, POB_LIMITS.maxShieldValue)
    : POB_LIMITS.defaultShieldFrontMax;
  const initBackMax = isFiniteNumber(options.shieldBackMax) && options.shieldBackMax >= 0
    ? Math.min(options.shieldBackMax, POB_LIMITS.maxShieldValue)
    : POB_LIMITS.defaultShieldBackMax;
  const initFrontPct = isFiniteNumber(options.shieldFrontPct)
    ? clamp(options.shieldFrontPct, 0, 100)
    : POB_LIMITS.defaultShieldFrontPct;

  const commandDefs = new Map();
  const cmdSource = options.droidCommands && typeof options.droidCommands === 'object'
    ? options.droidCommands
    : POB_DROID_COMMANDS;
  for (const key of Object.keys(cmdSource)) {
    const def = normalizeCommandDef(key, cmdSource[key]);
    if (def) commandDefs.set(def.id, def);
  }
  if (commandDefs.size === 0) {
    for (const key of Object.keys(POB_DROID_COMMANDS)) {
      const def = normalizeCommandDef(key, POB_DROID_COMMANDS[key]);
      if (def) commandDefs.set(def.id, def);
    }
  }

  const initialStationsSpec = Array.isArray(options.stations)
    ? options.stations
    : options.defaultStations === false
      ? []
      : DEFAULT_POB_STATIONS;

  const listeners = new Set();
  const flightTracker = new SpaceFlightTracker({ maxLightningEvents: 32 });

  let shipId = isSafeKey(options.shipId) ? options.shipId : sanitizeText(options.shipId, 32) || 'pob_freighter_0';
  let shipName = sanitizeText(options.shipName ?? 'YT-1300 Interior', POB_LIMITS.maxTextLength) || 'YT-1300 Interior';
  let shipTypeName = sanitizeText(options.typeName ?? 'yt1300', POB_LIMITS.maxTextLength) || 'yt1300';
  let wingName = '';
  let faction = '';
  let shipDestroyed = false;
  let inHyperspace = false;

  let chassisHpCurrent = POB_LIMITS.defaultChassisHpMax;
  let chassisHpMax = POB_LIMITS.defaultChassisHpMax;
  let reactorOutput = 24_000;
  let shieldRechargeRate = 0;
  let capacitorEnergyCurrent = 1_000;
  let capacitorEnergyMaximum = 1_000;
  let boosterEnergyCurrent = 800;
  let boosterEnergyMaximum = 800;
  let engineSpeedMaximum = 62;
  let droidCommandSpeed = 1;

  let shieldFrontMaxUnits = Math.round(initFrontMax * SHIELD_SCALE);
  let shieldBackMaxUnits = Math.round(initBackMax * SHIELD_SCALE);
  let shieldFrontUnits = shieldFrontMaxUnits;
  let shieldBackUnits = shieldBackMaxUnits;
  let shieldBalanceFrontPct = initFrontPct;

  let powerUnits = new Map();
  let stations = new Map();
  let memberToStation = new Map();
  let commandStates = new Map();
  let activeBoosts = new Map();
  let componentModel = null;
  let componentSlots = new Map();
  let componentMeta = new Map();
  let events = [];
  let eventSeq = 0;
  let clockMs = initialNowMs;
  let lastSyncStamp = null;
  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    errors: 0,
    powerShunts: 0,
    shieldAdjustments: 0,
    droidCommandsRun: 0,
    crewChanges: 0,
  };

  function resolveNow(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (isFiniteNumber(explicitNowMs)) {
        return Math.max(clockMs, explicitNowMs);
      }
      return clockMs;
    }
    if (clockFn) {
      const candidate = clockFn();
      if (isFiniteNumber(candidate)) {
        return Math.max(clockMs, candidate);
      }
    }
    return clockMs;
  }

  function pushEvent(kind, detail) {
    eventSeq += 1;
    events.push({
      seq: eventSeq,
      atMs: clockMs,
      kind: sanitizeText(kind, 32) || 'info',
      detail: sanitizeText(detail, 128),
    });
    if (events.length > maxEvents) {
      events.splice(0, events.length - maxEvents);
    }
  }

  function initComponents() {
    componentModel = new ShipComponentModel({
      chassisKey: isSafeKey(shipId) ? shipId : 'pob_chassis',
      maxMass: 220_000,
      reactorOutput,
    });
    componentSlots = new Map();
    componentMeta = new Map();
    for (const def of Object.values(POB_COMPONENT_SLOTS)) {
      componentModel.defineSlot(def.slotKey, { kind: def.kind, allowed: true });
      componentSlots.set(def.slotKey, { slotKey: def.slotKey, kind: def.kind, component: null });
      componentMeta.set(def.slotKey, { label: def.name, kind: def.kind });
    }
    for (const comp of DEFAULT_INSTALLED_COMPONENTS) {
      const res = componentModel.installComponent(comp.slotKey, comp);
      if (res.ok) {
        componentSlots.set(comp.slotKey, {
          slotKey: comp.slotKey,
          kind: comp.kind,
          component: {
            key: comp.key,
            name: comp.name,
            hpCurrent: comp.hitpoints,
            hpMax: comp.maxHitpoints,
            armorCurrent: comp.armor,
            armorMax: comp.maxArmor,
            destroyed: false,
          },
        });
      }
      componentMeta.set(comp.slotKey, { label: comp.name, kind: comp.kind });
    }
  }

  function seedStationInternal(raw) {
    if (!raw || typeof raw !== 'object') return { ok: false, code: 'invalid_station' };
    const id = raw.id;
    if (!isSafeKey(id)) return { ok: false, code: 'invalid_station_id' };
    const type = typeof raw.type === 'string' && STATION_TYPE_SET.has(raw.type) ? raw.type : null;
    if (!type) return { ok: false, code: 'invalid_station_type' };
    const existing = stations.get(id);
    if (!existing && stations.size >= maxStations) {
      return { ok: false, code: 'station_cap_reached' };
    }
    const label = sanitizeText(raw.label ?? existing?.label ?? id, POB_LIMITS.maxTextLength) || id;
    const deck = sanitizeText(raw.deck ?? existing?.deck ?? 'main_deck', POB_LIMITS.maxTextLength) || 'main_deck';
    const rawStatus = typeof raw.status === 'string' ? raw.status : null;
    let status = existing?.status ?? 'vacant';
    if (rawStatus === 'offline' || rawStatus === 'destroyed' || rawStatus === 'vacant') {
      status = rawStatus;
    }
    const rec = {
      id,
      label,
      deck,
      type,
      occupantId: status === 'offline' || status === 'destroyed' ? null : (existing?.occupantId ?? null),
      occupiedAtMs: status === 'offline' || status === 'destroyed' ? null : (existing?.occupiedAtMs ?? null),
      status,
    };
    if (rec.occupantId) {
      rec.status = 'occupied';
    } else if (existing?.occupantId && !rec.occupantId) {
      memberToStation.delete(existing.occupantId);
    }
    stations.set(id, rec);
    return { ok: true, station: { ...rec } };
  }

  function resetState() {
    flightTracker.reset();
    shipId = isSafeKey(options.shipId) ? options.shipId : sanitizeText(options.shipId, 32) || 'pob_freighter_0';
    shipName = sanitizeText(options.shipName ?? 'YT-1300 Interior', POB_LIMITS.maxTextLength) || 'YT-1300 Interior';
    shipTypeName = sanitizeText(options.typeName ?? 'yt1300', POB_LIMITS.maxTextLength) || 'yt1300';
    wingName = '';
    faction = '';
    shipDestroyed = false;
    inHyperspace = false;

    chassisHpMax = isFiniteNumber(options.chassisHpMax) && options.chassisHpMax > 0
      ? options.chassisHpMax
      : POB_LIMITS.defaultChassisHpMax;
    chassisHpCurrent = isFiniteNumber(options.chassisHpCurrent) && options.chassisHpCurrent >= 0
      ? Math.min(options.chassisHpCurrent, chassisHpMax)
      : chassisHpMax;

    reactorOutput = isFiniteNumber(options.reactorOutput) && options.reactorOutput >= 0
      ? options.reactorOutput
      : 24_000;
    shieldRechargeRate = isFiniteNumber(options.shieldRechargeRate) && options.shieldRechargeRate >= 0
      ? options.shieldRechargeRate
      : 0;
    capacitorEnergyMaximum = isFiniteNumber(options.capacitorEnergyMaximum) && options.capacitorEnergyMaximum > 0
      ? options.capacitorEnergyMaximum
      : 1_000;
    capacitorEnergyCurrent = capacitorEnergyMaximum;
    boosterEnergyMaximum = isFiniteNumber(options.boosterEnergyMaximum) && options.boosterEnergyMaximum > 0
      ? options.boosterEnergyMaximum
      : 800;
    boosterEnergyCurrent = boosterEnergyMaximum;
    engineSpeedMaximum = 62;
    droidCommandSpeed = 1;

    shieldFrontMaxUnits = Math.round(initFrontMax * SHIELD_SCALE);
    shieldBackMaxUnits = Math.round(initBackMax * SHIELD_SCALE);
    shieldBalanceFrontPct = initFrontPct;
    const initTotalShield = isFiniteNumber(options.shieldTotalCurrent) && options.shieldTotalCurrent >= 0
      ? Math.round(Math.min(options.shieldTotalCurrent, initFrontMax + initBackMax) * SHIELD_SCALE)
      : shieldFrontMaxUnits + shieldBackMaxUnits;
    const rebalanced = computeRebalancedShieldUnits(
      initTotalShield,
      shieldFrontMaxUnits,
      shieldBackMaxUnits,
      shieldBalanceFrontPct,
    );
    shieldFrontUnits = rebalanced.front;
    shieldBackUnits = rebalanced.back;

    powerUnits = allocateInitialPowerUnits(totalPowerUnits, options.initialPower);
    stations = new Map();
    memberToStation = new Map();
    for (const st of initialStationsSpec) {
      seedStationInternal(st);
    }

    commandStates = new Map();
    for (const cmdId of commandDefs.keys()) {
      commandStates.set(cmdId, { lastRunAtMs: null, readyAtMs: 0, runCount: 0 });
    }
    activeBoosts = new Map();
    initComponents();
    events = [];
    eventSeq = 0;
    clockMs = initialNowMs;
    lastSyncStamp = null;
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      errors: 0,
      powerShunts: 0,
      shieldAdjustments: 0,
      droidCommandsRun: 0,
      crewChanges: 0,
    };
  }

  function buildSnapshot(explicitNowMs) {
    const now = resolveNow(explicitNowMs);

    const stationList = [];
    let occupiedCount = 0;
    let offlineCount = 0;
    let destroyedStationCount = 0;
    for (const st of stations.values()) {
      if (st.occupantId) occupiedCount += 1;
      if (st.status === 'offline') offlineCount += 1;
      if (st.status === 'destroyed') destroyedStationCount += 1;
      stationList.push({
        id: st.id,
        label: st.label,
        deck: st.deck,
        type: st.type,
        status: st.status,
        occupantId: st.occupantId,
        occupiedAtMs: st.occupiedAtMs,
      });
    }

    let powerAllocatedUnits = 0;
    const powerSystems = Object.create(null);
    const powerOut = {};
    for (const sys of POB_POWER_SYSTEMS) {
      const u = powerUnits.get(sys) ?? 0;
      powerAllocatedUnits += u;
      powerSystems[sys] = unitsToNum(u, POWER_SCALE);
      powerOut[sys] = powerSystems[sys];
    }
    const powerTotal = unitsToNum(totalPowerUnits, POWER_SCALE);
    const powerAllocated = unitsToNum(powerAllocatedUnits, POWER_SCALE);

    const shieldFront = unitsToNum(shieldFrontUnits, SHIELD_SCALE);
    const shieldBack = unitsToNum(shieldBackUnits, SHIELD_SCALE);
    const shieldFrontMax = unitsToNum(shieldFrontMaxUnits, SHIELD_SCALE);
    const shieldBackMax = unitsToNum(shieldBackMaxUnits, SHIELD_SCALE);
    const shieldTotalUnits = shieldFrontUnits + shieldBackUnits;
    const shieldTotal = unitsToNum(shieldTotalUnits, SHIELD_SCALE);
    const shieldTotalMax = unitsToNum(shieldFrontMaxUnits + shieldBackMaxUnits, SHIELD_SCALE);
    const actualFrontPct = shieldTotalUnits > 0
      ? (shieldFrontUnits * 100) / shieldTotalUnits
      : shieldBalanceFrontPct;

    const commands = [];
    for (const [cmdId, def] of commandDefs.entries()) {
      const st = commandStates.get(cmdId) ?? { lastRunAtMs: null, readyAtMs: 0, runCount: 0 };
      const remainingMs = Math.max(0, st.readyAtMs - now);
      const ready = remainingMs <= 0;
      const progress = def.cooldownMs > 0
        ? clamp(1 - remainingMs / def.cooldownMs, 0, 1)
        : 1;
      commands.push({
        id: def.id,
        label: def.label,
        kind: def.kind,
        description: def.description,
        cooldownMs: def.cooldownMs,
        remainingMs,
        ready,
        readyAtMs: st.readyAtMs,
        lastRunAtMs: st.lastRunAtMs,
        runCount: st.runCount,
        progress,
      });
    }

    const boostsOut = [];
    for (const [boostId, boost] of activeBoosts.entries()) {
      if (now < boost.expiresAtMs) {
        boostsOut.push({
          id: boostId,
          label: boost.label,
          multiplier: boost.multiplier,
          startedAtMs: boost.startedAtMs,
          expiresAtMs: boost.expiresAtMs,
          remainingMs: boost.expiresAtMs - now,
        });
      }
    }

    const balance = componentModel.getBalance();
    const destroyedSet = new Set(balance.destroyedSlots);
    const components = [];
    let destroyedComponents = 0;
    let damagedComponents = 0;
    let operationalComponents = 0;
    for (const slot of componentSlots.values()) {
      const meta = componentMeta.get(slot.slotKey);
      const comp = slot.component;
      const isDestroyed = Boolean(comp && (comp.destroyed || destroyedSet.has(slot.slotKey)));
      const healthState = comp ? classifyComponentHealth({ ...comp, destroyed: isDestroyed }) : 'empty';
      if (healthState === 'destroyed') destroyedComponents += 1;
      else if (healthState === 'critical' || healthState === 'damaged') damagedComponents += 1;
      else if (healthState === 'operational') operationalComponents += 1;
      const hpRatio = comp && comp.hpMax > 0 ? clamp(comp.hpCurrent / comp.hpMax, 0, 1) : 0;
      const armorRatio = comp && comp.armorMax > 0 ? clamp(comp.armorCurrent / comp.armorMax, 0, 1) : 0;
      components.push({
        slotKey: slot.slotKey,
        kind: slot.kind,
        label: meta?.label ?? comp?.name ?? slot.slotKey,
        healthState,
        destroyed: isDestroyed,
        installed: Boolean(comp),
        name: comp?.name ?? null,
        hpCurrent: comp?.hpCurrent ?? 0,
        hpMax: comp?.hpMax ?? 0,
        hpRatio,
        armorCurrent: comp?.armorCurrent ?? 0,
        armorMax: comp?.armorMax ?? 0,
        armorRatio,
      });
    }

    const transform = flightTracker.getShipTransform(shipId);

    return deepFreeze({
      nowMs: now,
      ship: {
        id: shipId,
        name: shipName,
        typeName: shipTypeName,
        wingName,
        faction,
        destroyed: shipDestroyed,
        inHyperspace,
        chassisHpCurrent,
        chassisHpMax,
        chassisHpRatio: chassisHpMax > 0 ? clamp(chassisHpCurrent / chassisHpMax, 0, 1) : 0,
        reactorOutput,
        capacitorEnergyCurrent,
        capacitorEnergyMaximum,
        boosterEnergyCurrent,
        boosterEnergyMaximum,
        engineSpeedMaximum,
        droidCommandSpeed,
        lastSyncStamp,
        hasTransform: Boolean(transform),
      },
      stations: stationList,
      stationCounts: {
        total: stationList.length,
        occupied: occupiedCount,
        vacant: Math.max(0, stationList.length - occupiedCount - offlineCount - destroyedStationCount),
        offline: offlineCount,
        destroyed: destroyedStationCount,
      },
      power: {
        total: powerTotal,
        allocated: powerAllocated,
        conservationDelta: powerAllocated - powerTotal,
        systems: powerOut,
      },
      shields: {
        front: shieldFront,
        back: shieldBack,
        frontMax: shieldFrontMax,
        backMax: shieldBackMax,
        total: shieldTotal,
        totalMax: shieldTotalMax,
        balanceFrontPct: shieldBalanceFrontPct,
        actualFrontPct,
        rechargeRate: shieldRechargeRate,
        conservationDelta: (shieldFrontUnits + shieldBackUnits) - shieldTotalUnits,
      },
      droid: {
        commands,
        activeBoosts: boostsOut,
      },
      components,
      componentSummary: {
        total: components.length,
        operational: operationalComponents,
        damaged: damagedComponents,
        destroyed: destroyedComponents,
        totalMass: balance.totalMass,
        maxMass: balance.maxMass,
        totalEnergyDrain: balance.totalEnergyDrain,
        reactorGeneration: balance.reactorGeneration,
        overloaded: balance.reactorOverload || balance.massOverload,
      },
      events: events.map((e) => ({ ...e })),
      stats: { ...stats },
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber exceptions so runtime state remains consistent.
      }
    }
  }

  function setStationStatusByType(stationType, status) {
    let changed = false;
    for (const st of stations.values()) {
      if (st.type !== stationType) continue;
      if (st.status === status) continue;
      if (status === 'destroyed' || status === 'offline') {
        if (st.occupantId) {
          memberToStation.delete(st.occupantId);
          st.occupantId = null;
          st.occupiedAtMs = null;
        }
      }
      st.status = status;
      changed = true;
    }
    return changed;
  }

  function restoreDestroyedStationsByType(stationType) {
    if (shipDestroyed) return false;
    let changed = false;
    for (const st of stations.values()) {
      if (st.type !== stationType) continue;
      if (st.status !== 'destroyed') continue;
      st.status = 'vacant';
      changed = true;
    }
    return changed;
  }

  function updateComponentMaps(hpCurMap, hpMaxMap, armorCurMap, armorMaxMap, nameMap, flagsMap) {
    const touched = new Set([
      ...hpCurMap.keys(),
      ...hpMaxMap.keys(),
      ...armorCurMap.keys(),
      ...armorMaxMap.keys(),
      ...nameMap.keys(),
      ...flagsMap.keys(),
    ]);
    let changed = false;

    for (const slotIndex of touched) {
      const def = Object.hasOwn(POB_COMPONENT_SLOTS, slotIndex) ? POB_COMPONENT_SLOTS[slotIndex] : null;
      const slotKey = def ? def.slotKey : `slot_${slotIndex}`;
      if (!isSafeKey(slotKey)) continue;

      let existing = componentSlots.get(slotKey);
      if (!existing) {
        const defined = componentModel.defineSlot(slotKey, { kind: def?.kind ?? 'generic', allowed: true });
        if (!defined) continue;
        existing = { slotKey, kind: def?.kind ?? 'generic', component: null };
        componentSlots.set(slotKey, existing);
      }
      const prev = existing.component;
      const hpMaxCandidate = hpMaxMap.get(slotIndex);
      const hpCurCandidate = hpCurMap.get(slotIndex);
      const armorMaxCandidate = armorMaxMap.get(slotIndex);
      const armorCurCandidate = armorCurMap.get(slotIndex);
      const flagsCandidate = flagsMap.get(slotIndex);
      const nameCandidate = nameMap.get(slotIndex);

      const maxHp = isFiniteNumber(hpMaxCandidate) && hpMaxCandidate >= 0 ? hpMaxCandidate : (prev?.hpMax ?? 100);
      const curHp = isFiniteNumber(hpCurCandidate) && hpCurCandidate >= 0 ? Math.min(hpCurCandidate, maxHp > 0 ? maxHp : hpCurCandidate) : (prev?.hpCurrent ?? maxHp);
      const maxArmor = isFiniteNumber(armorMaxCandidate) && armorMaxCandidate >= 0 ? armorMaxCandidate : (prev?.armorMax ?? 0);
      const curArmor = isFiniteNumber(armorCurCandidate) && armorCurCandidate >= 0 ? Math.min(armorCurCandidate, maxArmor > 0 ? maxArmor : armorCurCandidate) : (prev?.armorCurrent ?? maxArmor);
      const compName = nameCandidate ? sanitizeText(nameCandidate, POB_LIMITS.maxTextLength) : (prev?.name ?? def?.name ?? slotKey);
      const destroyedByFlag = Number.isInteger(flagsCandidate) && (flagsCandidate & 1) !== 0;
      const effectiveHp = destroyedByFlag ? 0 : curHp;
      const isDestroyed = destroyedByFlag || (maxHp > 0 && curHp <= 0);

      if (!prev) {
        const res = componentModel.installComponent(slotKey, {
          key: `comp_${slotKey}`,
          name: compName,
          mass: 0,
          energyDrain: 0,
          energyGeneration: 0,
          armor: curArmor,
          maxArmor,
          hitpoints: effectiveHp,
          maxHitpoints: maxHp,
          destroyed: isDestroyed,
        });
        if (res.ok) {
          existing.component = {
            key: `comp_${slotKey}`,
            name: compName,
            hpCurrent: effectiveHp,
            hpMax: maxHp,
            armorCurrent: curArmor,
            armorMax: maxArmor,
            destroyed: isDestroyed,
          };
        }
      } else {
        componentModel.updateCondition(slotKey, {
          hitpoints: effectiveHp,
          maxHitpoints: maxHp,
          armor: curArmor,
          maxArmor,
          destroyed: isDestroyed,
        });
        prev.name = compName;
        prev.hpCurrent = effectiveHp;
        prev.hpMax = maxHp;
        prev.armorCurrent = curArmor;
        prev.armorMax = maxArmor;
        prev.destroyed = isDestroyed;
      }
      if (nameCandidate) {
        componentMeta.set(slotKey, { label: compName, kind: def?.kind ?? 'generic' });
      }
      const mappedStationType = Object.hasOwn(SLOT_TO_STATION_TYPE, slotKey) ? SLOT_TO_STATION_TYPE[slotKey] : null;
      if (mappedStationType) {
        if (isDestroyed) {
          setStationStatusByType(mappedStationType, 'destroyed');
        } else if (!shipDestroyed) {
          restoreDestroyedStationsByType(mappedStationType);
        }
      }
      changed = true;
    }
    return changed;
  }

  function applyShipField(packageId, name, value, maps) {
    let changed = false;
    if (packageId === BASELINE_PACKAGE_IDS.CLIENT_SERVER) {
      if (name === 'reactorEnergyGenerationRate' && isFiniteNumber(value) && value >= 0) {
        reactorOutput = value;
        changed = true;
      } else if (name === 'shieldRechargeRate' && isFiniteNumber(value) && value >= 0) {
        shieldRechargeRate = value;
        changed = true;
      } else if (name === 'capacitorEnergyMaximum' && isFiniteNumber(value) && value >= 0) {
        capacitorEnergyMaximum = value;
        capacitorEnergyCurrent = Math.min(capacitorEnergyCurrent, capacitorEnergyMaximum);
        changed = true;
      } else if (name === 'boosterEnergyMaximum' && isFiniteNumber(value) && value >= 0) {
        boosterEnergyMaximum = value;
        boosterEnergyCurrent = Math.min(boosterEnergyCurrent, boosterEnergyMaximum);
        changed = true;
      } else if (name === 'engineSpeedMaximum' && isFiniteNumber(value) && value >= 0) {
        engineSpeedMaximum = value;
        changed = true;
      } else if (name === 'droidInterfaceCommandSpeed' && isFiniteNumber(value) && value >= 0) {
        droidCommandSpeed = value;
        changed = true;
      } else if (name === 'componentNames') {
        for (const entry of extractPackedMapEntries(value)) {
          if (Number.isInteger(entry?.key) && typeof entry?.value === 'string') {
            maps.nameMap.set(entry.key, entry.value);
          }
        }
      }
    } else if (packageId === BASELINE_PACKAGE_IDS.SHARED) {
      if (name === 'maximumChassisHitPoints' && isFiniteNumber(value) && value >= 0) {
        chassisHpMax = value;
        chassisHpCurrent = Math.min(chassisHpCurrent, chassisHpMax);
        changed = true;
      } else if (name === 'currentChassisHitPoints' && isFiniteNumber(value) && value >= 0) {
        chassisHpCurrent = chassisHpMax > 0 ? Math.min(value, chassisHpMax) : value;
        changed = true;
      } else if (name === 'shieldHitpointsFrontMaximum' && isFiniteNumber(value) && value >= 0) {
        shieldFrontMaxUnits = Math.round(Math.min(value, POB_LIMITS.maxShieldValue) * SHIELD_SCALE);
        shieldFrontUnits = Math.min(shieldFrontUnits, shieldFrontMaxUnits);
        changed = true;
      } else if (name === 'shieldHitpointsBackMaximum' && isFiniteNumber(value) && value >= 0) {
        shieldBackMaxUnits = Math.round(Math.min(value, POB_LIMITS.maxShieldValue) * SHIELD_SCALE);
        shieldBackUnits = Math.min(shieldBackUnits, shieldBackMaxUnits);
        changed = true;
      } else if (name === 'componentHitpointsCurrent') {
        for (const entry of extractPackedMapEntries(value)) {
          if (Number.isInteger(entry?.key) && isFiniteNumber(entry?.value)) {
            maps.hpCurMap.set(entry.key, entry.value);
          }
        }
      } else if (name === 'componentHitpointsMaximum') {
        for (const entry of extractPackedMapEntries(value)) {
          if (Number.isInteger(entry?.key) && isFiniteNumber(entry?.value)) {
            maps.hpMaxMap.set(entry.key, entry.value);
          }
        }
      } else if (name === 'componentArmorHitpointsCurrent') {
        for (const entry of extractPackedMapEntries(value)) {
          if (Number.isInteger(entry?.key) && isFiniteNumber(entry?.value)) {
            maps.armorCurMap.set(entry.key, entry.value);
          }
        }
      } else if (name === 'componentArmorHitpointsMaximum') {
        for (const entry of extractPackedMapEntries(value)) {
          if (Number.isInteger(entry?.key) && isFiniteNumber(entry?.value)) {
            maps.armorMaxMap.set(entry.key, entry.value);
          }
        }
      } else if (name === 'componentFlags') {
        for (const entry of extractPackedMapEntries(value)) {
          if (Number.isInteger(entry?.key) && Number.isInteger(entry?.value)) {
            maps.flagsMap.set(entry.key, entry.value);
          }
        }
      }
    } else if (packageId === BASELINE_PACKAGE_IDS.CLIENT_SERVER_NP) {
      if (name === 'capacitorEnergyCurrent' && isFiniteNumber(value) && value >= 0) {
        capacitorEnergyCurrent = capacitorEnergyMaximum > 0 ? Math.min(value, capacitorEnergyMaximum) : value;
        changed = true;
      } else if (name === 'boosterEnergyCurrent' && isFiniteNumber(value) && value >= 0) {
        boosterEnergyCurrent = boosterEnergyMaximum > 0 ? Math.min(value, boosterEnergyMaximum) : value;
        changed = true;
      }
    } else if (packageId === BASELINE_PACKAGE_IDS.SHARED_NP) {
      if (name === 'shieldHitpointsFrontCurrent' && isFiniteNumber(value) && value >= 0) {
        shieldFrontUnits = Math.min(Math.round(Math.min(value, POB_LIMITS.maxShieldValue) * SHIELD_SCALE), shieldFrontMaxUnits);
        changed = true;
      } else if (name === 'shieldHitpointsBackCurrent' && isFiniteNumber(value) && value >= 0) {
        shieldBackUnits = Math.min(Math.round(Math.min(value, POB_LIMITS.maxShieldValue) * SHIELD_SCALE), shieldBackMaxUnits);
        changed = true;
      } else if (name === 'typeName' && typeof value === 'string') {
        shipTypeName = sanitizeText(value, POB_LIMITS.maxTextLength) || shipTypeName;
        changed = true;
      } else if (name === 'wingName' && typeof value === 'string') {
        wingName = sanitizeText(value, POB_LIMITS.maxTextLength);
        changed = true;
      } else if (name === 'faction' && typeof value === 'string') {
        faction = sanitizeText(value, POB_LIMITS.maxTextLength);
        changed = true;
      }
    }
    return changed;
  }

  function applyShipObjectMessage(msg) {
    const isBaseline = msg.type === 'BaselinesMessage';
    const isDelta = msg.type === 'DeltasMessage';
    const isShip = msg.objectType === 'SHIP' || msg.wireTag === SHIP_OBJECT_TAGS.SHIP;
    if ((!isBaseline && !isDelta) || !isShip || !msg.decoded) {
      return fail('unsupported_message', 'Unsupported ship object message.');
    }

    if (msg.target !== undefined && msg.target !== null) {
      const nextId = sanitizeText(msg.target, 32);
      if (nextId) shipId = nextId;
    }

    const maps = {
      hpCurMap: new Map(),
      hpMaxMap: new Map(),
      armorCurMap: new Map(),
      armorMaxMap: new Map(),
      nameMap: new Map(),
      flagsMap: new Map(),
    };
    let changed = false;

    if (isBaseline && msg.fields && typeof msg.fields === 'object') {
      for (const name of Object.keys(msg.fields)) {
        if (FORBIDDEN_KEYS.has(name)) continue;
        if (applyShipField(msg.packageId, name, msg.fields[name], maps)) changed = true;
      }
    } else if (isDelta && Array.isArray(msg.updates)) {
      for (const upd of msg.updates) {
        if (!upd || typeof upd !== 'object' || FORBIDDEN_KEYS.has(upd.name)) continue;
        if (applyShipField(msg.packageId, upd.name, upd.value, maps)) changed = true;
      }
    }

    const compsChanged = updateComponentMaps(
      maps.hpCurMap,
      maps.hpMaxMap,
      maps.armorCurMap,
      maps.armorMaxMap,
      maps.nameMap,
      maps.flagsMap,
    );
    if (compsChanged) changed = true;

    const totalShieldUnits = shieldFrontUnits + shieldBackUnits;
    if (totalShieldUnits > 0) {
      shieldBalanceFrontPct = (shieldFrontUnits * 100) / totalShieldUnits;
    }

    stats.messagesApplied += 1;
    if (changed) {
      pushEvent('ship_sync', `${msg.type} pkg ${msg.packageId} applied`);
      notify();
    }
    return ok({ applied: true, changed, type: msg.type, packageId: msg.packageId });
  }

  function applySpaceMessage(msg) {
    const applied = flightTracker.apply(msg);
    if (!applied) {
      return fail('ignored_message', 'Space message ignored by tracker.');
    }
    stats.messagesApplied += 1;

    if (msg.type === 'ShipUpdateTransformMessage' && Number.isInteger(msg.syncStampLong)) {
      lastSyncStamp = msg.syncStampLong;
    } else if (msg.type === 'DestroyShipMessage') {
      shipDestroyed = true;
      chassisHpCurrent = 0;
      for (const st of stations.values()) {
        if (st.occupantId) {
          memberToStation.delete(st.occupantId);
          st.occupantId = null;
          st.occupiedAtMs = null;
        }
        st.status = 'destroyed';
      }
      pushEvent('ship_destroyed', `Ship destroyed (severity ${isFiniteNumber(msg.severity) ? msg.severity : 0})`);
    } else if (msg.type === 'DestroyShipComponentMessage') {
      const slotDef = Object.hasOwn(POB_COMPONENT_SLOTS, msg.chassisSlot)
        ? POB_COMPONENT_SLOTS[msg.chassisSlot]
        : null;
      const slotKey = slotDef ? slotDef.slotKey : `slot_${msg.chassisSlot}`;
      if (isSafeKey(slotKey)) {
        componentModel.updateCondition(slotKey, { hitpoints: 0 });
        const slotRec = componentSlots.get(slotKey);
        if (slotRec?.component) {
          slotRec.component.hpCurrent = 0;
          slotRec.component.destroyed = true;
        }
        const mappedStationType = Object.hasOwn(SLOT_TO_STATION_TYPE, slotKey)
          ? SLOT_TO_STATION_TYPE[slotKey]
          : null;
        if (mappedStationType) {
          setStationStatusByType(mappedStationType, 'destroyed');
        }
        pushEvent('component_destroyed', `${slotDef?.name ?? slotKey} destroyed`);
      }
    } else if (msg.type === 'HyperspaceMessage') {
      inHyperspace = true;
      pushEvent('hyperspace', 'Ship entered hyperspace');
    }

    notify();
    return ok({ applied: true, type: msg.type });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      stats.errors += 1;
      return fail('invalid_message', 'Message must be an object with a string type.');
    }
    if ((msg.type === 'BaselinesMessage' || msg.type === 'DeltasMessage')
      && (msg.objectType === 'SHIP' || msg.wireTag === SHIP_OBJECT_TAGS.SHIP)) {
      return applyShipObjectMessage(msg);
    }
    if (SPACE_MESSAGE_TYPE_SET.has(msg.type)) {
      return applySpaceMessage(msg);
    }
    return fail('unsupported_message', `Unsupported message type: ${sanitizeText(msg.type, 48)}`, { type: msg.type });
  }

  function applyPacket(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.buffer?.detached || bytes.byteLength < 6) {
      stats.errors += 1;
      return fail('protocol', 'Packet must be a non-empty Uint8Array.');
    }

    let parsed;
    try {
      parsed = parseParityObjectMessage(bytes);
      if (parsed === undefined) {
        parsed = parseParityMessage(bytes);
      }
      if (parsed === undefined) {
        parsed = parseShipObjectMessage(bytes);
      }
      if (parsed === null || parsed === undefined) {
        parsed = parseSpaceMessage(bytes);
      }
    } catch {
      stats.errors += 1;
      return fail('protocol', 'Failed to decode packet.');
    }

    if (!parsed) {
      return fail('unsupported_packet', 'Packet opcode or tag is not handled.');
    }
    const res = applyMessage(parsed);
    if (res.ok) stats.packetsApplied += 1;
    return res;
  }

  function registerStation(st) {
    const res = seedStationInternal(st);
    if (!res.ok) return fail(res.code, 'Unable to register station.');
    pushEvent('station_registered', `${res.station.label} (${res.station.type})`);
    notify();
    return ok({ station: res.station });
  }

  function assignCrew(stationId, memberId) {
    if (!isSafeKey(stationId)) return fail('invalid_station_id', 'Invalid station id.');
    if (!isSafeKey(memberId)) return fail('invalid_member_id', 'Invalid crew member id.');
    const st = stations.get(stationId);
    if (!st) return fail('unknown_station', 'Station not found.');
    if (st.status === 'destroyed') return fail('station_destroyed', 'Station is destroyed.');
    if (st.status === 'offline') return fail('station_offline', 'Station is offline.');

    const now = resolveNow();
    if (st.occupantId === memberId) {
      return ok({ changed: false, station: { ...st }, vacatedStationId: null });
    }

    let vacatedStationId = null;
    const prevStationId = memberToStation.get(memberId);
    if (prevStationId && prevStationId !== stationId) {
      const prevSt = stations.get(prevStationId);
      if (prevSt && prevSt.occupantId === memberId) {
        prevSt.occupantId = null;
        prevSt.occupiedAtMs = null;
        if (prevSt.status === 'occupied') prevSt.status = 'vacant';
        vacatedStationId = prevStationId;
      }
    }

    if (st.occupantId && st.occupantId !== memberId) {
      memberToStation.delete(st.occupantId);
    }

    st.occupantId = memberId;
    st.occupiedAtMs = now;
    st.status = 'occupied';
    memberToStation.set(memberId, stationId);
    stats.crewChanges += 1;
    pushEvent('crew_assigned', `${memberId} assigned to ${st.label}`);
    notify();
    return ok({ changed: true, station: { ...st }, vacatedStationId });
  }

  function vacateStation(stationId) {
    if (!isSafeKey(stationId)) return fail('invalid_station_id', 'Invalid station id.');
    const st = stations.get(stationId);
    if (!st) return fail('unknown_station', 'Station not found.');
    if (!st.occupantId) {
      return ok({ changed: false, previousMemberId: null, station: { ...st } });
    }
    const previousMemberId = st.occupantId;
    memberToStation.delete(previousMemberId);
    st.occupantId = null;
    st.occupiedAtMs = null;
    if (st.status === 'occupied') st.status = 'vacant';
    stats.crewChanges += 1;
    pushEvent('crew_vacated', `${previousMemberId} vacated ${st.label}`);
    notify();
    return ok({ changed: true, previousMemberId, station: { ...st } });
  }

  function routePower(fromSys, toSys, amount) {
    if (!isSafeKey(fromSys) || !POWER_SYSTEM_SET.has(fromSys)) {
      return fail('invalid_system', 'Invalid source power system.');
    }
    if (!isSafeKey(toSys) || !POWER_SYSTEM_SET.has(toSys)) {
      return fail('invalid_system', 'Invalid target power system.');
    }
    if (fromSys === toSys) {
      return fail('same_system', 'Source and target power systems must differ.');
    }
    if (!isFiniteNumber(amount) || amount <= 0) {
      return fail('invalid_amount', 'Transfer amount must be a positive finite number.');
    }

    const fromUnits = powerUnits.get(fromSys) ?? 0;
    if (fromUnits <= 0) {
      return fail('insufficient_power', `${fromSys} has no power available to shunt.`);
    }

    const rawRequested = amount * POWER_SCALE;
    const requestedUnits = Number.isFinite(rawRequested) ? Math.round(rawRequested) : 0;
    if (!Number.isFinite(requestedUnits) || requestedUnits <= 0) {
      return fail('invalid_amount', 'Transfer amount is too small or out of range.');
    }

    const transferUnits = Math.min(fromUnits, requestedUnits);
    const toUnits = powerUnits.get(toSys) ?? 0;
    const nextFromUnits = fromUnits - transferUnits;
    const nextToUnits = toUnits + transferUnits;
    if (!Number.isFinite(nextFromUnits) || !Number.isFinite(nextToUnits)) {
      return fail('invalid_amount', 'Transfer result is not finite.');
    }
    powerUnits.set(fromSys, nextFromUnits);
    powerUnits.set(toSys, nextToUnits);
    stats.powerShunts += 1;

    const transferred = unitsToNum(transferUnits, POWER_SCALE);
    pushEvent('power_shunt', `Shunted ${transferred} from ${fromSys} to ${toSys}`);
    notify();
    return ok({
      from: fromSys,
      to: toSys,
      requested: amount,
      transferred,
      clamped: transferUnits < requestedUnits,
      fromValue: unitsToNum(powerUnits.get(fromSys), POWER_SCALE),
      toValue: unitsToNum(powerUnits.get(toSys), POWER_SCALE),
    });
  }

  function setShieldBalance(frontPct) {
    if (!isFiniteNumber(frontPct)) {
      return fail('invalid_balance', 'Shield balance must be a finite number.');
    }
    const clampedPct = clamp(frontPct, 0, 100);
    const totalUnits = shieldFrontUnits + shieldBackUnits;
    const rebalanced = computeRebalancedShieldUnits(
      totalUnits,
      shieldFrontMaxUnits,
      shieldBackMaxUnits,
      clampedPct,
    );
    shieldFrontUnits = rebalanced.front;
    shieldBackUnits = rebalanced.back;
    shieldBalanceFrontPct = clampedPct;
    stats.shieldAdjustments += 1;

    pushEvent(
      'shield_balance',
      `Shields balanced ${Math.round(clampedPct)}% fore / ${Math.round(100 - clampedPct)}% aft`,
    );
    notify();
    return ok({
      requestedPct: frontPct,
      balanceFrontPct: clampedPct,
      clamped: clampedPct !== frontPct,
      front: unitsToNum(shieldFrontUnits, SHIELD_SCALE),
      back: unitsToNum(shieldBackUnits, SHIELD_SCALE),
      total: unitsToNum(shieldFrontUnits + shieldBackUnits, SHIELD_SCALE),
    });
  }

  function runDroidCommand(cmdId, explicitNowMs) {
    if (!isSafeKey(cmdId) || !commandDefs.has(cmdId)) {
      return fail('unknown_command', 'Unknown droid command.');
    }
    const def = commandDefs.get(cmdId);
    const st = commandStates.get(cmdId);
    const now = resolveNow(explicitNowMs);
    if (now > clockMs) clockMs = now;

    // If droid stations exist and every single one is destroyed, block droid commands.
    let droidStationCount = 0;
    let aliveDroidStationCount = 0;
    for (const station of stations.values()) {
      if (station.type === 'droid') {
        droidStationCount += 1;
        if (station.status !== 'destroyed') aliveDroidStationCount += 1;
      }
    }
    if (droidStationCount > 0 && aliveDroidStationCount === 0) {
      return fail('droid_offline', 'All droid interface stations are destroyed.');
    }

    if (now < st.readyAtMs) {
      return fail('cooldown', `${def.label} is cooling down.`, {
        cmdId,
        remainingMs: st.readyAtMs - now,
        readyAtMs: st.readyAtMs,
      });
    }

    let effect = { kind: def.kind };
    if (def.kind === 'repair') {
      const before = chassisHpCurrent;
      chassisHpCurrent = Math.min(chassisHpMax, chassisHpCurrent + def.repairAmount);
      effect = {
        kind: def.kind,
        repairedHull: chassisHpCurrent - before,
        chassisHpCurrent,
        chassisHpMax,
      };
    } else if (def.kind === 'shield_boost') {
      const boostUnits = Math.round(def.boostAmount * SHIELD_SCALE);
      const beforeTotal = shieldFrontUnits + shieldBackUnits;
      const maxTotal = shieldFrontMaxUnits + shieldBackMaxUnits;
      const targetTotal = Math.min(maxTotal, beforeTotal + boostUnits);
      const rebalanced = computeRebalancedShieldUnits(
        targetTotal,
        shieldFrontMaxUnits,
        shieldBackMaxUnits,
        shieldBalanceFrontPct,
      );
      shieldFrontUnits = rebalanced.front;
      shieldBackUnits = rebalanced.back;
      effect = {
        kind: def.kind,
        boosted: unitsToNum((shieldFrontUnits + shieldBackUnits) - beforeTotal, SHIELD_SCALE),
        front: unitsToNum(shieldFrontUnits, SHIELD_SCALE),
        back: unitsToNum(shieldBackUnits, SHIELD_SCALE),
      };
    } else if (def.kind === 'capacitor_boost') {
      const beforeCap = capacitorEnergyCurrent;
      capacitorEnergyCurrent = Math.min(capacitorEnergyMaximum, capacitorEnergyCurrent + def.energyBoost);
      const engUnits = powerUnits.get('engines') ?? 0;
      const shiftUnits = Math.min(engUnits, Math.round(def.powerShift * POWER_SCALE));
      if (shiftUnits > 0) {
        powerUnits.set('engines', engUnits - shiftUnits);
        powerUnits.set('capacitor', (powerUnits.get('capacitor') ?? 0) + shiftUnits);
      }
      effect = {
        kind: def.kind,
        energyAdded: capacitorEnergyCurrent - beforeCap,
        powerShifted: unitsToNum(shiftUnits, POWER_SCALE),
      };
    } else if (def.kind === 'engine_boost') {
      const expiresAtMs = now + def.durationMs;
      activeBoosts.set(cmdId, {
        id: cmdId,
        label: def.label,
        multiplier: def.multiplier,
        startedAtMs: now,
        expiresAtMs,
      });
      effect = {
        kind: def.kind,
        multiplier: def.multiplier,
        durationMs: def.durationMs,
        expiresAtMs,
      };
    } else if (def.kind === 'component_repair') {
      let targetSlot = null;
      let lowestRatio = 1;
      for (const slot of componentSlots.values()) {
        if (!slot.component || slot.component.hpMax <= 0) continue;
        const ratio = slot.component.hpCurrent / slot.component.hpMax;
        if (ratio < lowestRatio) {
          lowestRatio = ratio;
          targetSlot = slot;
        }
      }
      if (targetSlot) {
        const beforeHp = targetSlot.component.hpCurrent;
        const maxHp = targetSlot.component.hpMax;
        const afterHp = Math.min(maxHp, beforeHp + def.repairAmount);
        componentModel.updateCondition(targetSlot.slotKey, {
          hitpoints: afterHp,
          maxHitpoints: maxHp,
          destroyed: afterHp <= 0,
        });
        targetSlot.component.hpCurrent = afterHp;
        targetSlot.component.destroyed = afterHp <= 0;
        if (afterHp > 0 && !shipDestroyed) {
          const mappedStationType = Object.hasOwn(SLOT_TO_STATION_TYPE, targetSlot.slotKey)
            ? SLOT_TO_STATION_TYPE[targetSlot.slotKey]
            : null;
          if (mappedStationType) {
            restoreDestroyedStationsByType(mappedStationType);
          }
        }
        effect = {
          kind: def.kind,
          slotKey: targetSlot.slotKey,
          repaired: afterHp - beforeHp,
          hpCurrent: afterHp,
          hpMax: maxHp,
        };
      } else {
        effect = { kind: def.kind, slotKey: null, repaired: 0 };
      }
    }

    st.lastRunAtMs = now;
    st.readyAtMs = now + def.cooldownMs;
    st.runCount += 1;
    stats.droidCommandsRun += 1;
    pushEvent('droid_command', `${def.label} executed`);
    notify();
    return ok({
      cmdId,
      cooldownMs: def.cooldownMs,
      readyAtMs: st.readyAtMs,
      effect,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite number.');
    }
    if (nowMs < clockMs) {
      return ok({ nowMs: clockMs, dtMs: 0, advanced: false, expiredBoosts: 0 });
    }
    const prevMs = clockMs;
    const dtMs = nowMs - prevMs;
    clockMs = nowMs;

    let changed = false;
    let expiredBoosts = 0;
    for (const [boostId, boost] of activeBoosts.entries()) {
      if (nowMs >= boost.expiresAtMs) {
        activeBoosts.delete(boostId);
        expiredBoosts += 1;
        changed = true;
      }
    }

    for (const st of commandStates.values()) {
      if (st.readyAtMs > prevMs && st.readyAtMs <= nowMs) {
        changed = true;
      }
    }

    if (shieldRechargeRate > 0 && Number.isFinite(dtMs) && dtMs > 0) {
      const totalBefore = shieldFrontUnits + shieldBackUnits;
      const totalMax = shieldFrontMaxUnits + shieldBackMaxUnits;
      if (totalBefore < totalMax) {
        const rawShare = totalPowerUnits > 0 ? (powerUnits.get('shields') ?? 0) / totalPowerUnits : DEFAULT_POWER_WEIGHTS.shields;
        const shieldShare = Number.isFinite(rawShare) ? rawShare : 0;
        const rawFactor = shieldShare / DEFAULT_POWER_WEIGHTS.shields;
        const factor = Math.max(0.25, Number.isFinite(rawFactor) ? rawFactor : 0);
        const rawRecharge = shieldRechargeRate * (dtMs / 1000) * factor * SHIELD_SCALE;
        const rechargeUnits = Number.isFinite(rawRecharge) ? Math.round(rawRecharge) : 0;
        if (Number.isFinite(rechargeUnits) && rechargeUnits > 0) {
          const rawNextTotal = totalBefore + rechargeUnits;
          const nextTotal = Number.isFinite(rawNextTotal) ? Math.min(totalMax, rawNextTotal) : totalMax;
          const rebalanced = computeRebalancedShieldUnits(
            nextTotal,
            shieldFrontMaxUnits,
            shieldBackMaxUnits,
            shieldBalanceFrontPct,
          );
          shieldFrontUnits = rebalanced.front;
          shieldBackUnits = rebalanced.back;
          changed = true;
        }
      }
    }

    if (changed) notify();
    return ok({
      nowMs: clockMs,
      dtMs,
      advanced: dtMs > 0,
      expiredBoosts,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe(fn) requires a function.');
    }
    if (listeners.size >= maxSubscribers && !listeners.has(fn)) {
      return () => {};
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
    resetState();
    pushEvent('reset', 'POB interior state reset');
    notify();
    return buildSnapshot();
  }

  resetState();

  return Object.freeze({
    applyPacket,
    applyMessage,
    registerStation,
    assignCrew,
    vacateStation,
    runDroidCommand,
    routePower,
    setShieldBalance,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Re-export key metadata helpers for callers inspecting canonical POB constants.
export { MAP_DELTA_CMDS, SHIP_OBJECT_TAGS };

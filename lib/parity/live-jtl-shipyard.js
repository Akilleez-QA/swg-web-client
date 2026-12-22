// Live JTL Shipyard, Loadout & Component Tuner runtime.
// Wires directly to:
//   - ui-mediators-space-custom.js (ShipComponentModel, WeaponGroupModel)
//   - object-baselines-ship.js     (SHIP_OBJECT_TAGS, SHIP_OBJECT_SCHEMAS, MAP_DELTA_CMDS, parseShipObjectMessage)
//   - space-messages.js            (SpaceFlightTracker, parseSpaceMessage, SPACE_MESSAGE_OPCODES)
//   - index.js                     (parseParityMessage, parseParityObjectMessage)
//
// Browser/Node-safe ESM; zero external dependencies, zero hardcoded host paths.

import {
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import { asBytes } from './_bytes.js';
import {
  SHIP_OBJECT_TAGS,
  SHIP_OBJECT_SCHEMAS,
  MAP_DELTA_CMDS,
  BASELINE_PACKAGE_IDS,
  parseShipObjectMessage,
} from './object-baselines-ship.js';
import {
  SPACE_MESSAGE_OPCODES,
  SpaceFlightTracker,
  parseSpaceMessage,
} from './space-messages.js';
import {
  ShipComponentModel,
  WeaponGroupModel,
} from './ui-mediators-space-custom.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const DEFAULT_MAX_GROUPS = 4;
const DEFAULT_MAX_WIRE_SHIPS = 64;
const DEFAULT_MAX_SUBSCRIBERS = 64;

// Canonical SWG explicit ship chassis slots (ShipChassisSlotType.h:22-49).
export const SHIP_CHASSIS_SLOTS = Object.freeze([
  Object.freeze({ index: 0, slotKey: 'reactor', label: 'Reactor', kind: 'reactor', isWeapon: false }),
  Object.freeze({ index: 1, slotKey: 'engine', label: 'Engine', kind: 'engine', isWeapon: false }),
  Object.freeze({ index: 2, slotKey: 'shield_0', label: 'Shield Generator', kind: 'shield', isWeapon: false }),
  Object.freeze({ index: 3, slotKey: 'shield_1', label: 'Secondary Shield', kind: 'shield', isWeapon: false }),
  Object.freeze({ index: 4, slotKey: 'armor_0', label: 'Front Armor', kind: 'armor', isWeapon: false }),
  Object.freeze({ index: 5, slotKey: 'armor_1', label: 'Rear Armor', kind: 'armor', isWeapon: false }),
  Object.freeze({ index: 6, slotKey: 'capacitor', label: 'Capacitor', kind: 'capacitor', isWeapon: false }),
  Object.freeze({ index: 7, slotKey: 'booster', label: 'Booster', kind: 'booster', isWeapon: false }),
  Object.freeze({ index: 8, slotKey: 'droid_interface', label: 'Droid Interface', kind: 'droid_interface', isWeapon: false }),
  Object.freeze({ index: 9, slotKey: 'bridge', label: 'Bridge', kind: 'bridge', isWeapon: false }),
  Object.freeze({ index: 10, slotKey: 'hangar', label: 'Hangar', kind: 'hangar', isWeapon: false }),
  Object.freeze({ index: 11, slotKey: 'targeting_station', label: 'Targeting Station', kind: 'targeting_station', isWeapon: false }),
  Object.freeze({ index: 12, slotKey: 'cargo_hold', label: 'Cargo Hold', kind: 'cargo_hold', isWeapon: false }),
  Object.freeze({ index: 13, slotKey: 'modification_0', label: 'Modification 1', kind: 'modification', isWeapon: false }),
  Object.freeze({ index: 14, slotKey: 'modification_1', label: 'Modification 2', kind: 'modification', isWeapon: false }),
  Object.freeze({ index: 15, slotKey: 'weapon_0', label: 'Weapon 1', kind: 'weapon', isWeapon: true }),
  Object.freeze({ index: 16, slotKey: 'weapon_1', label: 'Weapon 2', kind: 'weapon', isWeapon: true }),
  Object.freeze({ index: 17, slotKey: 'weapon_2', label: 'Weapon 3', kind: 'weapon', isWeapon: true }),
  Object.freeze({ index: 18, slotKey: 'weapon_3', label: 'Weapon 4', kind: 'weapon', isWeapon: true }),
  Object.freeze({ index: 19, slotKey: 'weapon_4', label: 'Weapon 5', kind: 'weapon', isWeapon: true }),
  Object.freeze({ index: 20, slotKey: 'weapon_5', label: 'Weapon 6', kind: 'weapon', isWeapon: true }),
  Object.freeze({ index: 21, slotKey: 'weapon_6', label: 'Weapon 7', kind: 'weapon', isWeapon: true }),
  Object.freeze({ index: 22, slotKey: 'weapon_7', label: 'Weapon 8', kind: 'weapon', isWeapon: true }),
]);

const SLOT_BY_KEY = new Map(SHIP_CHASSIS_SLOTS.map((s) => [s.slotKey, s]));
const SLOT_BY_INDEX = new Map(SHIP_CHASSIS_SLOTS.map((s) => [s.index, s]));

const SPACE_TRACKER_TYPES = new Set(Object.keys(SPACE_MESSAGE_OPCODES));

const DEFAULT_CHASSIS_PRESETS = Object.freeze([
  Object.freeze({
    id: 'xwing',
    name: 'T-65 X-Wing',
    source: 'preset',
    networkId: null,
    maxMass: 100_000,
    reactorOutput: 12_000,
    baseSpeed: 85,
    baseTurnRate: 50,
    basePitchRate: 50,
    baseYawRate: 50,
    baseRollRate: 60,
    baseShieldFront: 400,
    baseShieldBack: 300,
    baseArmor: 1_200,
    baseHull: 1_500,
    baseCapacitor: 1_000,
    baseBooster: 800,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'armor_0', 'armor_1',
      'capacitor', 'booster', 'droid_interface',
      'weapon_0', 'weapon_1', 'weapon_2', 'weapon_3',
    ]),
  }),
  Object.freeze({
    id: 'tie_interceptor',
    name: 'TIE/IN Interceptor',
    source: 'preset',
    networkId: null,
    maxMass: 80_000,
    reactorOutput: 10_000,
    baseSpeed: 105,
    baseTurnRate: 68,
    basePitchRate: 70,
    baseYawRate: 66,
    baseRollRate: 85,
    baseShieldFront: 150,
    baseShieldBack: 150,
    baseArmor: 700,
    baseHull: 950,
    baseCapacitor: 900,
    baseBooster: 700,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'armor_0', 'armor_1',
      'capacitor', 'booster',
      'weapon_0', 'weapon_1', 'weapon_2', 'weapon_3',
    ]),
  }),
  Object.freeze({
    id: 'z95',
    name: 'Z-95 Headhunter',
    source: 'preset',
    networkId: null,
    maxMass: 65_000,
    reactorOutput: 8_000,
    baseSpeed: 78,
    baseTurnRate: 54,
    basePitchRate: 55,
    baseYawRate: 53,
    baseRollRate: 65,
    baseShieldFront: 250,
    baseShieldBack: 200,
    baseArmor: 850,
    baseHull: 1_100,
    baseCapacitor: 750,
    baseBooster: 600,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'armor_0', 'armor_1',
      'capacitor', 'booster', 'droid_interface',
      'weapon_0', 'weapon_1',
    ]),
  }),
  Object.freeze({
    id: 'yt1300',
    name: 'YT-1300 Freighter',
    source: 'preset',
    networkId: null,
    maxMass: 220_000,
    reactorOutput: 24_000,
    baseSpeed: 62,
    baseTurnRate: 28,
    basePitchRate: 26,
    baseYawRate: 30,
    baseRollRate: 32,
    baseShieldFront: 900,
    baseShieldBack: 750,
    baseArmor: 3_200,
    baseHull: 4_000,
    baseCapacitor: 2_000,
    baseBooster: 1_500,
    allowedSlots: Object.freeze([
      'reactor', 'engine', 'shield_0', 'shield_1', 'armor_0', 'armor_1',
      'capacitor', 'booster', 'droid_interface', 'cargo_hold',
      'weapon_0', 'weapon_1', 'weapon_2', 'weapon_3',
    ]),
  }),
]);

const DEFAULT_COMPONENT_CATALOG = Object.freeze([
  Object.freeze({
    key: 'reactor_mk2',
    name: 'Corellian Mk II Reactor',
    kind: 'reactor',
    mass: 12_000,
    energyDrain: 0,
    energyGeneration: 6_500,
    armor: 300,
    maxArmor: 300,
    hitpoints: 500,
    maxHitpoints: 500,
  }),
  Object.freeze({
    key: 'engine_ion_mk2',
    name: 'Incom Ion Drive Mk II',
    kind: 'engine',
    mass: 11_000,
    energyDrain: 2_200,
    speedDelta: 18,
    turnDelta: 8,
    pitchDelta: 8,
    yawDelta: 8,
    rollDelta: 10,
    armor: 250,
    maxArmor: 250,
    hitpoints: 450,
    maxHitpoints: 450,
  }),
  Object.freeze({
    key: 'shield_deflector_mk2',
    name: 'Novaldex Deflector Mk II',
    kind: 'shield',
    mass: 10_000,
    energyDrain: 2_800,
    shieldFrontDelta: 280,
    shieldBackDelta: 240,
    armor: 200,
    maxArmor: 200,
    hitpoints: 400,
    maxHitpoints: 400,
  }),
  Object.freeze({
    key: 'armor_durasteel_mk2',
    name: 'Durasteel Hull Plate',
    kind: 'armor',
    mass: 14_000,
    energyDrain: 200,
    armorDelta: 650,
    speedDelta: -4,
    turnDelta: -3,
    armor: 650,
    maxArmor: 650,
    hitpoints: 650,
    maxHitpoints: 650,
  }),
  Object.freeze({
    key: 'cap_high_output',
    name: 'High-Output Capacitor',
    kind: 'capacitor',
    mass: 8_000,
    energyDrain: 1_800,
    capacitorDelta: 500,
    armor: 150,
    maxArmor: 150,
    hitpoints: 350,
    maxHitpoints: 350,
  }),
  Object.freeze({
    key: 'booster_afterburner',
    name: 'Twin Afterburner Booster',
    kind: 'booster',
    mass: 9_000,
    energyDrain: 1_600,
    boosterDelta: 400,
    speedDelta: 6,
    armor: 150,
    maxArmor: 150,
    hitpoints: 300,
    maxHitpoints: 300,
  }),
  Object.freeze({
    key: 'droid_astromech_r2',
    name: 'R2 Astromech Interface',
    kind: 'droid_interface',
    mass: 3_000,
    energyDrain: 500,
    armor: 100,
    maxArmor: 100,
    hitpoints: 200,
    maxHitpoints: 200,
  }),
  Object.freeze({
    key: 'cargo_bay_std',
    name: 'Standard Cargo Bay',
    kind: 'cargo_hold',
    mass: 8_000,
    energyDrain: 100,
    turnDelta: -2,
    armor: 200,
    maxArmor: 200,
    hitpoints: 300,
    maxHitpoints: 300,
  }),
  Object.freeze({
    key: 'blaster_kx9',
    name: 'KX9 Laser Cannon',
    kind: 'weapon',
    mass: 6_500,
    energyDrain: 1_100,
    energyPerShot: 28,
    turnDelta: -1,
    armor: 120,
    maxArmor: 120,
    hitpoints: 250,
    maxHitpoints: 250,
  }),
  Object.freeze({
    key: 'ion_cannon_sw4',
    name: 'SW-4 Ion Cannon',
    kind: 'weapon',
    mass: 7_200,
    energyDrain: 1_400,
    energyPerShot: 35,
    turnDelta: -1,
    armor: 140,
    maxArmor: 140,
    hitpoints: 260,
    maxHitpoints: 260,
  }),
]);

function isPlainKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asUint8(input) {
  try {
    return asBytes(input);
  } catch {
    return null;
  }
}

function clonePlain(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 8) return null;
  if (value instanceof Uint8Array) return Array.from(value);
  if (Array.isArray(value)) return value.map((item) => clonePlain(item, depth + 1));
  const out = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    Object.defineProperty(out, key, {
      value: clonePlain(value[key], depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return value;
}

function normalizeSlot(slot) {
  if (typeof slot === 'number') {
    if (!Number.isInteger(slot)) return null;
    return SLOT_BY_INDEX.get(slot) ?? null;
  }
  if (typeof slot === 'string') {
    if (FORBIDDEN_KEYS.has(slot)) return null;
    if (SLOT_BY_KEY.has(slot)) return SLOT_BY_KEY.get(slot);
    if (/^\d+$/.test(slot)) {
      const idx = Number.parseInt(slot, 10);
      return SLOT_BY_INDEX.get(idx) ?? null;
    }
    const m = /^slot_(\d+)$/.exec(slot);
    if (m) {
      const idx = Number.parseInt(m[1], 10);
      return SLOT_BY_INDEX.get(idx) ?? null;
    }
  }
  return null;
}

function pushError(errors, code, message, extra = {}) {
  errors.push(Object.freeze({ code, message, ...extra }));
}

function readStrictNonNegative(obj, field, fallback, errors, ctx = {}) {
  if (obj[field] === undefined || obj[field] === null) return fallback;
  const val = obj[field];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    pushError(errors, 'invalid_number', `${field} must be a finite number.`, { field, ...ctx });
    return fallback;
  }
  if (val < 0) {
    pushError(errors, 'negative_value', `${field} must be >= 0.`, { field, ...ctx });
    return fallback;
  }
  return val;
}

function readStrictDelta(obj, field, fallback, errors, ctx = {}) {
  if (obj[field] === undefined || obj[field] === null) return fallback;
  const val = obj[field];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    pushError(errors, 'invalid_number', `${field} must be a finite number.`, { field, ...ctx });
    return fallback;
  }
  return val;
}

function normalizeChassis(raw, errors) {
  if (!isPlainObject(raw)) {
    pushError(errors, 'invalid_chassis', 'Chassis specification must be an object.');
    return null;
  }
  const id = isPlainKey(raw.id) ? raw.id : (isPlainKey(raw.chassisKey) ? raw.chassisKey : 'custom_chassis');
  const name = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim().slice(0, 64) : id;

  const maxMass = readStrictNonNegative(raw, 'maxMass', NaN, errors, { scope: 'chassis' });
  if (raw.maxMass === undefined || raw.maxMass === null) {
    pushError(errors, 'missing_max_mass', 'Chassis maxMass is required.', { field: 'maxMass', scope: 'chassis' });
  }
  const reactorOutput = readStrictNonNegative(raw, 'reactorOutput', 0, errors, { scope: 'chassis' });
  const baseSpeed = readStrictNonNegative(raw, 'baseSpeed', 0, errors, { scope: 'chassis' });
  const baseTurnRate = readStrictNonNegative(raw, 'baseTurnRate', 0, errors, { scope: 'chassis' });
  const basePitchRate = readStrictNonNegative(raw, 'basePitchRate', baseTurnRate, errors, { scope: 'chassis' });
  const baseYawRate = readStrictNonNegative(raw, 'baseYawRate', baseTurnRate, errors, { scope: 'chassis' });
  const baseRollRate = readStrictNonNegative(raw, 'baseRollRate', baseTurnRate, errors, { scope: 'chassis' });
  const baseShieldFront = readStrictNonNegative(raw, 'baseShieldFront', 0, errors, { scope: 'chassis' });
  const baseShieldBack = readStrictNonNegative(raw, 'baseShieldBack', 0, errors, { scope: 'chassis' });
  const baseArmor = readStrictNonNegative(raw, 'baseArmor', 0, errors, { scope: 'chassis' });
  const baseHull = readStrictNonNegative(raw, 'baseHull', baseArmor, errors, { scope: 'chassis' });
  const baseCapacitor = readStrictNonNegative(raw, 'baseCapacitor', 0, errors, { scope: 'chassis' });
  const baseBooster = readStrictNonNegative(raw, 'baseBooster', 0, errors, { scope: 'chassis' });

  let allowedSlots = null;
  if (Array.isArray(raw.allowedSlots)) {
    const resolved = [];
    for (const s of raw.allowedSlots) {
      const def = normalizeSlot(s);
      if (def && !resolved.includes(def.slotKey)) resolved.push(def.slotKey);
    }
    allowedSlots = Object.freeze(resolved);
  }

  return Object.freeze({
    id,
    name,
    source: raw.source === 'wire' ? 'wire' : 'preset',
    networkId: typeof raw.networkId === 'string' ? raw.networkId : null,
    maxMass: isFiniteNumber(maxMass) ? maxMass : 0,
    reactorOutput,
    baseSpeed,
    baseTurnRate,
    basePitchRate,
    baseYawRate,
    baseRollRate,
    baseShieldFront,
    baseShieldBack,
    baseArmor,
    baseHull,
    baseCapacitor,
    baseBooster,
    allowedSlots: allowedSlots ?? Object.freeze(SHIP_CHASSIS_SLOTS.map((s) => s.slotKey)),
  });
}

function normalizeComponentInput(raw, slotKey, errors) {
  const ctx = { slot: slotKey };
  if (!isPlainObject(raw)) {
    pushError(errors, 'invalid_component', 'Component specification must be an object.', ctx);
    return null;
  }
  const key = raw.key;
  if (!isPlainKey(key)) {
    pushError(errors, 'invalid_component_key', 'Component key must be a safe identifier.', ctx);
    return null;
  }
  const name = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim().slice(0, 64) : key;
  const kind = typeof raw.kind === 'string' && raw.kind.trim().length > 0
    ? raw.kind.trim().toLowerCase().slice(0, 32)
    : (SLOT_BY_KEY.get(slotKey)?.kind ?? 'generic');

  const mass = readStrictNonNegative(raw, 'mass', 0, errors, ctx);
  const energyDrain = readStrictNonNegative(raw, 'energyDrain', 0, errors, ctx);
  const energyGeneration = readStrictNonNegative(raw, 'energyGeneration', 0, errors, ctx);
  const energyPerShot = readStrictNonNegative(raw, 'energyPerShot', 0, errors, ctx);
  const armor = readStrictNonNegative(raw, 'armor', 0, errors, ctx);
  const maxArmor = readStrictNonNegative(raw, 'maxArmor', armor, errors, ctx);
  const hitpoints = readStrictNonNegative(raw, 'hitpoints', 100, errors, ctx);
  const maxHitpoints = readStrictNonNegative(raw, 'maxHitpoints', Math.max(hitpoints, 100), errors, ctx);

  const shieldFrontDelta = readStrictDelta(
    raw,
    'shieldFrontDelta',
    raw.shieldFront !== undefined ? readStrictNonNegative(raw, 'shieldFront', 0, errors, ctx) : 0,
    errors,
    ctx,
  );
  const shieldBackDelta = readStrictDelta(
    raw,
    'shieldBackDelta',
    raw.shieldBack !== undefined ? readStrictNonNegative(raw, 'shieldBack', 0, errors, ctx) : 0,
    errors,
    ctx,
  );
  const armorDelta = readStrictDelta(raw, 'armorDelta', 0, errors, ctx);
  const speedDelta = readStrictDelta(raw, 'speedDelta', 0, errors, ctx);
  const turnDelta = readStrictDelta(raw, 'turnDelta', 0, errors, ctx);
  const pitchDelta = readStrictDelta(raw, 'pitchDelta', turnDelta, errors, ctx);
  const yawDelta = readStrictDelta(raw, 'yawDelta', turnDelta, errors, ctx);
  const rollDelta = readStrictDelta(raw, 'rollDelta', turnDelta, errors, ctx);
  const capacitorDelta = readStrictDelta(raw, 'capacitorDelta', 0, errors, ctx);
  const boosterDelta = readStrictDelta(raw, 'boosterDelta', 0, errors, ctx);
  const destroyed = Boolean(raw.destroyed) || (maxHitpoints > 0 && hitpoints <= 0);

  return Object.freeze({
    key,
    slotKey,
    name,
    kind,
    mass,
    energyDrain,
    energyGeneration,
    energyPerShot,
    armor,
    maxArmor,
    hitpoints,
    maxHitpoints,
    shieldFrontDelta,
    shieldBackDelta,
    armorDelta,
    speedDelta,
    turnDelta,
    pitchDelta,
    yawDelta,
    rollDelta,
    capacitorDelta,
    boosterDelta,
    destroyed,
  });
}

function collectComponentEntries(components, errors) {
  const entries = [];
  if (components === undefined || components === null) return entries;
  if (Array.isArray(components)) {
    for (let i = 0; i < components.length; i += 1) {
      const raw = components[i];
      if (!isPlainObject(raw)) {
        pushError(errors, 'invalid_component', `Component at index ${i} must be an object.`, { index: i });
        continue;
      }
      const rawSlot = raw.slot ?? raw.slotKey ?? i;
      const slotDef = normalizeSlot(rawSlot);
      if (!slotDef) {
        pushError(errors, 'unknown_slot', `Unknown chassis slot: ${String(rawSlot)}.`, { slot: String(rawSlot) });
        continue;
      }
      entries.push({ slotKey: slotDef.slotKey, raw });
    }
    return entries;
  }
  if (components instanceof Map) {
    for (const [k, raw] of components.entries()) {
      const slotDef = normalizeSlot(k);
      if (!slotDef) {
        pushError(errors, 'unknown_slot', `Unknown chassis slot: ${String(k)}.`, { slot: String(k) });
        continue;
      }
      if (raw === null || raw === undefined) continue;
      entries.push({ slotKey: slotDef.slotKey, raw });
    }
    return entries;
  }
  if (isPlainObject(components)) {
    for (const k of Object.keys(components)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      const raw = components[k];
      if (raw === null || raw === undefined) continue;
      const slotDef = normalizeSlot(k);
      if (!slotDef) {
        pushError(errors, 'unknown_slot', `Unknown chassis slot: ${k}.`, { slot: k });
        continue;
      }
      entries.push({ slotKey: slotDef.slotKey, raw });
    }
    return entries;
  }
  pushError(errors, 'invalid_components', 'Components must be an array, Map, or plain object.');
  return entries;
}

function emptyStatsBlock() {
  return Object.freeze({
    shieldFront: 0,
    shieldBack: 0,
    shieldTotal: 0,
    armor: 0,
    speed: 0,
    turnRate: 0,
    pitchRate: 0,
    yawRate: 0,
    rollRate: 0,
    capacitor: 0,
    booster: 0,
  });
}

// ---------------------------------------------------------------------------
// 1. computeLoadoutStats(chassis, components)
// ---------------------------------------------------------------------------
export function computeLoadoutStats(chassis, components = []) {
  const errors = [];
  const warnings = [];

  const normChassis = normalizeChassis(chassis, errors);
  if (!normChassis) {
    const empty = emptyStatsBlock();
    return Object.freeze({
      valid: false,
      ok: false,
      overMass: false,
      overDrain: false,
      chassisId: null,
      mass: Object.freeze({ total: 0, max: 0, headroom: 0, ratio: 0, overload: false }),
      reactor: Object.freeze({
        drain: 0,
        baseOutput: 0,
        bonusOutput: 0,
        totalOutput: 0,
        headroom: 0,
        surplus: 0,
        ratio: 0,
        overload: false,
      }),
      base: empty,
      totals: empty,
      deltas: empty,
      components: Object.freeze([]),
      balance: null,
      errors: Object.freeze(errors),
      warnings: Object.freeze(warnings),
    });
  }

  const allowedSet = new Set(normChassis.allowedSlots);
  const model = new ShipComponentModel({
    chassisKey: normChassis.id,
    maxMass: normChassis.maxMass,
    reactorOutput: normChassis.reactorOutput,
  });
  for (const slotDef of SHIP_CHASSIS_SLOTS) {
    model.defineSlot(slotDef.slotKey, {
      kind: slotDef.kind,
      allowed: allowedSet.has(slotDef.slotKey),
    });
  }

  const rawEntries = collectComponentEntries(components, errors);
  const installed = [];
  const seenSlots = new Set();

  let bonusOutput = 0;
  let dShieldFront = 0;
  let dShieldBack = 0;
  let dArmor = 0;
  let dSpeed = 0;
  let dTurn = 0;
  let dPitch = 0;
  let dYaw = 0;
  let dRoll = 0;
  let dCapacitor = 0;
  let dBooster = 0;

  for (const { slotKey, raw } of rawEntries) {
    if (!allowedSet.has(slotKey)) {
      pushError(errors, 'slot_disallowed', `Slot "${slotKey}" is not allowed on chassis "${normChassis.id}".`, { slot: slotKey });
      continue;
    }
    if (seenSlots.has(slotKey)) {
      pushError(errors, 'duplicate_slot', `Multiple components specified for slot "${slotKey}".`, { slot: slotKey });
      continue;
    }
    seenSlots.add(slotKey);

    const comp = normalizeComponentInput(raw, slotKey, errors);
    if (!comp) continue;

    const res = model.installComponent(slotKey, comp);
    if (!res.ok) {
      pushError(errors, res.code, res.error, { slot: slotKey });
      continue;
    }

    installed.push(comp);
    if (comp.destroyed) {
      warnings.push(Object.freeze({ code: 'component_destroyed', slot: slotKey, message: `Component in "${slotKey}" is destroyed.` }));
      continue;
    }
    bonusOutput += comp.energyGeneration;
    dShieldFront += comp.shieldFrontDelta;
    dShieldBack += comp.shieldBackDelta;
    dArmor += comp.armorDelta;
    dSpeed += comp.speedDelta;
    dTurn += comp.turnDelta;
    dPitch += comp.pitchDelta;
    dYaw += comp.yawDelta;
    dRoll += comp.rollDelta;
    dCapacitor += comp.capacitorDelta;
    dBooster += comp.boosterDelta;
  }

  const balance = model.getBalance();
  const totalMass = balance.totalMass;
  const maxMass = normChassis.maxMass;
  const massHeadroom = maxMass - totalMass;
  const massOverload = totalMass > maxMass;
  const massRatio = maxMass > 0 ? totalMass / maxMass : (totalMass > 0 ? 1 : 0);

  const totalDrain = balance.totalEnergyDrain;
  const totalOutput = balance.reactorGeneration;
  const reactorHeadroom = balance.surplusEnergy;
  const reactorOverload = totalDrain > totalOutput;
  const reactorRatio = totalOutput > 0 ? totalDrain / totalOutput : (totalDrain > 0 ? 1 : 0);

  if (massOverload) {
    pushError(
      errors,
      'over_mass',
      `Total mass (${totalMass}) exceeds chassis max mass (${maxMass}).`,
      { totalMass, maxMass, excess: totalMass - maxMass },
    );
  } else if (maxMass > 0 && massRatio >= 0.9) {
    warnings.push(Object.freeze({ code: 'mass_near_limit', message: `Mass at ${Math.round(massRatio * 100)}% of limit.` }));
  }

  if (reactorOverload) {
    pushError(
      errors,
      'over_drain',
      `Total energy drain (${totalDrain}) exceeds reactor output (${totalOutput}).`,
      { totalDrain, totalOutput, deficit: totalDrain - totalOutput },
    );
  } else if (totalOutput > 0 && reactorRatio >= 0.9) {
    warnings.push(Object.freeze({ code: 'reactor_near_limit', message: `Reactor drain at ${Math.round(reactorRatio * 100)}% of output.` }));
  }

  const base = Object.freeze({
    shieldFront: normChassis.baseShieldFront,
    shieldBack: normChassis.baseShieldBack,
    shieldTotal: normChassis.baseShieldFront + normChassis.baseShieldBack,
    armor: normChassis.baseArmor,
    speed: normChassis.baseSpeed,
    turnRate: normChassis.baseTurnRate,
    pitchRate: normChassis.basePitchRate,
    yawRate: normChassis.baseYawRate,
    rollRate: normChassis.baseRollRate,
    capacitor: normChassis.baseCapacitor,
    booster: normChassis.baseBooster,
  });

  const totals = Object.freeze({
    shieldFront: Math.max(0, base.shieldFront + dShieldFront),
    shieldBack: Math.max(0, base.shieldBack + dShieldBack),
    shieldTotal: Math.max(0, base.shieldFront + dShieldFront) + Math.max(0, base.shieldBack + dShieldBack),
    armor: Math.max(0, base.armor + dArmor),
    speed: Math.max(0, base.speed + dSpeed),
    turnRate: Math.max(0, base.turnRate + dTurn),
    pitchRate: Math.max(0, base.pitchRate + dPitch),
    yawRate: Math.max(0, base.yawRate + dYaw),
    rollRate: Math.max(0, base.rollRate + dRoll),
    capacitor: Math.max(0, base.capacitor + dCapacitor),
    booster: Math.max(0, base.booster + dBooster),
  });

  const deltas = Object.freeze({
    shieldFront: totals.shieldFront - base.shieldFront,
    shieldBack: totals.shieldBack - base.shieldBack,
    shieldTotal: totals.shieldTotal - base.shieldTotal,
    armor: totals.armor - base.armor,
    speed: totals.speed - base.speed,
    turnRate: totals.turnRate - base.turnRate,
    pitchRate: totals.pitchRate - base.pitchRate,
    yawRate: totals.yawRate - base.yawRate,
    rollRate: totals.rollRate - base.rollRate,
    capacitor: totals.capacitor - base.capacitor,
    booster: totals.booster - base.booster,
  });

  const valid = errors.length === 0;
  return Object.freeze({
    valid,
    ok: valid,
    overMass: massOverload,
    overDrain: reactorOverload,
    chassisId: normChassis.id,
    mass: Object.freeze({
      total: totalMass,
      max: maxMass,
      headroom: massHeadroom,
      ratio: massRatio,
      overload: massOverload,
    }),
    reactor: Object.freeze({
      drain: totalDrain,
      baseOutput: normChassis.reactorOutput,
      bonusOutput,
      totalOutput,
      headroom: reactorHeadroom,
      surplus: reactorHeadroom,
      ratio: reactorRatio,
      overload: reactorOverload,
    }),
    base,
    totals,
    deltas,
    components: Object.freeze(installed),
    balance,
    errors: Object.freeze(errors),
    warnings: Object.freeze(warnings),
  });
}

// ---------------------------------------------------------------------------
// Wire SHIP baseline/delta merging helpers
// ---------------------------------------------------------------------------
function mapEntriesToObject(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  if (Array.isArray(rawMap.entries)) {
    for (const entry of rawMap.entries) {
      const k = String(entry.key);
      if (FORBIDDEN_KEYS.has(k)) continue;
      Object.defineProperty(out, k, {
        value: clonePlain(entry.value),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  if (rawMap instanceof Map) {
    for (const [k, v] of rawMap.entries()) {
      const sk = String(k);
      if (FORBIDDEN_KEYS.has(sk)) continue;
      Object.defineProperty(out, sk, {
        value: clonePlain(v),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return clonePlain(rawMap);
}

function applyMapDelta(targetObj, deltaVal) {
  const out = isPlainObject(targetObj) ? { ...targetObj } : {};
  if (!deltaVal || typeof deltaVal !== 'object') return out;
  if (Array.isArray(deltaVal.entries)) {
    return mapEntriesToObject(deltaVal);
  }
  if (Array.isArray(deltaVal.commands)) {
    for (const cmd of deltaVal.commands) {
      const k = String(cmd.key);
      if (FORBIDDEN_KEYS.has(k)) continue;
      if (cmd.cmd === MAP_DELTA_CMDS.ERASE) {
        delete out[k];
      } else if (cmd.cmd === MAP_DELTA_CMDS.ADD || cmd.cmd === MAP_DELTA_CMDS.SET) {
        Object.defineProperty(out, k, {
          value: clonePlain(cmd.value),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
  }
  return out;
}

function finiteOr(value, fallback = 0) {
  return isFiniteNumber(value) ? value : fallback;
}

function nonNegOr(value, fallback = 0) {
  return isFiniteNumber(value) && value >= 0 ? value : fallback;
}

function makeWireShipRecord(networkId) {
  return {
    networkId,
    packages: {
      [BASELINE_PACKAGE_IDS.CLIENT_SERVER]: {},
      [BASELINE_PACKAGE_IDS.SHARED]: {},
      [BASELINE_PACKAGE_IDS.CLIENT_SERVER_NP]: {},
      [BASELINE_PACKAGE_IDS.SHARED_NP]: {},
    },
    destroyed: false,
    destroyedSeverity: null,
  };
}

function deriveChassisFromWireShip(rec) {
  const p1 = rec.packages[BASELINE_PACKAGE_IDS.CLIENT_SERVER];
  const p3 = rec.packages[BASELINE_PACKAGE_IDS.SHARED];
  const p6 = rec.packages[BASELINE_PACKAGE_IDS.SHARED_NP];

  const armorMaxMap = p3.componentArmorHitpointsMaximum ?? {};
  let armorSum = 0;
  for (const k of Object.keys(armorMaxMap)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    armorSum += nonNegOr(armorMaxMap[k], 0);
  }
  const hullMax = nonNegOr(p3.maximumChassisHitPoints, 0);
  const baseArmor = armorSum > 0 ? armorSum : hullMax;

  const pitchRate = nonNegOr(p6.shipActualPitchRateMaximum, nonNegOr(p1.enginePitchRateMaximum, 0));
  const yawRate = nonNegOr(p6.shipActualYawRateMaximum, nonNegOr(p1.engineYawRateMaximum, 0));
  const rollRate = nonNegOr(p6.shipActualRollRateMaximum, nonNegOr(p1.engineRollRateMaximum, 0));
  const turnRate = (pitchRate + yawRate) / 2;
  const speed = nonNegOr(p6.shipActualSpeedMaximum, nonNegOr(p1.engineSpeedMaximum, 0));

  const name =
    (typeof p3.objectName === 'string' && p3.objectName.trim().length > 0 ? p3.objectName.trim() : null) ??
    (typeof p3.nameStringId?.text === 'string' && p3.nameStringId.text.trim().length > 0 ? p3.nameStringId.text.trim() : null) ??
    (typeof p6.typeName === 'string' && p6.typeName.trim().length > 0 ? p6.typeName.trim() : `Ship ${rec.networkId}`);

  const chassisId = `ship_${rec.networkId}`;
  return Object.freeze({
    id: chassisId,
    name: name.slice(0, 64),
    source: 'wire',
    networkId: rec.networkId,
    maxMass: nonNegOr(p1.chassisComponentMassMaximum, 0),
    reactorOutput: nonNegOr(p1.reactorEnergyGenerationRate, 0),
    baseSpeed: speed,
    baseTurnRate: turnRate,
    basePitchRate: pitchRate,
    baseYawRate: yawRate,
    baseRollRate: rollRate,
    baseShieldFront: nonNegOr(p3.shieldHitpointsFrontMaximum, 0),
    baseShieldBack: nonNegOr(p3.shieldHitpointsBackMaximum, 0),
    baseArmor,
    baseHull: hullMax,
    baseCapacitor: nonNegOr(p1.capacitorEnergyMaximum, 0),
    baseBooster: nonNegOr(p1.boosterEnergyMaximum, 0),
    allowedSlots: Object.freeze(SHIP_CHASSIS_SLOTS.map((s) => s.slotKey)),
  });
}

function deriveComponentsFromWireShip(rec, tracker) {
  const p1 = rec.packages[BASELINE_PACKAGE_IDS.CLIENT_SERVER];
  const p3 = rec.packages[BASELINE_PACKAGE_IDS.SHARED];
  const massMap = p1.componentMass ?? {};
  const drainMap = p1.componentEnergyMaintenanceRequirement ?? {};
  const nameMap = p1.componentNames ?? {};
  const energyPerShotMap = p1.weaponEnergyPerShot ?? {};
  const armorCurMap = p3.componentArmorHitpointsCurrent ?? {};
  const armorMaxMap = p3.componentArmorHitpointsMaximum ?? {};
  const hpCurMap = p3.componentHitpointsCurrent ?? {};
  const hpMaxMap = p3.componentHitpointsMaximum ?? {};
  const effGenMap = p1.componentEfficiencyGeneral ?? {};
  const effEnergyMap = p1.componentEfficiencyEnergy ?? {};
  const flagsMap = p3.componentFlags ?? {};

  const slotIndices = new Set();
  for (const m of [massMap, drainMap, nameMap, energyPerShotMap, armorCurMap, armorMaxMap, hpCurMap, hpMaxMap, effGenMap, effEnergyMap, flagsMap]) {
    if (!isPlainObject(m)) continue;
    for (const k of Object.keys(m)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      slotIndices.add(k);
    }
  }

  const out = new Map();
  for (const rawKey of slotIndices) {
    const slotDef = normalizeSlot(rawKey);
    if (!slotDef) continue;
    const rawName = typeof nameMap[rawKey] === 'string' && nameMap[rawKey].trim().length > 0
      ? nameMap[rawKey].trim().slice(0, 64)
      : `${slotDef.label} (${slotDef.slotKey})`;
    const destroyedByWire = tracker.isComponentDestroyed(rec.networkId, slotDef.index);
    const maxHp = nonNegOr(hpMaxMap[rawKey], 100);
    const curHp = destroyedByWire ? 0 : nonNegOr(hpCurMap[rawKey], maxHp);
    const maxArm = nonNegOr(armorMaxMap[rawKey], 0);
    const curArm = nonNegOr(armorCurMap[rawKey], maxArm);
    out.set(slotDef.slotKey, Object.freeze({
      key: `wire_${slotDef.slotKey}`,
      slotKey: slotDef.slotKey,
      name: rawName,
      kind: slotDef.kind,
      mass: nonNegOr(massMap[rawKey], 0),
      energyDrain: nonNegOr(drainMap[rawKey], 0),
      energyGeneration: 0,
      energyPerShot: nonNegOr(energyPerShotMap[rawKey], 0),
      armor: curArm,
      maxArmor: maxArm,
      hitpoints: curHp,
      maxHitpoints: maxHp,
      shieldFrontDelta: 0,
      shieldBackDelta: 0,
      armorDelta: 0,
      speedDelta: 0,
      turnDelta: 0,
      pitchDelta: 0,
      yawDelta: 0,
      rollDelta: 0,
      capacitorDelta: 0,
      boosterDelta: 0,
      destroyed: destroyedByWire || (maxHp > 0 && curHp <= 0),
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. createShipyardRuntime(opts?)
// ---------------------------------------------------------------------------
export function createShipyardRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxGroups = Number.isInteger(options.maxGroups) && options.maxGroups >= 1 && options.maxGroups <= 8
    ? options.maxGroups
    : DEFAULT_MAX_GROUPS;
  const maxWireShips = Number.isInteger(options.maxWireShips) && options.maxWireShips >= 1 && options.maxWireShips <= 512
    ? options.maxWireShips
    : DEFAULT_MAX_WIRE_SHIPS;
  const maxSubscribers = Number.isInteger(options.maxSubscribers) && options.maxSubscribers >= 1 && options.maxSubscribers <= 256
    ? options.maxSubscribers
    : DEFAULT_MAX_SUBSCRIBERS;

  const subscribers = new Set();
  const tracker = new SpaceFlightTracker();
  const chassisMap = new Map();
  const loadouts = new Map();
  const wireShips = new Map();
  const catalog = Array.isArray(options.catalog) && options.catalog.length > 0
    ? deepFreeze(options.catalog.map((c) => clonePlain(c)))
    : DEFAULT_COMPONENT_CATALOG;

  let activeChassisId = null;
  let componentModel = null;
  let weaponGroups = new WeaponGroupModel({ maxGroups });
  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    shipBaselines: 0,
    shipDeltas: 0,
    rejectedLoadouts: 0,
    errors: 0,
  };

  function seedPresets() {
    chassisMap.clear();
    loadouts.clear();
    const initialList = Array.isArray(options.chassisList) && options.chassisList.length > 0
      ? options.chassisList
      : DEFAULT_CHASSIS_PRESETS;
    for (const raw of initialList) {
      const errs = [];
      const norm = normalizeChassis(raw, errs);
      if (norm && errs.length === 0) {
        chassisMap.set(norm.id, norm);
        loadouts.set(norm.id, new Map());
      }
    }
    if (chassisMap.size === 0) {
      for (const preset of DEFAULT_CHASSIS_PRESETS) {
        chassisMap.set(preset.id, preset);
        loadouts.set(preset.id, new Map());
      }
    }
    const preferred = isPlainKey(options.chassisId) && chassisMap.has(options.chassisId)
      ? options.chassisId
      : chassisMap.keys().next().value;
    activeChassisId = preferred;
  }

  function rebuildModels() {
    const chassis = chassisMap.get(activeChassisId);
    const activeMap = loadouts.get(activeChassisId) ?? new Map();
    const allowedSet = new Set(chassis.allowedSlots);

    componentModel = new ShipComponentModel({
      chassisKey: chassis.id,
      maxMass: chassis.maxMass,
      reactorOutput: chassis.reactorOutput,
    });
    for (const slotDef of SHIP_CHASSIS_SLOTS) {
      componentModel.defineSlot(slotDef.slotKey, {
        kind: slotDef.kind,
        allowed: allowedSet.has(slotDef.slotKey),
      });
    }

    const prevWeapons = [];
    for (let g = 0; g < maxGroups; g += 1) {
      prevWeapons.push([...weaponGroups.getGroup(g)]);
    }
    weaponGroups = new WeaponGroupModel({ maxGroups });

    for (const [slotKey, comp] of activeMap.entries()) {
      componentModel.installComponent(slotKey, comp);
      const slotDef = SLOT_BY_KEY.get(slotKey);
      if (slotDef?.isWeapon || comp.kind === 'weapon') {
        weaponGroups.registerWeapon(slotKey, {
          name: comp.name,
          energyPerShot: comp.energyPerShot,
          destroyed: comp.destroyed,
        });
      }
    }
    for (let g = 0; g < maxGroups; g += 1) {
      for (const slotKey of prevWeapons[g]) {
        const comp = activeMap.get(slotKey);
        const slotDef = SLOT_BY_KEY.get(slotKey);
        if (comp && (slotDef?.isWeapon || comp.kind === 'weapon')) {
          weaponGroups.assign(g, slotKey);
        }
      }
    }
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
  }

  function validateLoadout() {
    const chassis = chassisMap.get(activeChassisId);
    const activeMap = loadouts.get(activeChassisId) ?? new Map();
    return computeLoadoutStats(chassis, activeMap);
  }

  function getSnapshot() {
    const chassis = chassisMap.get(activeChassisId);
    const activeMap = loadouts.get(activeChassisId) ?? new Map();
    const validation = computeLoadoutStats(chassis, activeMap);
    const allowedSet = new Set(chassis.allowedSlots);

    const slots = SHIP_CHASSIS_SLOTS.map((slotDef) => Object.freeze({
      index: slotDef.index,
      slotKey: slotDef.slotKey,
      label: slotDef.label,
      kind: slotDef.kind,
      isWeapon: slotDef.isWeapon,
      allowed: allowedSet.has(slotDef.slotKey),
      component: activeMap.get(slotDef.slotKey) ?? null,
    }));

    const groups = [];
    for (let g = 0; g < maxGroups; g += 1) {
      groups.push(Object.freeze({
        groupId: g,
        weapons: weaponGroups.getGroup(g),
      }));
    }

    const wireRec = chassis.networkId ? wireShips.get(chassis.networkId) : null;
    const shipDestroyed = Boolean(
      wireRec?.destroyed ||
      (chassis.networkId && tracker.isShipDestroyed(chassis.networkId)),
    );

    return Object.freeze({
      activeChassisId,
      chassis,
      chassisList: Object.freeze([...chassisMap.values()]),
      slots: Object.freeze(slots),
      catalog,
      loadout: validation,
      validation,
      weapons: Object.freeze({
        maxGroups,
        groups: Object.freeze(groups),
      }),
      shipDestroyed,
      trackerStats: Object.freeze(tracker.getStats()),
      stats: Object.freeze({ ...stats }),
    });
  }

  function selectChassis(id) {
    if (!isPlainKey(id) || !chassisMap.has(id)) {
      return Object.freeze({
        ok: false,
        code: 'unknown_chassis',
        error: `Unknown chassis "${String(id)}".`,
      });
    }
    activeChassisId = id;
    rebuildModels();
    notify();
    return Object.freeze({
      ok: true,
      chassisId: id,
      snapshot: getSnapshot(),
    });
  }

  function installComponent(slot, comp) {
    const slotDef = normalizeSlot(slot);
    if (!slotDef) {
      stats.rejectedLoadouts += 1;
      return Object.freeze({
        ok: false,
        code: 'unknown_slot',
        error: `Unknown chassis slot "${String(slot)}".`,
      });
    }

    const chassis = chassisMap.get(activeChassisId);
    if (!chassis.allowedSlots.includes(slotDef.slotKey)) {
      stats.rejectedLoadouts += 1;
      return Object.freeze({
        ok: false,
        code: 'slot_disallowed',
        error: `Slot "${slotDef.slotKey}" is not allowed on chassis "${chassis.id}".`,
      });
    }

    const compErrors = [];
    const normComp = normalizeComponentInput(comp, slotDef.slotKey, compErrors);
    if (!normComp || compErrors.length > 0) {
      stats.rejectedLoadouts += 1;
      const first = compErrors[0];
      return Object.freeze({
        ok: false,
        rejected: true,
        code: first?.code ?? 'invalid_component',
        error: first?.message ?? 'Invalid component specification.',
        errors: Object.freeze(compErrors),
      });
    }

    const currentMap = loadouts.get(activeChassisId) ?? new Map();
    const candidate = new Map(currentMap);
    candidate.set(slotDef.slotKey, normComp);

    const check = computeLoadoutStats(chassis, candidate);
    if (!check.valid) {
      stats.rejectedLoadouts += 1;
      const first = check.errors[0];
      return Object.freeze({
        ok: false,
        rejected: true,
        code: first?.code ?? 'invalid_loadout',
        error: first?.message ?? 'Loadout violates chassis constraints.',
        errors: check.errors,
        validation: check,
      });
    }

    currentMap.set(slotDef.slotKey, normComp);
    loadouts.set(activeChassisId, currentMap);

    const modelRes = componentModel.installComponent(slotDef.slotKey, normComp);
    if (slotDef.isWeapon || normComp.kind === 'weapon') {
      weaponGroups.registerWeapon(slotDef.slotKey, {
        name: normComp.name,
        energyPerShot: normComp.energyPerShot,
        destroyed: normComp.destroyed,
      });
    } else {
      for (let g = 0; g < maxGroups; g += 1) {
        weaponGroups.remove(g, slotDef.slotKey);
      }
    }

    notify();
    return Object.freeze({
      ok: true,
      slot: slotDef.slotKey,
      component: normComp,
      command: modelRes.command ?? null,
      stats: check,
      snapshot: getSnapshot(),
    });
  }

  function removeComponent(slot) {
    const slotDef = normalizeSlot(slot);
    if (!slotDef) {
      return Object.freeze({
        ok: false,
        code: 'unknown_slot',
        error: `Unknown chassis slot "${String(slot)}".`,
      });
    }
    const currentMap = loadouts.get(activeChassisId);
    if (!currentMap || !currentMap.has(slotDef.slotKey)) {
      return Object.freeze({
        ok: false,
        code: 'slot_empty',
        error: `Slot "${slotDef.slotKey}" is already empty.`,
      });
    }
    const removed = currentMap.get(slotDef.slotKey);
    currentMap.delete(slotDef.slotKey);
    const modelRes = componentModel.uninstallComponent(slotDef.slotKey);
    for (let g = 0; g < maxGroups; g += 1) {
      weaponGroups.remove(g, slotDef.slotKey);
    }
    notify();
    return Object.freeze({
      ok: true,
      slot: slotDef.slotKey,
      removedKey: removed.key,
      command: modelRes.command ?? null,
      stats: validateLoadout(),
      snapshot: getSnapshot(),
    });
  }

  function assignWeaponGroup(groupId, slot) {
    const slotDef = normalizeSlot(slot);
    if (!slotDef) {
      return Object.freeze({
        ok: false,
        code: 'unknown_slot',
        error: `Unknown chassis slot "${String(slot)}".`,
      });
    }
    const currentMap = loadouts.get(activeChassisId);
    const comp = currentMap?.get(slotDef.slotKey);
    if (!comp) {
      return Object.freeze({
        ok: false,
        code: 'slot_empty',
        error: `No weapon installed in "${slotDef.slotKey}".`,
      });
    }
    if (!slotDef.isWeapon && comp.kind !== 'weapon') {
      return Object.freeze({
        ok: false,
        code: 'not_weapon_slot',
        error: `Slot "${slotDef.slotKey}" is not a weapon slot.`,
      });
    }
    weaponGroups.registerWeapon(slotDef.slotKey, {
      name: comp.name,
      energyPerShot: comp.energyPerShot,
      destroyed: comp.destroyed,
    });
    const res = weaponGroups.assign(groupId, slotDef.slotKey);
    if (!res.ok) return res;
    notify();
    return Object.freeze({
      ok: true,
      groupId,
      slot: slotDef.slotKey,
      weapons: res.weapons,
    });
  }

  function applyShipObjectMessage(msg) {
    const isBaseline = msg.type === 'BaselinesMessage';
    const isDelta = msg.type === 'DeltasMessage';
    if ((!isBaseline && !isDelta) || msg.objectType !== 'SHIP' || !msg.decoded) {
      return Object.freeze({ ok: false, applied: false, code: 'unsupported_message' });
    }
    const pkgId = msg.packageId;
    const schema = SHIP_OBJECT_SCHEMAS.SHIP[pkgId];
    if (!schema) {
      return Object.freeze({ ok: false, applied: false, code: 'unsupported_package' });
    }
    const networkId = String(msg.target ?? '');
    if (!networkId) {
      return Object.freeze({ ok: false, applied: false, code: 'invalid_target' });
    }

    // Pre-validate all incoming fields/deltas before creating records, evicting, or mutating pkg state.
    const pendingFields = [];
    if (isBaseline && isPlainObject(msg.fields)) {
      for (const spec of schema) {
        if (!Object.hasOwn(msg.fields, spec.name)) continue;
        const val = msg.fields[spec.name];
        if (typeof val === 'number' && !Number.isFinite(val)) {
          stats.errors += 1;
          return Object.freeze({ ok: false, applied: false, code: 'invalid_number', error: `Non-finite field ${spec.name}.` });
        }
        pendingFields.push({ spec, value: val, mode: 'baseline' });
      }
    } else if (isDelta && Array.isArray(msg.updates)) {
      for (const upd of msg.updates) {
        if (!upd || typeof upd !== 'object') continue;
        const spec = schema[upd.index] ?? schema.find((s) => s.name === upd.name);
        if (!spec) continue;
        if (typeof upd.value === 'number' && !Number.isFinite(upd.value)) {
          stats.errors += 1;
          return Object.freeze({ ok: false, applied: false, code: 'invalid_number', error: `Non-finite delta ${spec.name}.` });
        }
        pendingFields.push({ spec, value: upd.value, mode: 'delta' });
      }
    }

    let rec = wireShips.get(networkId);
    if (!rec) {
      if (wireShips.size >= maxWireShips) {
        for (const oldId of wireShips.keys()) {
          const oldChassisId = `ship_${oldId}`;
          if (oldChassisId === activeChassisId) continue;
          wireShips.delete(oldId);
          chassisMap.delete(oldChassisId);
          loadouts.delete(oldChassisId);
          if (wireShips.size < maxWireShips) break;
        }
      }
      rec = makeWireShipRecord(networkId);
      wireShips.set(networkId, rec);
    }
    const pkg = rec.packages[pkgId];

    if (isBaseline && isPlainObject(msg.fields)) {
      for (const entry of pendingFields) {
        const { spec, value } = entry;
        if (spec.kind === 'map' || spec.kind === 'packedMap') {
          pkg[spec.name] = mapEntriesToObject(value);
        } else {
          pkg[spec.name] = clonePlain(value);
        }
      }
      stats.shipBaselines += 1;
    } else if (isDelta && Array.isArray(msg.updates)) {
      for (const entry of pendingFields) {
        const { spec, value } = entry;
        if (spec.kind === 'map' || spec.kind === 'packedMap') {
          pkg[spec.name] = applyMapDelta(pkg[spec.name], value);
        } else {
          pkg[spec.name] = clonePlain(value);
        }
      }
      stats.shipDeltas += 1;
    }

    const derivedChassis = deriveChassisFromWireShip(rec);
    const derivedComponents = deriveComponentsFromWireShip(rec, tracker);
    chassisMap.set(derivedChassis.id, derivedChassis);
    loadouts.set(derivedChassis.id, derivedComponents);

    const currentChassis = chassisMap.get(activeChassisId);
    if (!currentChassis || currentChassis.source !== 'wire' || currentChassis.id === derivedChassis.id) {
      activeChassisId = derivedChassis.id;
    }
    rebuildModels();
    notify();

    return Object.freeze({
      ok: true,
      applied: true,
      type: msg.type,
      chassisId: derivedChassis.id,
      packageId: pkgId,
    });
  }

  function applySpaceMessage(msg) {
    const applied = tracker.apply(msg);
    if (!applied) return Object.freeze({ ok: false, applied: false, code: 'ignored_space_message' });

    if (msg.type === 'DestroyShipComponentMessage') {
      const shipId = String(msg.shipId);
      const chassisId = `ship_${shipId}`;
      const slotDef = normalizeSlot(msg.chassisSlot);
      if (slotDef && loadouts.has(chassisId)) {
        const m = loadouts.get(chassisId);
        const existing = m.get(slotDef.slotKey);
        if (existing) {
          m.set(slotDef.slotKey, Object.freeze({ ...existing, hitpoints: 0, destroyed: true }));
        }
        if (activeChassisId === chassisId) {
          componentModel.updateCondition(slotDef.slotKey, { hitpoints: 0 });
          weaponGroups.setWeaponDestroyed(slotDef.slotKey, true);
        }
      }
    } else if (msg.type === 'DestroyShipMessage') {
      const shipId = String(msg.shipId);
      const rec = wireShips.get(shipId);
      if (rec) {
        rec.destroyed = true;
        rec.destroyedSeverity = finiteOr(msg.severity, 1);
      }
    }

    notify();
    return Object.freeze({ ok: true, applied: true, type: msg.type });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg) || typeof msg.type !== 'string') {
      stats.errors += 1;
      return Object.freeze({ ok: false, applied: false, code: 'invalid_message', error: 'Message must be an object with a type.' });
    }
    let result;
    if ((msg.type === 'BaselinesMessage' || msg.type === 'DeltasMessage') && msg.objectType === 'SHIP') {
      result = applyShipObjectMessage(msg);
    } else if (SPACE_TRACKER_TYPES.has(msg.type)) {
      result = applySpaceMessage(msg);
    } else {
      result = Object.freeze({ ok: false, applied: false, code: 'unsupported_message', type: msg.type });
    }
    if (result?.applied === true) {
      stats.messagesApplied += 1;
    }
    return result;
  }

  function applyPacket(bytes) {
    const buf = asUint8(bytes);
    if (!buf || buf.byteLength < 6) {
      stats.errors += 1;
      return Object.freeze({ ok: false, applied: false, code: 'protocol', error: 'Invalid packet bytes.' });
    }

    try {
      const objMsg = parseParityObjectMessage(buf) ?? parseShipObjectMessage(buf);
      if (objMsg) {
        if (objMsg.wireTag === SHIP_OBJECT_TAGS.SHIP || objMsg.objectType === 'SHIP') {
          const result = applyShipObjectMessage(objMsg);
          if (result?.applied === true) {
            stats.packetsApplied += 1;
          }
          return result;
        }
        return Object.freeze({ ok: false, applied: false, code: 'ignored_object', objectType: objMsg.objectType });
      }
    } catch (err) {
      stats.errors += 1;
      return Object.freeze({ ok: false, applied: false, code: err?.code ?? 'protocol', error: err?.message ?? 'Object packet decode failed.' });
    }

    try {
      const wireMsg = parseParityMessage(buf) ?? parseSpaceMessage(buf);
      if (wireMsg) {
        if (SPACE_TRACKER_TYPES.has(wireMsg.type)) {
          const result = applySpaceMessage(wireMsg);
          if (result?.applied === true) {
            stats.packetsApplied += 1;
          }
          return result;
        }
        return Object.freeze({ ok: false, applied: false, code: 'ignored_message', type: wireMsg.type });
      }
    } catch (err) {
      stats.errors += 1;
      return Object.freeze({ ok: false, applied: false, code: err?.code ?? 'protocol', error: err?.message ?? 'Wire packet decode failed.' });
    }

    return Object.freeze({ ok: false, applied: false, code: 'unknown_packet' });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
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
    tracker.reset();
    wireShips.clear();
    weaponGroups = new WeaponGroupModel({ maxGroups });
    seedPresets();
    rebuildModels();
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      shipBaselines: 0,
      shipDeltas: 0,
      rejectedLoadouts: 0,
      errors: 0,
    };
    notify();
  }

  // Initialize state cleanly.
  seedPresets();
  rebuildModels();
  if (Array.isArray(options.initialComponents)) {
    for (const entry of options.initialComponents) {
      if (isPlainObject(entry) && entry.slot !== undefined) {
        installComponent(entry.slot, entry.component ?? entry);
      }
    }
  }

  return {
    applyPacket,
    applyMessage,
    selectChassis,
    installComponent,
    removeComponent,
    assignWeaponGroup,
    validateLoadout,
    getSnapshot,
    subscribe,
    reset,
  };
}

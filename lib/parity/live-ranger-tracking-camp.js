// Live R137 Ranger Area Tracking Radar & Field Camp Module Planner runtime.
// Models classic SWG Source Ranger mechanics: deterministic area-tracking radar
// with distance/bearing/compass heading, skill-scaled tracking radius, scent and
// concealment masking, contact category filters (creature/npc/player/harvestable),
// six field camp tiers (Basic, Field, Improved, High-Tech, Fortified, Elite) with
// module slots (healing, wound, crafting, shuttle, mission, defense), visitor
// tracking, and camp lifetime/decay driven monotonically by tick(nowMs).
//
// Pure browser ES module: zero node:* imports, zero nondeterministic RNG,
// zero wall-clock fallbacks, zero DOM globals. Deterministic when driven via
// opts.clock / initialNowMs / nowMs.
//
// Reuses:
//   - ./combat-state-rules.js (CREATURE_STATES, POSTURES, PVP_FACTIONS, PVP_FLAGS,
//                              classifyConLevel, computeHamPoolState, decodePvpFlags,
//                              decodeStateBitmask, getPostureName, isAlignedFaction)
//   - ./ui-mediators.js       (GroundRadarModel, SWG_RADAR_LIMITS, SAFE_KEY_RE)
//   - ./index.js              (PARITY_WIRE_MESSAGE_NAMES, getParityCoverageSummary)

import {
  CREATURE_STATES,
  POSTURES,
  PVP_FACTIONS,
  PVP_FLAGS,
  classifyConLevel,
  computeHamPoolState,
  decodePvpFlags,
  decodeStateBitmask,
  getPostureName,
  isAlignedFaction,
} from './combat-state-rules.js';
import {
  GroundRadarModel,
  SAFE_KEY_RE,
  SWG_RADAR_LIMITS,
} from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  getParityCoverageSummary,
} from './index.js';

export const CONTACT_CATEGORIES = Object.freeze([
  'creature',
  'npc',
  'player',
  'harvestable',
]);

export const COMPASS_HEADINGS = Object.freeze([
  'N',
  'NE',
  'E',
  'SE',
  'S',
  'SW',
  'W',
  'NW',
]);

export const CAMP_MODULE_SLOTS = Object.freeze([
  'healing',
  'wound',
  'crafting',
  'shuttle',
  'mission',
  'defense',
]);

export const MODULE_SPECS = Object.freeze({
  healing: Object.freeze({
    id: 'healing',
    label: 'Healing',
    slotCost: 1,
    description: 'Boosts natural HAM regeneration rate inside the camp perimeter.',
  }),
  wound: Object.freeze({
    id: 'wound',
    label: 'Wound',
    slotCost: 1,
    description: 'Enables wound and battle-fatigue tending at the field camp.',
  }),
  crafting: Object.freeze({
    id: 'crafting',
    label: 'Crafting',
    slotCost: 1,
    description: 'Provides a portable crafting station for field schematics.',
  }),
  shuttle: Object.freeze({
    id: 'shuttle',
    label: 'Shuttle',
    slotCost: 1,
    description: 'Deploys a beacon for shuttle extraction and waypoint routing.',
  }),
  mission: Object.freeze({
    id: 'mission',
    label: 'Mission',
    slotCost: 1,
    description: 'Activates a tactical uplink terminal for regional mission contracts.',
  }),
  defense: Object.freeze({
    id: 'defense',
    label: 'Defense',
    slotCost: 1,
    description: 'Raises perimeter wards and sentry deterrence around the camp.',
  }),
});

export const CAMP_TIER_ORDER = Object.freeze([
  'basic',
  'field',
  'improved',
  'high_tech',
  'fortified',
  'elite',
]);

export const CAMP_TIERS = Object.freeze({
  basic: Object.freeze({
    id: 'basic',
    label: 'Basic',
    tier: 1,
    minSkill: 0,
    maxSlots: 1,
    lifetimeMs: 300_000,
    radius: 12,
    allowedModules: Object.freeze(['healing']),
    healBonus: 10,
    woundBonus: 0,
    defenseRating: 0,
    xpMultiplier: 1.0,
  }),
  field: Object.freeze({
    id: 'field',
    label: 'Field',
    tier: 2,
    minSkill: 20,
    maxSlots: 2,
    lifetimeMs: 600_000,
    radius: 16,
    allowedModules: Object.freeze(['healing', 'wound']),
    healBonus: 20,
    woundBonus: 15,
    defenseRating: 10,
    xpMultiplier: 1.1,
  }),
  improved: Object.freeze({
    id: 'improved',
    label: 'Improved',
    tier: 3,
    minSkill: 40,
    maxSlots: 3,
    lifetimeMs: 900_000,
    radius: 20,
    allowedModules: Object.freeze(['healing', 'wound', 'crafting']),
    healBonus: 35,
    woundBonus: 25,
    defenseRating: 25,
    xpMultiplier: 1.25,
  }),
  high_tech: Object.freeze({
    id: 'high_tech',
    label: 'High-Tech',
    tier: 4,
    minSkill: 60,
    maxSlots: 4,
    lifetimeMs: 1_200_000,
    radius: 24,
    allowedModules: Object.freeze(['healing', 'wound', 'crafting', 'shuttle']),
    healBonus: 50,
    woundBonus: 40,
    defenseRating: 40,
    xpMultiplier: 1.4,
  }),
  fortified: Object.freeze({
    id: 'fortified',
    label: 'Fortified',
    tier: 5,
    minSkill: 80,
    maxSlots: 5,
    lifetimeMs: 1_500_000,
    radius: 28,
    allowedModules: Object.freeze(['healing', 'wound', 'crafting', 'shuttle', 'defense']),
    healBonus: 65,
    woundBonus: 55,
    defenseRating: 70,
    xpMultiplier: 1.6,
  }),
  elite: Object.freeze({
    id: 'elite',
    label: 'Elite',
    tier: 6,
    minSkill: 100,
    maxSlots: 6,
    lifetimeMs: 1_800_000,
    radius: 32,
    allowedModules: Object.freeze(['healing', 'wound', 'crafting', 'shuttle', 'mission', 'defense']),
    healBonus: 85,
    woundBonus: 75,
    defenseRating: 100,
    xpMultiplier: 1.85,
  }),
});

export const CAMP_STATES = Object.freeze({
  NONE: 'none',
  ACTIVE: 'active',
  DECAYING: 'decaying',
  EXPIRED: 'expired',
  TORN_DOWN: 'torn_down',
});

export const RANGER_DEFAULTS = Object.freeze({
  minSkill: 0,
  maxSkill: 100,
  defaultSkill: 0,
  baseTrackRadius: 64,
  maxTrackRadius: 512,
  maskScentConcealment: 45,
  coverConcealment: 35,
  sneakingConcealment: 25,
  defaultPlayerLevel: 50,
  decayWarningFraction: 0.25,
  maxContacts: 128,
  maxCampVisitors: 32,
  maxScanLogEntries: 128,
  maxListeners: 64,
  maxTextLen: 64,
  initialNowMs: 0,
});

const CONTACT_CATEGORY_SET = new Set(CONTACT_CATEGORIES);
const CAMP_MODULE_SET = new Set(CAMP_MODULE_SLOTS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const FLOAT_EPSILON = 1e-9;
const RAD_TO_DEG = 180 / Math.PI;
const HAS_PARITY_WIRE = PARITY_WIRE_MESSAGE_NAMES.includes('PlayMusicMessage');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(key) {
  return (
    typeof key !== 'string' ||
    FORBIDDEN_KEYS.has(key) ||
    FORBIDDEN_KEYS.has(key.toLowerCase())
  );
}

function isSafeId(id) {
  return typeof id === 'string' && SAFE_KEY_RE.test(id) && !isForbiddenKey(id);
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

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function sanitizeText(value, maxLen = RANGER_DEFAULTS.maxTextLen) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') {
    return '';
  }
  const raw = String(value);
  if (!raw) return '';
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function normalizeStateMask(raw) {
  if (typeof raw === 'bigint' && raw >= 0n) return raw;
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) {
    return BigInt(raw);
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    try {
      return BigInt(raw);
    } catch {
      return 0n;
    }
  }
  return 0n;
}

export function bearingRadiansToDegrees(radians) {
  if (!isFiniteNumber(radians)) return 0;
  let deg = (radians * RAD_TO_DEG) % 360;
  if (deg < 0) deg += 360;
  return deg === 360 ? 0 : deg;
}

export function bearingDegreesToCompass(degrees) {
  if (!isFiniteNumber(degrees)) return 'N';
  let deg = degrees % 360;
  if (deg < 0) deg += 360;
  const idx = Math.floor(((deg + 22.5) % 360) / 45);
  return COMPASS_HEADINGS[idx] ?? 'N';
}

export function computeTrackingRadius(skill, opts = {}) {
  const safeOpts = isPlainObject(opts) ? opts : {};
  const baseRadius = isFiniteNumber(safeOpts.baseTrackRadius) && safeOpts.baseTrackRadius > 0
    ? safeOpts.baseTrackRadius
    : RANGER_DEFAULTS.baseTrackRadius;
  const maxRadius = isFiniteNumber(safeOpts.maxTrackRadius) && safeOpts.maxTrackRadius >= baseRadius
    ? safeOpts.maxTrackRadius
    : RANGER_DEFAULTS.maxTrackRadius;
  const safeSkill = clamp(isFiniteNumber(skill) ? skill : 0, RANGER_DEFAULTS.minSkill, RANGER_DEFAULTS.maxSkill);
  const ratio = safeSkill / RANGER_DEFAULTS.maxSkill;
  const raw = baseRadius + (maxRadius - baseRadius) * ratio;
  return clamp(Math.round(raw * 100) / 100, SWG_RADAR_LIMITS.minRange, SWG_RADAR_LIMITS.maxRange);
}

function getTierSpec(tierId) {
  if (typeof tierId !== 'string' || isForbiddenKey(tierId)) return null;
  if (!Object.hasOwn(CAMP_TIERS, tierId)) return null;
  return CAMP_TIERS[tierId];
}

function resolveCategoryFilter(raw) {
  if (raw === undefined || raw === null) {
    return { ok: true, set: new Set(CONTACT_CATEGORIES) };
  }
  if (!Array.isArray(raw)) {
    return fail('invalid_categories', 'categories filter must be an array');
  }
  const set = new Set();
  for (let i = 0; i < raw.length; i += 1) {
    if (!Object.hasOwn(raw, i)) continue;
    const cat = raw[i];
    if (typeof cat !== 'string' || isForbiddenKey(cat) || !CONTACT_CATEGORY_SET.has(cat)) {
      return fail('invalid_category', `Unknown contact category: ${String(cat)}`);
    }
    set.add(cat);
  }
  return { ok: true, set };
}

function computeEffectiveConcealment(contact) {
  const stateBits = contact.decodedStates.bits;
  const hasMaskScentState = stateBits.includes(CREATURE_STATES.MaskScent) || contact.maskScent === true;
  const hasCoverState = stateBits.includes(CREATURE_STATES.Cover);
  const isSneaking = contact.posture === POSTURES.Sneaking;

  const extra =
    (hasMaskScentState ? RANGER_DEFAULTS.maskScentConcealment : 0) +
    (hasCoverState ? RANGER_DEFAULTS.coverConcealment : 0) +
    (isSneaking ? RANGER_DEFAULTS.sneakingConcealment : 0);

  return {
    baseConcealment: contact.concealment,
    maskScentActive: hasMaskScentState,
    coverActive: hasCoverState,
    sneakingActive: isSneaking,
    effectiveConcealment: Math.min(100, contact.concealment + extra),
  };
}

function makeEmptyCampState() {
  return {
    state: CAMP_STATES.NONE,
    tier: null,
    label: null,
    x: 0,
    y: 0,
    z: 0,
    radius: 0,
    modules: [],
    healBonus: 0,
    woundBonus: 0,
    defenseRating: 0,
    xpMultiplier: 1.0,
    deployedAtMs: null,
    expiresAtMs: null,
    lastTickMs: null,
    tornDownAtMs: null,
    lifetimeMs: 0,
    remainingMs: 0,
    integrity: 0,
    visitors: new Map(),
  };
}

export function createRangerTrackingCampRuntime(opts = {}) {
  const safeOpts = isPlainObject(opts) ? opts : {};
  const maxContacts = clampInt(safeOpts.maxContacts, RANGER_DEFAULTS.maxContacts, 1, 1024);
  const maxCampVisitors = clampInt(safeOpts.maxCampVisitors, RANGER_DEFAULTS.maxCampVisitors, 1, 256);
  const maxScanLogEntries = clampInt(safeOpts.maxScanLogEntries, RANGER_DEFAULTS.maxScanLogEntries, 1, 1024);
  const maxListeners = clampInt(safeOpts.maxListeners, RANGER_DEFAULTS.maxListeners, 1, 256);
  const maxTextLen = clampInt(safeOpts.maxTextLen, RANGER_DEFAULTS.maxTextLen, 8, 256);
  const baseTrackRadius = isFiniteNumber(safeOpts.baseTrackRadius) && safeOpts.baseTrackRadius > 0
    ? safeOpts.baseTrackRadius
    : RANGER_DEFAULTS.baseTrackRadius;
  const maxTrackRadius = isFiniteNumber(safeOpts.maxTrackRadius) && safeOpts.maxTrackRadius >= baseTrackRadius
    ? safeOpts.maxTrackRadius
    : RANGER_DEFAULTS.maxTrackRadius;
  const decayWarningFraction = isFiniteNumber(safeOpts.decayWarningFraction) &&
    safeOpts.decayWarningFraction > 0 &&
    safeOpts.decayWarningFraction < 1
    ? safeOpts.decayWarningFraction
    : RANGER_DEFAULTS.decayWarningFraction;

  const clockFn = typeof safeOpts.clock === 'function' ? safeOpts.clock : null;
  const initialNowMs = isFiniteNumber(safeOpts.initialNowMs)
    ? safeOpts.initialNowMs
    : RANGER_DEFAULTS.initialNowMs;
  const initialSkill = clamp(
    isFiniteNumber(safeOpts.initialSkill) ? safeOpts.initialSkill : RANGER_DEFAULTS.defaultSkill,
    RANGER_DEFAULTS.minSkill,
    RANGER_DEFAULTS.maxSkill,
  );
  const initialLevel = clampInt(
    safeOpts.playerLevel,
    RANGER_DEFAULTS.defaultPlayerLevel,
    1,
    200,
  );

  const paritySummary = getParityCoverageSummary();

  const radarModel = new GroundRadarModel({
    range: computeTrackingRadius(initialSkill, { baseTrackRadius, maxTrackRadius }),
    minRange: SWG_RADAR_LIMITS.minRange,
    maxRange: SWG_RADAR_LIMITS.maxRange,
    orientation: 'north-up',
    verticalClip: 0,
    showNpcs: true,
    showCorpses: true,
    showObjects: true,
  });

  let currentNowMs = initialNowMs;
  let seq = 0;
  let rangerSkill = initialSkill;
  let playerLevel = initialLevel;
  let maskScentActive = false;
  let playerPos = { x: 0, y: 0, z: 0, yaw: 0 };
  let lastScan = null;
  let camp = makeEmptyCampState();

  const contacts = new Map();
  const scanLog = [];
  const listeners = new Set();

  function currentTrackRadius() {
    return computeTrackingRadius(rangerSkill, { baseTrackRadius, maxTrackRadius });
  }

  function readClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNumber(explicitNowMs)) return null;
      if (explicitNowMs > currentNowMs) currentNowMs = explicitNowMs;
      return currentNowMs;
    }
    if (clockFn) {
      const sampled = clockFn();
      if (isFiniteNumber(sampled) && sampled > currentNowMs) {
        currentNowMs = sampled;
      }
    }
    return currentNowMs;
  }

  function peekClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      return isFiniteNumber(explicitNowMs) && explicitNowMs >= currentNowMs
        ? explicitNowMs
        : currentNowMs;
    }
    if (clockFn) {
      const sampled = clockFn();
      if (isFiniteNumber(sampled) && sampled >= currentNowMs) {
        return sampled;
      }
    }
    return currentNowMs;
  }

  function pushLog(type, detail, nowMs, meta = null) {
    seq += 1;
    const entry = {
      seq,
      nowMs,
      type,
      detail: sanitizeText(detail, 160),
      meta: isPlainObject(meta) ? { ...meta } : null,
    };
    scanLog.push(entry);
    if (scanLog.length > maxScanLogEntries) {
      scanLog.splice(0, scanLog.length - maxScanLogEntries);
    }
  }

  function serializeCamp(nowMs) {
    const active = camp.state === CAMP_STATES.ACTIVE || camp.state === CAMP_STATES.DECAYING;
    const remainingMs = active && camp.expiresAtMs !== null
      ? Math.max(0, camp.expiresAtMs - nowMs)
      : 0;
    const integrity = active && camp.lifetimeMs > 0
      ? Math.max(0, Math.min(100, Math.round((remainingMs / camp.lifetimeMs) * 10000) / 100))
      : 0;

    const visitors = [];
    for (const v of camp.visitors.values()) {
      visitors.push({
        id: v.id,
        label: v.label,
        enteredAtMs: v.enteredAtMs,
        distanceFromCamp: v.distanceFromCamp,
      });
    }
    visitors.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    return {
      state: camp.state,
      tier: camp.tier,
      label: camp.label,
      position: { x: camp.x, y: camp.y, z: camp.z },
      radius: camp.radius,
      modules: [...camp.modules],
      moduleCount: camp.modules.length,
      maxSlots: camp.tier && Object.hasOwn(CAMP_TIERS, camp.tier)
        ? CAMP_TIERS[camp.tier].maxSlots
        : 0,
      healBonus: camp.healBonus,
      woundBonus: camp.woundBonus,
      defenseRating: camp.defenseRating,
      xpMultiplier: camp.xpMultiplier,
      deployedAtMs: camp.deployedAtMs,
      expiresAtMs: camp.expiresAtMs,
      tornDownAtMs: camp.tornDownAtMs,
      lifetimeMs: camp.lifetimeMs,
      remainingMs,
      integrity,
      visitorCount: visitors.length,
      visitors,
    };
  }

  function projectContact(contact, effectiveRadius, categorySet) {
    const categoryAllowed = categorySet.has(contact.category);
    const radarBlip = radarModel.projectEntity(playerPos, {
      key: contact.id,
      kind: contact.category === 'harvestable' ? 'other' : contact.category,
      label: contact.name,
      x: contact.x,
      y: contact.y,
      z: contact.z,
    });

    const dx = contact.x - playerPos.x;
    const dy = contact.y - playerPos.y;
    const dz = contact.z - playerPos.z;
    const distance = radarBlip ? radarBlip.distance : Math.hypot(dx, dz);
    const distance3d = radarBlip ? radarBlip.distance3d : Math.hypot(dx, dy, dz);
    const bearingRad = radarBlip ? radarBlip.bearing : 0;
    const bearingDeg = bearingRadiansToDegrees(bearingRad);
    const compass = bearingDegreesToCompass(bearingDeg);
    const concealmentInfo = computeEffectiveConcealment(contact);
    const inRange = distance <= effectiveRadius + FLOAT_EPSILON;
    const masked = concealmentInfo.effectiveConcealment > rangerSkill;
    const detected = categoryAllowed && inRange && !masked;
    const con = classifyConLevel(playerLevel, contact.level);
    const ham = computeHamPoolState(contact.hp, contact.maxHp, contact.wounds);

    return {
      detected,
      categoryAllowed,
      inRange,
      masked,
      entry: {
        id: contact.id,
        name: contact.name,
        category: contact.category,
        level: contact.level,
        position: { x: contact.x, y: contact.y, z: contact.z },
        distance: Math.round(distance * 100) / 100,
        distance3d: Math.round(distance3d * 100) / 100,
        verticalDelta: Math.round(dy * 100) / 100,
        bearingRad,
        bearingDeg: Math.round(bearingDeg * 100) / 100,
        compass,
        relativeBearingRad: radarBlip ? radarBlip.relativeBearing : 0,
        nx: radarBlip ? radarBlip.nx : 0,
        ny: radarBlip ? radarBlip.ny : 0,
        concealment: concealmentInfo.baseConcealment,
        effectiveConcealment: concealmentInfo.effectiveConcealment,
        maskScentActive: concealmentInfo.maskScentActive,
        coverActive: concealmentInfo.coverActive,
        sneakingActive: concealmentInfo.sneakingActive,
        detected,
        masked,
        inRange,
        posture: contact.posture,
        postureName: getPostureName(contact.posture),
        states: contact.states.toString(),
        stateNames: [...contact.decodedStates.names],
        pvpFlags: contact.pvpFlags,
        pvp: {
          attackable: contact.decodedPvp.attackable,
          overt: contact.decodedPvp.overt,
          tef: contact.decodedPvp.tef,
          enemy: contact.decodedPvp.enemy,
        },
        factionId: contact.factionId,
        alignedFaction: isAlignedFaction(contact.factionId),
        con: {
          tier: con.tier,
          conIndex: con.conIndex,
          delta: con.delta,
        },
        ham: {
          valid: ham.valid,
          current: ham.current,
          max: ham.max,
          wounds: ham.wounds,
          effectiveMax: ham.effectiveMax,
          ratio: ham.ratio,
          incapacitated: ham.incapacitated,
        },
        resourceClass: contact.resourceClass,
      },
    };
  }

  function updateCampLifecycle(nowMs) {
    if (camp.state !== CAMP_STATES.ACTIVE && camp.state !== CAMP_STATES.DECAYING) {
      return false;
    }
    const remainingMs = camp.expiresAtMs !== null
      ? Math.max(0, camp.expiresAtMs - nowMs)
      : 0;
    const prevState = camp.state;
    const prevIntegrity = camp.integrity;
    const prevLastTick = camp.lastTickMs;

    camp.remainingMs = remainingMs;
    camp.integrity = camp.lifetimeMs > 0
      ? Math.max(0, Math.min(100, Math.round((remainingMs / camp.lifetimeMs) * 10000) / 100))
      : 0;
    camp.lastTickMs = nowMs;

    if (remainingMs <= 0) {
      camp.state = CAMP_STATES.EXPIRED;
      camp.integrity = 0;
      camp.remainingMs = 0;
      camp.visitors.clear();
      pushLog('camp_expired', `${camp.label ?? 'Camp'} expired and decayed`, nowMs, {
        tier: camp.tier,
      });
      return true;
    }

    const fraction = camp.lifetimeMs > 0 ? remainingMs / camp.lifetimeMs : 0;
    if (fraction <= decayWarningFraction && camp.state === CAMP_STATES.ACTIVE) {
      camp.state = CAMP_STATES.DECAYING;
      pushLog('camp_decaying', `${camp.label ?? 'Camp'} is decaying (${camp.integrity}%)`, nowMs, {
        tier: camp.tier,
        remainingMs,
      });
      return true;
    }

    return prevState !== camp.state || prevIntegrity !== camp.integrity || (prevLastTick !== nowMs && nowMs > (prevLastTick ?? -Infinity));
  }

  function buildSnapshot(explicitNowMs) {
    const nowMs = peekClock(explicitNowMs);
    const radius = currentTrackRadius();
    const allCategories = new Set(CONTACT_CATEGORIES);
    const projectedAll = [];
    for (const contact of contacts.values()) {
      projectedAll.push(projectContact(contact, radius, allCategories).entry);
    }
    projectedAll.sort((a, b) => {
      if (Math.abs(a.distance - b.distance) > FLOAT_EPSILON) return a.distance - b.distance;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    const tierSummaries = CAMP_TIER_ORDER.map((id) => {
      const t = CAMP_TIERS[id];
      return {
        id: t.id,
        label: t.label,
        tier: t.tier,
        minSkill: t.minSkill,
        maxSlots: t.maxSlots,
        lifetimeMs: t.lifetimeMs,
        radius: t.radius,
        allowedModules: [...t.allowedModules],
        healBonus: t.healBonus,
        woundBonus: t.woundBonus,
        defenseRating: t.defenseRating,
        xpMultiplier: t.xpMultiplier,
        unlocked: rangerSkill >= t.minSkill,
      };
    });

    return deepFreeze({
      nowMs,
      ranger: {
        skill: rangerSkill,
        level: playerLevel,
        trackRadius: radius,
        maskScentActive,
        position: { ...playerPos },
      },
      radar: {
        minRange: SWG_RADAR_LIMITS.minRange,
        maxRange: SWG_RADAR_LIMITS.maxRange,
        currentRange: radarModel.getRange(),
        orientation: radarModel.getOrientation(),
        contactCount: contacts.size,
        contacts: projectedAll,
        lastScan,
      },
      camp: serializeCamp(nowMs),
      campTiers: tierSummaries,
      moduleSpecs: CAMP_MODULE_SLOTS.map((id) => ({ ...MODULE_SPECS[id] })),
      scanLog: scanLog.map((e) => ({
        seq: e.seq,
        nowMs: e.nowMs,
        type: e.type,
        detail: e.detail,
        meta: e.meta ? { ...e.meta } : null,
      })),
      parity: {
        wiredCoverage: {
          wireMessages: paritySummary.wireMessages,
          controllerCodecs: paritySummary.controllerCodecs,
          objectTags: paritySummary.objectTags,
          uiMediatorModels: paritySummary.uiMediatorModels,
        },
        hasPlayMusicWire: HAS_PARITY_WIRE,
        radarLimits: {
          minRange: SWG_RADAR_LIMITS.minRange,
          maxRange: SWG_RADAR_LIMITS.maxRange,
          defaultRange: SWG_RADAR_LIMITS.defaultRange,
        },
      },
    });
  }

  function notify(nowMs) {
    if (listeners.size === 0) return;
    const snap = buildSnapshot(nowMs);
    for (const fn of [...listeners]) {
      fn(snap);
    }
  }

  function setRangerSkill(skill, callOpts = {}) {
    if (!isFiniteNumber(skill) || skill < RANGER_DEFAULTS.minSkill || skill > RANGER_DEFAULTS.maxSkill) {
      return fail(
        'invalid_skill',
        `Ranger skill must be a finite number in ${RANGER_DEFAULTS.minSkill}..${RANGER_DEFAULTS.maxSkill}`,
      );
    }
    const extra = isPlainObject(callOpts) ? callOpts : {};
    const t = readClock(extra.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    if (Object.hasOwn(extra, 'level') && extra.level !== undefined) {
      if (!isFiniteNumber(extra.level) || !Number.isInteger(extra.level) || extra.level < 1 || extra.level > 200) {
        return fail('invalid_level', 'player level must be an integer in 1..200');
      }
      playerLevel = extra.level;
    }
    if (Object.hasOwn(extra, 'maskScentActive')) {
      maskScentActive = Boolean(extra.maskScentActive);
    }

    rangerSkill = skill;
    const radius = currentTrackRadius();
    radarModel.setRange(radius);
    pushLog('skill_updated', `Ranger skill set to ${rangerSkill} (radius ${radius}m)`, t, {
      skill: rangerSkill,
      trackRadius: radius,
    });
    notify(t);
    return Object.freeze({
      ok: true,
      skill: rangerSkill,
      level: playerLevel,
      trackRadius: radius,
      maskScentActive,
    });
  }

  function setPlayerPosition(posOrX, zArg, yArg, yawArg) {
    let x;
    let y;
    let z;
    let yaw;
    let explicitNowMs;

    if (isPlainObject(posOrX)) {
      x = posOrX.x;
      z = posOrX.z;
      y = posOrX.y === undefined ? playerPos.y : posOrX.y;
      yaw = posOrX.yaw === undefined ? playerPos.yaw : posOrX.yaw;
      explicitNowMs = posOrX.nowMs;
    } else {
      x = posOrX;
      z = zArg;
      y = yArg === undefined ? playerPos.y : yArg;
      yaw = yawArg === undefined ? playerPos.yaw : yawArg;
    }

    if (!isFiniteNumber(x) || !isFiniteNumber(z) || !isFiniteNumber(y) || !isFiniteNumber(yaw)) {
      return fail('invalid_position', 'Player coordinates (x, z, y, yaw) must be finite numbers');
    }
    const t = readClock(explicitNowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    playerPos = { x, y, z, yaw };
    pushLog('position_updated', `Position updated to (${x}, ${y}, ${z})`, t, { x, y, z, yaw });
    notify(t);
    return Object.freeze({
      ok: true,
      position: Object.freeze({ ...playerPos }),
    });
  }

  function registerContact(raw) {
    if (!isPlainObject(raw)) {
      return fail('invalid_contact', 'registerContact expects a plain object');
    }
    if (
      Object.hasOwn(raw, '__proto__') ||
      Object.hasOwn(raw, 'constructor') ||
      Object.hasOwn(raw, 'prototype')
    ) {
      return fail('forbidden_key', 'Prototype-polluting keys are forbidden');
    }
    if (!isSafeId(raw.id)) {
      return fail('invalid_id', 'Contact id must be a safe identifier');
    }
    if (typeof raw.category !== 'string' || isForbiddenKey(raw.category) || !CONTACT_CATEGORY_SET.has(raw.category)) {
      return fail('invalid_category', `Unknown contact category: ${String(raw.category)}`);
    }
    if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.z)) {
      return fail('invalid_position', 'Contact x and z must be finite numbers');
    }
    const y = raw.y === undefined ? 0 : raw.y;
    if (!isFiniteNumber(y)) {
      return fail('invalid_position', 'Contact y must be a finite number');
    }
    const concealment = raw.concealment === undefined ? 0 : raw.concealment;
    if (!isFiniteNumber(concealment) || concealment < 0 || concealment > 100) {
      return fail('invalid_concealment', 'concealment must be a finite number in 0..100');
    }

    const level = raw.level === undefined ? playerLevel : raw.level;
    if (!isFiniteNumber(level) || !Number.isInteger(level) || level < 1 || level > 200) {
      return fail('invalid_level', 'Contact level must be an integer in 1..200');
    }

    const posture = raw.posture === undefined ? POSTURES.Upright : raw.posture;
    if (!Number.isInteger(posture) || posture < 0 || posture >= POSTURES.NumberOfPostures) {
      return fail('invalid_posture', 'Invalid posture index');
    }

    const rawPvpFlags = raw.pvpFlags === undefined ? 0 : raw.pvpFlags;
    let decodedPvp;
    try {
      decodedPvp = decodePvpFlags(rawPvpFlags);
    } catch {
      return fail('invalid_pvp_flags', 'pvpFlags must be a uint32 integer');
    }

    const factionId = raw.factionId === undefined ? PVP_FACTIONS.Neutral : raw.factionId;
    if (!isFiniteNumber(factionId) || !Number.isInteger(factionId) || factionId < 0) {
      return fail('invalid_faction', 'factionId must be a non-negative integer');
    }

    const maxHp = raw.maxHp === undefined ? 1000 : raw.maxHp;
    const hp = raw.hp === undefined ? maxHp : raw.hp;
    const wounds = raw.wounds === undefined ? 0 : raw.wounds;
    if (!isFiniteNumber(maxHp) || maxHp < 0 || !isFiniteNumber(hp) || hp < 0 || !isFiniteNumber(wounds) || wounds < 0) {
      return fail('invalid_ham', 'hp, maxHp, and wounds must be non-negative finite numbers');
    }

    if (!contacts.has(raw.id) && contacts.size >= maxContacts) {
      return fail('contact_cap_reached', `Contact limit (${maxContacts}) reached`);
    }

    const t = readClock(raw.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    const states = normalizeStateMask(raw.states);
    const decodedStates = decodeStateBitmask(states);
    const name = sanitizeText(raw.name ?? raw.label ?? raw.id, maxTextLen) || raw.id;
    const resourceClass = raw.resourceClass ? sanitizeText(raw.resourceClass, maxTextLen) : null;

    const entry = {
      id: raw.id,
      name,
      category: raw.category,
      x: raw.x,
      y,
      z: raw.z,
      level,
      concealment,
      maskScent: raw.maskScent === true,
      posture,
      states,
      decodedStates,
      pvpFlags: decodedPvp.raw,
      decodedPvp,
      factionId,
      hp,
      maxHp,
      wounds,
      resourceClass,
      registeredAtMs: t,
    };

    contacts.set(raw.id, entry);
    pushLog('contact_registered', `Registered ${raw.category}: ${name} (${raw.id})`, t, {
      id: raw.id,
      category: raw.category,
    });
    notify(t);
    return Object.freeze({
      ok: true,
      id: raw.id,
      category: raw.category,
      contactCount: contacts.size,
      effectiveConcealment: computeEffectiveConcealment(entry).effectiveConcealment,
    });
  }

  function removeContact(id, callOpts = {}) {
    if (!isSafeId(id)) {
      return fail('invalid_id', 'Contact id must be a safe identifier');
    }
    const extra = isPlainObject(callOpts) ? callOpts : {};
    const t = readClock(extra.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    if (!contacts.delete(id)) {
      return fail('contact_not_found', `Unknown contact: ${id}`);
    }
    pushLog('contact_removed', `Removed contact ${id}`, t, { id });
    notify(t);
    return Object.freeze({
      ok: true,
      id,
      contactCount: contacts.size,
    });
  }

  function scanArea(scanOpts = {}) {
    if (scanOpts !== undefined && scanOpts !== null && !isPlainObject(scanOpts)) {
      return fail('invalid_options', 'scanArea options must be an object');
    }
    const safeScan = isPlainObject(scanOpts) ? scanOpts : {};
    const t = readClock(safeScan.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    const catResult = resolveCategoryFilter(safeScan.categories);
    if (!catResult.ok) return catResult;

    const maxSkillRadius = currentTrackRadius();
    let effectiveRadius = maxSkillRadius;
    if (safeScan.maxRange !== undefined) {
      if (!isFiniteNumber(safeScan.maxRange) || safeScan.maxRange < 0) {
        return fail('invalid_range', 'maxRange must be a non-negative finite number');
      }
      effectiveRadius = Math.min(maxSkillRadius, safeScan.maxRange);
    }

    const detected = [];
    let maskedCount = 0;
    let outOfRangeCount = 0;
    let filteredOutCount = 0;

    for (const contact of contacts.values()) {
      const proj = projectContact(contact, effectiveRadius, catResult.set);
      if (!proj.categoryAllowed) {
        filteredOutCount += 1;
        continue;
      }
      if (!proj.inRange) {
        outOfRangeCount += 1;
        continue;
      }
      if (proj.masked) {
        maskedCount += 1;
        continue;
      }
      detected.push(proj.entry);
    }

    detected.sort((a, b) => {
      if (Math.abs(a.distance - b.distance) > FLOAT_EPSILON) return a.distance - b.distance;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    const result = {
      ok: true,
      nowMs: t,
      radius: effectiveRadius,
      skill: rangerSkill,
      categories: [...catResult.set].sort(),
      totalRegistered: contacts.size,
      detectedCount: detected.length,
      maskedCount,
      outOfRangeCount,
      filteredOutCount,
      contacts: detected,
    };

    lastScan = {
      nowMs: t,
      radius: effectiveRadius,
      skill: rangerSkill,
      categories: [...catResult.set].sort(),
      totalRegistered: contacts.size,
      detectedCount: detected.length,
      maskedCount,
      outOfRangeCount,
      filteredOutCount,
      contacts: detected.map((c) => ({ ...c, position: { ...c.position }, con: { ...c.con }, ham: { ...c.ham }, pvp: { ...c.pvp }, stateNames: [...c.stateNames] })),
    };

    pushLog(
      'area_scan',
      `Scanned ${effectiveRadius}m: ${detected.length} detected, ${maskedCount} masked, ${outOfRangeCount} out of range`,
      t,
      {
        radius: effectiveRadius,
        detectedCount: detected.length,
        maskedCount,
        outOfRangeCount,
        filteredOutCount,
      },
    );
    notify(t);
    return deepFreeze(result);
  }

  function deployCamp(raw) {
    if (!isPlainObject(raw)) {
      return fail('invalid_camp', 'deployCamp expects a plain object');
    }
    if (camp.state === CAMP_STATES.ACTIVE || camp.state === CAMP_STATES.DECAYING) {
      return fail('camp_already_active', 'A field camp is already deployed; tear it down first');
    }
    const spec = getTierSpec(raw.tier);
    if (!spec) {
      return fail('invalid_tier', `Unknown camp tier: ${String(raw.tier)}`);
    }
    if (rangerSkill < spec.minSkill) {
      return fail(
        'insufficient_skill',
        `${spec.label} camp requires Ranger skill ${spec.minSkill} (current ${rangerSkill})`,
      );
    }

    const rawModules = raw.modules === undefined ? [] : raw.modules;
    if (!Array.isArray(rawModules)) {
      return fail('invalid_modules', 'modules must be an array');
    }
    if (rawModules.length > spec.maxSlots) {
      return fail(
        'module_budget_exceeded',
        `${spec.label} camp allows at most ${spec.maxSlots} module slot(s), got ${rawModules.length}`,
      );
    }

    const allowedSet = new Set(spec.allowedModules);
    const chosen = [];
    const seen = new Set();
    for (let i = 0; i < rawModules.length; i += 1) {
      if (!Object.hasOwn(rawModules, i)) continue;
      const modId = rawModules[i];
      if (typeof modId !== 'string' || isForbiddenKey(modId) || !CAMP_MODULE_SET.has(modId)) {
        return fail('invalid_module', `Unknown camp module: ${String(modId)}`);
      }
      if (!allowedSet.has(modId)) {
        return fail('module_not_allowed', `Module '${modId}' is not available on ${spec.label} camp`);
      }
      if (seen.has(modId)) {
        return fail('duplicate_module', `Duplicate camp module: ${modId}`);
      }
      seen.add(modId);
      chosen.push(modId);
    }

    const x = raw.x === undefined ? playerPos.x : raw.x;
    const y = raw.y === undefined ? playerPos.y : raw.y;
    const z = raw.z === undefined ? playerPos.z : raw.z;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) {
      return fail('invalid_position', 'Camp coordinates must be finite numbers');
    }

    let lifetimeMs = spec.lifetimeMs;
    if (raw.lifetimeMs !== undefined) {
      if (!isFiniteNumber(raw.lifetimeMs) || raw.lifetimeMs <= 0) {
        return fail('invalid_lifetime', 'lifetimeMs must be a positive finite number');
      }
      lifetimeMs = Math.min(raw.lifetimeMs, spec.lifetimeMs * 2);
    }

    const t = readClock(raw.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    const label = sanitizeText(raw.name ?? raw.label ?? `${spec.label} Camp`, maxTextLen) || `${spec.label} Camp`;

    camp = {
      state: CAMP_STATES.ACTIVE,
      tier: spec.id,
      label,
      x,
      y,
      z,
      radius: spec.radius,
      modules: chosen,
      healBonus: spec.healBonus + (seen.has('healing') ? 15 : 0),
      woundBonus: spec.woundBonus + (seen.has('wound') ? 15 : 0),
      defenseRating: spec.defenseRating + (seen.has('defense') ? 25 : 0),
      xpMultiplier: spec.xpMultiplier,
      deployedAtMs: t,
      expiresAtMs: t + lifetimeMs,
      lastTickMs: t,
      tornDownAtMs: null,
      lifetimeMs,
      remainingMs: lifetimeMs,
      integrity: 100,
      visitors: new Map(),
    };

    pushLog('camp_deployed', `Deployed ${label} (${spec.label}) with ${chosen.length}/${spec.maxSlots} modules`, t, {
      tier: spec.id,
      modules: [...chosen],
      lifetimeMs,
    });
    notify(t);
    return deepFreeze({
      ok: true,
      camp: serializeCamp(t),
    });
  }

  function teardownCamp(callOpts = {}) {
    const extra = isPlainObject(callOpts) ? callOpts : {};
    const t = readClock(extra.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    if (camp.state !== CAMP_STATES.ACTIVE && camp.state !== CAMP_STATES.DECAYING) {
      return fail('no_active_camp', 'No active field camp to tear down');
    }

    const priorTier = camp.tier;
    const priorLabel = camp.label;
    camp.state = CAMP_STATES.TORN_DOWN;
    camp.tornDownAtMs = t;
    camp.remainingMs = 0;
    camp.integrity = 0;
    camp.visitors.clear();

    pushLog('camp_torn_down', `Tore down ${priorLabel ?? 'camp'}`, t, { tier: priorTier });
    notify(t);
    return Object.freeze({
      ok: true,
      state: CAMP_STATES.TORN_DOWN,
      tornDownAtMs: t,
      priorTier,
    });
  }

  function enterCamp(visitorId, callOpts = {}) {
    if (!isSafeId(visitorId)) {
      return fail('invalid_id', 'Visitor id must be a safe identifier');
    }
    if (camp.state !== CAMP_STATES.ACTIVE && camp.state !== CAMP_STATES.DECAYING) {
      return fail('no_active_camp', 'No active field camp to enter');
    }
    const extra = isPlainObject(callOpts) ? callOpts : {};
    const t = readClock(extra.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    let distanceFromCamp = 0;
    if (extra.x !== undefined || extra.z !== undefined) {
      if (!isFiniteNumber(extra.x) || !isFiniteNumber(extra.z)) {
        return fail('invalid_position', 'Visitor coordinates x and z must be finite numbers');
      }
      distanceFromCamp = Math.hypot(extra.x - camp.x, extra.z - camp.z);
      if (distanceFromCamp > camp.radius + FLOAT_EPSILON) {
        return fail(
          'outside_camp_radius',
          `Visitor is ${Math.round(distanceFromCamp * 10) / 10}m from camp (radius ${camp.radius}m)`,
        );
      }
    }

    if (!camp.visitors.has(visitorId) && camp.visitors.size >= maxCampVisitors) {
      return fail('visitor_cap_reached', `Camp visitor limit (${maxCampVisitors}) reached`);
    }

    const label = sanitizeText(extra.label ?? extra.name ?? visitorId, maxTextLen) || visitorId;
    camp.visitors.set(visitorId, {
      id: visitorId,
      label,
      enteredAtMs: t,
      distanceFromCamp: Math.round(distanceFromCamp * 100) / 100,
    });

    pushLog('camp_enter', `${label} entered ${camp.label}`, t, { visitorId });
    notify(t);
    return Object.freeze({
      ok: true,
      visitorId,
      visitorCount: camp.visitors.size,
      healBonus: camp.healBonus,
      woundBonus: camp.woundBonus,
      defenseRating: camp.defenseRating,
      xpMultiplier: camp.xpMultiplier,
    });
  }

  function leaveCamp(visitorId, callOpts = {}) {
    if (!isSafeId(visitorId)) {
      return fail('invalid_id', 'Visitor id must be a safe identifier');
    }
    if (camp.state !== CAMP_STATES.ACTIVE && camp.state !== CAMP_STATES.DECAYING) {
      return fail('no_active_camp', 'No active field camp');
    }
    const extra = isPlainObject(callOpts) ? callOpts : {};
    const t = readClock(extra.nowMs);
    if (t === null) return fail('invalid_time', 'nowMs must be a finite number');

    if (!camp.visitors.delete(visitorId)) {
      return fail('visitor_not_in_camp', `Visitor not in camp: ${visitorId}`);
    }

    pushLog('camp_leave', `${visitorId} left ${camp.label}`, t, { visitorId });
    notify(t);
    return Object.freeze({
      ok: true,
      visitorId,
      visitorCount: camp.visitors.size,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite number');
    }
    const prevNow = currentNowMs;
    const t = readClock(nowMs);
    const clampedBackward = nowMs < prevNow;
    const changed = updateCampLifecycle(t);
    if (changed) notify(t);

    const active = camp.state === CAMP_STATES.ACTIVE || camp.state === CAMP_STATES.DECAYING;
    const remainingMs = active && camp.expiresAtMs !== null
      ? Math.max(0, camp.expiresAtMs - t)
      : 0;
    return Object.freeze({
      ok: true,
      nowMs: t,
      clampedBackward,
      changed,
      campState: camp.state,
      remainingMs,
      integrity: active ? camp.integrity : 0,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (listeners.size >= maxListeners && !listeners.has(fn)) {
      return () => {};
    }
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function reset() {
    rangerSkill = initialSkill;
    playerLevel = initialLevel;
    maskScentActive = false;
    playerPos = { x: 0, y: 0, z: 0, yaw: 0 };
    lastScan = null;
    camp = makeEmptyCampState();
    contacts.clear();
    scanLog.length = 0;
    seq = 0;
    currentNowMs = initialNowMs;
    radarModel.setRange(currentTrackRadius());
    notify(currentNowMs);
    return Object.freeze({ ok: true });
  }

  return Object.freeze({
    setRangerSkill,
    setPlayerPosition,
    registerContact,
    removeContact,
    scanArea,
    deployCamp,
    teardownCamp,
    enterCamp,
    leaveCamp,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

// Live Scout/Ranger Camp Deployment, Modules & Tracking Radar Hitter runtime.
// Pure, zero-host-path ESM (no node:* imports, no Buffer, no DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/object-baselines.js (OBJECT_TAGS, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS for BUIO)
//   - lib/parity/index.js (getParityCoverageSummary)

import { SAFE_KEY_RE } from './ui-mediators.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import { getParityCoverageSummary } from './index.js';

export const BUIO_TAG = OBJECT_TAGS.BUIO;
export const BUIO_SHARED_SCHEMA_FIELDS = Object.freeze(
  EXT_OBJECT_SCHEMAS[BUIO_TAG][BASELINE_PACKAGE_IDS.SHARED].map(([name]) => name),
);

export const CAMP_KIT_KEYS = Object.freeze([
  'basic',
  'multiperson',
  'high-tech',
  'field-base',
]);

export const CAMP_MODULE_KEYS = Object.freeze([
  'healing',
  'entertainer',
  'crafting',
  'cloning',
  'shuttle',
]);

export const CAMP_KITS = Object.freeze({
  basic: Object.freeze({
    key: 'basic',
    label: 'Basic Camp',
    durationMs: 1_800_000,
    maxVisitors: 8,
    baseXpPerVisitor: 100,
    radius: 15,
    minSkill: 0,
    maskingBonusPct: 10,
    allowedModules: Object.freeze(['healing']),
    description: 'Compact wilderness shelter with basic medical support.',
  }),
  multiperson: Object.freeze({
    key: 'multiperson',
    label: 'Multiperson Camp',
    durationMs: 3_600_000,
    maxVisitors: 16,
    baseXpPerVisitor: 150,
    radius: 20,
    minSkill: 20,
    maskingBonusPct: 18,
    allowedModules: Object.freeze(['healing', 'entertainer']),
    description: 'Expanded squad camp supporting healing and mind recovery.',
  }),
  'high-tech': Object.freeze({
    key: 'high-tech',
    label: 'High-Tech Field Camp',
    durationMs: 5_400_000,
    maxVisitors: 24,
    baseXpPerVisitor: 225,
    radius: 25,
    minSkill: 50,
    maskingBonusPct: 26,
    allowedModules: Object.freeze(['healing', 'entertainer', 'crafting', 'cloning']),
    description: 'Reinforced expedition camp with crafting and cloning relays.',
  }),
  'field-base': Object.freeze({
    key: 'field-base',
    label: 'Ranger Field Base',
    durationMs: 7_200_000,
    maxVisitors: 32,
    baseXpPerVisitor: 300,
    radius: 30,
    minSkill: 80,
    maskingBonusPct: 35,
    allowedModules: Object.freeze(['healing', 'entertainer', 'crafting', 'cloning', 'shuttle']),
    description: 'Full Ranger outpost with all field modules and shuttle beacon.',
  }),
});

export const CAMP_MODULES = Object.freeze({
  healing: Object.freeze({
    key: 'healing',
    label: 'Medical Tent',
    woundHealBonus: 25,
    bfHealBonus: 10,
    mindHealBonus: 0,
    fatigueHealBonus: 0,
    craftingQualityBonus: 0,
    experimentationBonus: 0,
    bindAllowed: false,
    travelCooldownReductionPct: 0,
    xpBonus: 40,
    minSkill: 0,
    description: 'Boosts wound treatment and battle fatigue recovery in camp.',
  }),
  entertainer: Object.freeze({
    key: 'entertainer',
    label: 'Holo-Entertainment Stage',
    woundHealBonus: 0,
    bfHealBonus: 0,
    mindHealBonus: 30,
    fatigueHealBonus: 20,
    craftingQualityBonus: 0,
    experimentationBonus: 0,
    bindAllowed: false,
    travelCooldownReductionPct: 0,
    xpBonus: 45,
    minSkill: 20,
    description: 'Accelerates mind recovery and reduces camp fatigue.',
  }),
  crafting: Object.freeze({
    key: 'crafting',
    label: 'Field Crafting Station',
    woundHealBonus: 0,
    bfHealBonus: 0,
    mindHealBonus: 0,
    fatigueHealBonus: 0,
    craftingQualityBonus: 15,
    experimentationBonus: 5,
    bindAllowed: false,
    travelCooldownReductionPct: 0,
    xpBonus: 50,
    minSkill: 40,
    description: 'Improves assembly quality and field experimentation.',
  }),
  cloning: Object.freeze({
    key: 'cloning',
    label: 'Emergency Cloning Relay',
    woundHealBonus: 0,
    bfHealBonus: 0,
    mindHealBonus: 0,
    fatigueHealBonus: 0,
    craftingQualityBonus: 0,
    experimentationBonus: 0,
    bindAllowed: true,
    travelCooldownReductionPct: 0,
    xpBonus: 65,
    minSkill: 60,
    description: 'Permits emergency clone binding at the camp site.',
  }),
  shuttle: Object.freeze({
    key: 'shuttle',
    label: 'Tactical Shuttle Beacon',
    woundHealBonus: 0,
    bfHealBonus: 0,
    mindHealBonus: 0,
    fatigueHealBonus: 0,
    craftingQualityBonus: 0,
    experimentationBonus: 0,
    bindAllowed: false,
    travelCooldownReductionPct: 25,
    xpBonus: 80,
    minSkill: 80,
    description: 'Cuts tactical extraction and shuttle turnaround time.',
  }),
});

export const SCOUT_CAMP_LIMITS = Object.freeze({
  maxVisitorsCap: 64,
  defaultMaxScanHistory: 25,
  maxScanHistory: 50,
  maxScanResults: 32,
  maxCoordsAbs: 16384,
  maxSkillLevel: 100,
  minScanRange: 64,
  maxScanRange: 448,
  maxIdLength: 64,
  maxLabelLength: 64,
  maxPlanetLength: 32,
});

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/g;
const PLANET_RE = /^[a-z0-9_]{1,32}$/i;
const CARDINAL_POINTS = Object.freeze(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);

const DEFAULT_WILDLIFE = Object.freeze([
  Object.freeze({
    id: 'mob-womprat-1',
    name: 'Womprat Scavenger',
    species: 'womprat',
    planet: 'tatooine',
    x: 42,
    y: 0,
    z: 18,
    threat: 'low',
    awareness: 25,
    harvestable: 'meat',
  }),
  Object.freeze({
    id: 'mob-dewback-1',
    name: 'Lesser Dewback',
    species: 'dewback',
    planet: 'tatooine',
    x: -75,
    y: 2,
    z: 110,
    threat: 'medium',
    awareness: 45,
    harvestable: 'hide',
  }),
  Object.freeze({
    id: 'mob-ronto-1',
    name: 'Dune Ronto',
    species: 'ronto',
    planet: 'tatooine',
    x: 160,
    y: 5,
    z: -120,
    threat: 'medium',
    awareness: 40,
    harvestable: 'bone',
  }),
  Object.freeze({
    id: 'mob-krayt-1',
    name: 'Canyon Krayt Dragon',
    species: 'krayt',
    planet: 'tatooine',
    x: 240,
    y: 12,
    z: 210,
    threat: 'high',
    awareness: 80,
    harvestable: 'bone',
  }),
  Object.freeze({
    id: 'mob-bantha-1',
    name: 'Wild Bantha',
    species: 'bantha',
    planet: 'tatooine',
    x: -290,
    y: 4,
    z: -150,
    threat: 'medium',
    awareness: 35,
    harvestable: 'hide',
  }),
  Object.freeze({
    id: 'mob-peko-1',
    name: 'Peko-Peko Glider',
    species: 'peko_peko',
    planet: 'naboo',
    x: 85,
    y: 15,
    z: -60,
    threat: 'low',
    awareness: 50,
    harvestable: 'meat',
  }),
]);

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function isSafeKey(value) {
  return (
    typeof value === 'string' &&
    SAFE_KEY_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value)
  );
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  return wellFormed.replace(CONTROL_CHAR_RE, '').trim().slice(0, maxLen);
}

function clampNum(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return normalizeZero(value);
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function validatePosition(pos, fallbackPlanet) {
  if (!pos || typeof pos !== 'object' || Array.isArray(pos)) {
    return { ok: false, reason: 'invalid_position' };
  }
  const { x, y, z } = pos;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) {
    return { ok: false, reason: 'non_finite_position' };
  }
  const limit = SCOUT_CAMP_LIMITS.maxCoordsAbs;
  const planetRaw = typeof pos.planet === 'string' ? pos.planet.trim().toLowerCase() : fallbackPlanet;
  const planet = PLANET_RE.test(planetRaw) && !FORBIDDEN_KEYS.has(planetRaw) ? planetRaw : fallbackPlanet;
  return {
    ok: true,
    position: Object.freeze({
      x: clampNum(x, -limit, limit),
      y: clampNum(y, -limit, limit),
      z: clampNum(z, -limit, limit),
      planet,
    }),
  };
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

function computeBearing(from, to) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const distance2d = Math.hypot(dx, dz);
  const rad = Math.atan2(dx, dz);
  const deg = ((rad * 180) / Math.PI + 360) % 360;
  const cardinalIdx = Math.round(deg / 45) % 8;
  return {
    distance2d: normalizeZero(Math.round(distance2d * 10) / 10),
    bearingDeg: normalizeZero(Math.round(deg * 10) / 10),
    cardinal: CARDINAL_POINTS[cardinalIdx],
  };
}

function computeMaskingStatus(skillLevel, campKitSpec) {
  const skill = clampNum(skillLevel, 0, SCOUT_CAMP_LIMITS.maxSkillLevel);
  const campBonus = campKitSpec ? campKitSpec.maskingBonusPct : 0;
  const scentMaskPct = Math.round(Math.min(100, skill * 0.65 + campBonus));
  const concealmentPct = Math.round(Math.min(100, skill * 0.5 + campBonus * 0.8));
  const active = scentMaskPct >= 25;
  let status = 'unmasked';
  let label = 'Unmasked';
  if (scentMaskPct >= 80) {
    status = 'hidden';
    label = 'Hidden (Deep Mask)';
  } else if (scentMaskPct >= 50) {
    status = 'masked';
    label = 'Scent Masked';
  } else if (scentMaskPct >= 25) {
    status = 'partial';
    label = 'Partial Cover';
  }
  return {
    active,
    scentMaskPct,
    concealmentPct,
    status,
    label,
  };
}

function normalizeWildlifeList(rawList, fallbackPlanet) {
  const source = Array.isArray(rawList) ? rawList : DEFAULT_WILDLIFE;
  const out = [];
  for (let i = 0; i < source.length && out.length < SCOUT_CAMP_LIMITS.maxScanResults * 4; i += 1) {
    const entry = source[i];
    if (!entry || typeof entry !== 'object') continue;
    const id = isSafeKey(entry.id) ? entry.id : `mob-${i + 1}`;
    const name = sanitizeText(entry.name, SCOUT_CAMP_LIMITS.maxLabelLength) || id;
    const species = isSafeKey(entry.species) ? entry.species : 'creature';
    const planetRaw = typeof entry.planet === 'string' ? entry.planet.trim().toLowerCase() : fallbackPlanet;
    const planet = PLANET_RE.test(planetRaw) && !FORBIDDEN_KEYS.has(planetRaw) ? planetRaw : fallbackPlanet;
    if (!isFiniteNumber(entry.x) || !isFiniteNumber(entry.y) || !isFiniteNumber(entry.z)) continue;
    const threat = entry.threat === 'high' || entry.threat === 'medium' ? entry.threat : 'low';
    const awareness = clampNum(entry.awareness ?? 40, 0, 100);
    const harvestable = sanitizeText(entry.harvestable ?? 'hide', 24) || 'hide';
    out.push({
      id,
      name,
      species,
      planet,
      x: clampNum(entry.x, -SCOUT_CAMP_LIMITS.maxCoordsAbs, SCOUT_CAMP_LIMITS.maxCoordsAbs),
      y: clampNum(entry.y, -SCOUT_CAMP_LIMITS.maxCoordsAbs, SCOUT_CAMP_LIMITS.maxCoordsAbs),
      z: clampNum(entry.z, -SCOUT_CAMP_LIMITS.maxCoordsAbs, SCOUT_CAMP_LIMITS.maxCoordsAbs),
      threat,
      awareness,
      harvestable,
    });
  }
  return out;
}

export function createScoutCampTrackingRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.now === 'function' ? options.now : null;
  const initialPlanetRaw =
    typeof options.planet === 'string' ? options.planet.trim().toLowerCase() : 'tatooine';
  const defaultPlanet =
    PLANET_RE.test(initialPlanetRaw) && !FORBIDDEN_KEYS.has(initialPlanetRaw)
      ? initialPlanetRaw
      : 'tatooine';
  const defaultSkillLevel = clampNum(
    isFiniteNumber(options.skillLevel) ? options.skillLevel : 50,
    0,
    SCOUT_CAMP_LIMITS.maxSkillLevel,
  );
  const maxVisitorsCap = clampInt(
    options.maxVisitorsCap,
    SCOUT_CAMP_LIMITS.maxVisitorsCap,
    1,
    SCOUT_CAMP_LIMITS.maxVisitorsCap,
  );
  const maxScanHistory = clampInt(
    options.maxScanHistory,
    SCOUT_CAMP_LIMITS.defaultMaxScanHistory,
    1,
    SCOUT_CAMP_LIMITS.maxScanHistory,
  );
  const wildlife = normalizeWildlifeList(options.wildlife, defaultPlanet);
  const coverage = getParityCoverageSummary();

  function initialClock() {
    if (clockFn) {
      const n = clockFn();
      if (isFiniteNumber(n) && n >= 0) return n;
    }
    if (isFiniteNumber(options.nowMs) && options.nowMs >= 0) {
      return options.nowMs;
    }
    return 0;
  }

  let currentNowMs = initialClock();
  let campSeq = 0;
  let scanSeq = 0;
  let activeCamp = null;
  let activeVisitors = new Map();
  let lifetimeVisitorIds = new Set();
  let moduleState = new Map();
  let scanHistory = [];
  let lastCampSummary = null;
  let currentSkillLevel = defaultSkillLevel;
  let stats = {
    campsDeployed: 0,
    campsExpired: 0,
    campsDisbanded: 0,
    totalScans: 0,
    lifetimeXp: 0,
  };
  const subscribers = new Set();

  function resolveNow(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNumber(explicitNowMs) || explicitNowMs < 0) return null;
      return explicitNowMs;
    }
    if (clockFn) {
      const n = clockFn();
      if (isFiniteNumber(n) && n >= currentNowMs) return n;
      if (isFiniteNumber(n) && n >= 0) return n;
    }
    return currentNowMs;
  }

  function computeBonuses() {
    const bonuses = {
      woundHealBonus: 0,
      bfHealBonus: 0,
      mindHealBonus: 0,
      fatigueHealBonus: 0,
      craftingQualityBonus: 0,
      experimentationBonus: 0,
      bindAllowed: false,
      travelCooldownReductionPct: 0,
      xpBonus: 0,
    };
    if (!activeCamp) return bonuses;
    for (const modKey of CAMP_MODULE_KEYS) {
      if (!moduleState.get(modKey)) continue;
      const spec = CAMP_MODULES[modKey];
      bonuses.woundHealBonus += spec.woundHealBonus;
      bonuses.bfHealBonus += spec.bfHealBonus;
      bonuses.mindHealBonus += spec.mindHealBonus;
      bonuses.fatigueHealBonus += spec.fatigueHealBonus;
      bonuses.craftingQualityBonus += spec.craftingQualityBonus;
      bonuses.experimentationBonus += spec.experimentationBonus;
      bonuses.bindAllowed = bonuses.bindAllowed || spec.bindAllowed;
      bonuses.travelCooldownReductionPct = Math.min(
        75,
        bonuses.travelCooldownReductionPct + spec.travelCooldownReductionPct,
      );
      bonuses.xpBonus += spec.xpBonus;
    }
    return bonuses;
  }

  function computeCampXp() {
    if (!activeCamp) return 0;
    const kitSpec = CAMP_KITS[activeCamp.kit];
    const bonuses = computeBonuses();
    return lifetimeVisitorIds.size * (kitSpec.baseXpPerVisitor + bonuses.xpBonus);
  }

  function finalizeCamp(reason, endedAtMs) {
    if (!activeCamp) return null;
    const totalXp = computeCampXp();
    const summary = {
      campId: activeCamp.id,
      kit: activeCamp.kit,
      label: CAMP_KITS[activeCamp.kit].label,
      planet: activeCamp.position.planet,
      position: { ...activeCamp.position },
      visitorCount: activeVisitors.size,
      lifetimeVisitors: lifetimeVisitorIds.size,
      totalXp,
      reason,
      deployedAtMs: activeCamp.deployedAtMs,
      endedAtMs,
    };
    lastCampSummary = summary;
    stats.lifetimeXp += totalXp;
    if (reason === 'expired') {
      stats.campsExpired += 1;
    } else if (reason === 'disbanded') {
      stats.campsDisbanded += 1;
    }
    activeCamp = null;
    activeVisitors = new Map();
    lifetimeVisitorIds = new Set();
    moduleState = new Map();
    return summary;
  }

  function expireIfDue(nowMs) {
    if (activeCamp && nowMs >= activeCamp.expiresAtMs) {
      finalizeCamp('expired', nowMs);
      return true;
    }
    return false;
  }

  function buildSnapshot(nowMsInput) {
    const evalNow = nowMsInput !== undefined ? resolveNow(nowMsInput) : resolveNow();
    const snapshotNow = evalNow === null ? currentNowMs : evalNow;
    const kitSpec = activeCamp ? CAMP_KITS[activeCamp.kit] : null;
    const isExpiredAtEval = Boolean(activeCamp && snapshotNow >= activeCamp.expiresAtMs);
    const remainingMs = activeCamp
      ? Math.max(0, activeCamp.expiresAtMs - snapshotNow)
      : 0;
    const remainingPct = activeCamp && kitSpec
      ? Math.round((remainingMs / kitSpec.durationMs) * 1000) / 10
      : 0;
    const bonuses = isExpiredAtEval
      ? {
          woundHealBonus: 0,
          bfHealBonus: 0,
          mindHealBonus: 0,
          fatigueHealBonus: 0,
          craftingQualityBonus: 0,
          experimentationBonus: 0,
          bindAllowed: false,
          travelCooldownReductionPct: 0,
          xpBonus: 0,
        }
      : computeBonuses();
    const xpPerVisitor = kitSpec ? kitSpec.baseXpPerVisitor + bonuses.xpBonus : 0;
    const totalXp = activeCamp && !isExpiredAtEval ? lifetimeVisitorIds.size * xpPerVisitor : 0;
    const effectiveMaxVisitors = kitSpec
      ? Math.min(kitSpec.maxVisitors, maxVisitorsCap)
      : 0;

    const modules = CAMP_MODULE_KEYS.map((key) => {
      const spec = CAMP_MODULES[key];
      const supported = Boolean(kitSpec && kitSpec.allowedModules.includes(key));
      const active = Boolean(activeCamp && !isExpiredAtEval && supported && moduleState.get(key));
      return {
        key: spec.key,
        label: spec.label,
        supported,
        active,
        xpBonus: spec.xpBonus,
        minSkill: spec.minSkill,
        description: spec.description,
      };
    });

    const visitors = [];
    if (activeCamp && !isExpiredAtEval) {
      for (const v of activeVisitors.values()) {
        visitors.push({
          id: v.id,
          joinedAtMs: v.joinedAtMs,
          xpContribution: xpPerVisitor,
        });
      }
    }

    const masking = computeMaskingStatus(
      currentSkillLevel,
      activeCamp && !isExpiredAtEval ? kitSpec : null,
    );

    const campSnap = activeCamp && kitSpec
      ? {
          id: activeCamp.id,
          kit: activeCamp.kit,
          label: kitSpec.label,
          planet: activeCamp.position.planet,
          position: { ...activeCamp.position },
          radius: kitSpec.radius,
          deployedAtMs: activeCamp.deployedAtMs,
          expiresAtMs: activeCamp.expiresAtMs,
          durationMs: kitSpec.durationMs,
          remainingMs,
          remainingPct,
          status: isExpiredAtEval ? 'expired' : 'active',
          objectTag: BUIO_TAG,
          visitorCount: isExpiredAtEval ? 0 : activeVisitors.size,
          maxVisitors: effectiveMaxVisitors,
          lifetimeVisitors: lifetimeVisitorIds.size,
          baseXpPerVisitor: kitSpec.baseXpPerVisitor,
          moduleXpBonus: bonuses.xpBonus,
          totalXp,
          allowedModules: [...kitSpec.allowedModules],
        }
      : null;

    const activeModuleCount = modules.reduce((acc, m) => acc + (m.active ? 1 : 0), 0);
    const lastScan = scanHistory.length > 0 ? scanHistory[0] : null;

    return deepFreeze({
      nowMs: snapshotNow,
      parity: {
        objectTag: BUIO_TAG,
        buioFieldCount: BUIO_SHARED_SCHEMA_FIELDS.length,
        wireMessages: coverage.wireMessages,
        objectTags: coverage.objectTags,
      },
      camp: campSnap,
      modules,
      bonuses,
      visitors,
      lifetimeVisitorIds: activeCamp && !isExpiredAtEval ? [...lifetimeVisitorIds] : [],
      masking,
      skillLevel: currentSkillLevel,
      lastScan,
      scanHistory: scanHistory.map((s) => ({
        ...s,
        position: { ...s.position },
        masking: { ...s.masking },
        contacts: s.contacts.map((c) => ({ ...c })),
      })),
      lastCampSummary: lastCampSummary
        ? {
            ...lastCampSummary,
            position: { ...lastCampSummary.position },
          }
        : null,
      counts: {
        activeVisitors: visitors.length,
        lifetimeVisitors: campSnap ? campSnap.lifetimeVisitors : 0,
        activeModules: activeModuleCount,
        scanHistory: scanHistory.length,
        lastScanContacts: lastScan ? lastScan.contacts.length : 0,
        totalXpEarned: stats.lifetimeXp + totalXp,
      },
      stats: { ...stats },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of subscribers) {
      fn(snap);
    }
  }

  function deployCamp(kit, pos) {
    if (!isSafeKey(kit) || !Object.hasOwn(CAMP_KITS, kit)) {
      return { ok: false, reason: 'invalid_kit' };
    }
    const posCheck = validatePosition(pos, defaultPlanet);
    if (!posCheck.ok) return posCheck;

    const now = resolveNow();
    if (now === null) return { ok: false, reason: 'invalid_time' };
    currentNowMs = Math.max(currentNowMs, now);
    expireIfDue(currentNowMs);

    if (activeCamp) {
      return { ok: false, reason: 'camp_already_deployed' };
    }

    const kitSpec = CAMP_KITS[kit];
    campSeq += 1;
    const campId = `camp-${campSeq}`;
    activeCamp = {
      id: campId,
      kit,
      position: {
        x: posCheck.position.x,
        y: posCheck.position.y,
        z: posCheck.position.z,
        planet: posCheck.position.planet,
      },
      deployedAtMs: currentNowMs,
      expiresAtMs: currentNowMs + kitSpec.durationMs,
    };
    activeVisitors = new Map();
    lifetimeVisitorIds = new Set();
    moduleState = new Map();
    for (const modKey of CAMP_MODULE_KEYS) {
      moduleState.set(modKey, false);
    }
    stats.campsDeployed += 1;
    notify();
    return {
      ok: true,
      campId,
      kit,
      objectTag: BUIO_TAG,
      expiresAtMs: activeCamp.expiresAtMs,
      durationMs: kitSpec.durationMs,
    };
  }

  function disbandCamp() {
    const now = resolveNow();
    if (now === null) return { ok: false, reason: 'invalid_time' };
    currentNowMs = Math.max(currentNowMs, now);
    if (expireIfDue(currentNowMs)) {
      notify();
      return { ok: false, reason: 'camp_expired' };
    }
    if (!activeCamp) {
      return { ok: false, reason: 'no_active_camp' };
    }
    const summary = finalizeCamp('disbanded', currentNowMs);
    notify();
    return { ok: true, summary: deepFreeze({ ...summary, position: { ...summary.position } }) };
  }

  function addVisitor(id) {
    if (!isSafeKey(id)) {
      return { ok: false, reason: 'invalid_visitor_id' };
    }
    const now = resolveNow();
    if (now === null) return { ok: false, reason: 'invalid_time' };
    currentNowMs = Math.max(currentNowMs, now);
    if (expireIfDue(currentNowMs)) {
      notify();
      return { ok: false, reason: 'camp_expired' };
    }
    if (!activeCamp) {
      return { ok: false, reason: 'no_active_camp' };
    }
    if (activeVisitors.has(id)) {
      return {
        ok: true,
        duplicate: true,
        visitorId: id,
        visitorCount: activeVisitors.size,
        lifetimeVisitors: lifetimeVisitorIds.size,
        totalXp: computeCampXp(),
      };
    }
    const kitSpec = CAMP_KITS[activeCamp.kit];
    const effectiveMax = Math.min(kitSpec.maxVisitors, maxVisitorsCap);
    if (activeVisitors.size >= effectiveMax) {
      return { ok: false, reason: 'camp_full' };
    }
    activeVisitors.set(id, { id, joinedAtMs: currentNowMs });
    lifetimeVisitorIds.add(id);
    const totalXp = computeCampXp();
    notify();
    return {
      ok: true,
      duplicate: false,
      visitorId: id,
      visitorCount: activeVisitors.size,
      lifetimeVisitors: lifetimeVisitorIds.size,
      totalXp,
    };
  }

  function removeVisitor(id) {
    if (!isSafeKey(id)) {
      return { ok: false, reason: 'invalid_visitor_id' };
    }
    const now = resolveNow();
    if (now === null) return { ok: false, reason: 'invalid_time' };
    currentNowMs = Math.max(currentNowMs, now);
    if (expireIfDue(currentNowMs)) {
      notify();
      return { ok: false, reason: 'camp_expired' };
    }
    if (!activeCamp) {
      return { ok: false, reason: 'no_active_camp' };
    }
    if (!activeVisitors.delete(id)) {
      return { ok: false, reason: 'visitor_not_found' };
    }
    const totalXp = computeCampXp();
    notify();
    return {
      ok: true,
      visitorId: id,
      visitorCount: activeVisitors.size,
      lifetimeVisitors: lifetimeVisitorIds.size,
      totalXp,
    };
  }

  function toggleModule(modName, on) {
    if (!isSafeKey(modName) || !Object.hasOwn(CAMP_MODULES, modName)) {
      return { ok: false, reason: 'invalid_module' };
    }
    if (typeof on !== 'boolean') {
      return { ok: false, reason: 'invalid_toggle' };
    }
    const now = resolveNow();
    if (now === null) return { ok: false, reason: 'invalid_time' };
    currentNowMs = Math.max(currentNowMs, now);
    if (expireIfDue(currentNowMs)) {
      notify();
      return { ok: false, reason: 'camp_expired' };
    }
    if (!activeCamp) {
      return { ok: false, reason: 'no_active_camp' };
    }
    const kitSpec = CAMP_KITS[activeCamp.kit];
    if (!kitSpec.allowedModules.includes(modName)) {
      return { ok: false, reason: 'module_not_supported' };
    }
    moduleState.set(modName, on);
    const bonuses = computeBonuses();
    notify();
    return {
      ok: true,
      module: modName,
      active: on,
      bonuses: deepFreeze({ ...bonuses }),
      totalXp: computeCampXp(),
    };
  }

  function scanArea(pos, skillLevel) {
    const posCheck = validatePosition(pos, activeCamp?.position.planet ?? defaultPlanet);
    if (!posCheck.ok) return posCheck;
    if (!isFiniteNumber(skillLevel)) {
      return { ok: false, reason: 'invalid_skill' };
    }
    const now = resolveNow();
    if (now === null) return { ok: false, reason: 'invalid_time' };
    currentNowMs = Math.max(currentNowMs, now);
    expireIfDue(currentNowMs);

    const clampedSkill = clampNum(skillLevel, 0, SCOUT_CAMP_LIMITS.maxSkillLevel);
    currentSkillLevel = clampedSkill;
    const scanRange = Math.round(
      SCOUT_CAMP_LIMITS.minScanRange +
        (clampedSkill / SCOUT_CAMP_LIMITS.maxSkillLevel) *
          (SCOUT_CAMP_LIMITS.maxScanRange - SCOUT_CAMP_LIMITS.minScanRange),
    );
    const kitSpec = activeCamp ? CAMP_KITS[activeCamp.kit] : null;
    const masking = computeMaskingStatus(clampedSkill, kitSpec);

    const contacts = [];
    for (const mob of wildlife) {
      if (mob.planet !== posCheck.position.planet) continue;
      const bearing = computeBearing(posCheck.position, mob);
      if (bearing.distance2d <= scanRange) {
        contacts.push({
          id: mob.id,
          name: mob.name,
          species: mob.species,
          threat: mob.threat,
          harvestable: mob.harvestable,
          x: mob.x,
          y: mob.y,
          z: mob.z,
          distance2d: bearing.distance2d,
          bearingDeg: bearing.bearingDeg,
          cardinal: bearing.cardinal,
          maskedFromTarget: masking.scentMaskPct >= mob.awareness,
        });
      }
    }

    contacts.sort((a, b) => a.distance2d - b.distance2d || a.id.localeCompare(b.id));
    const cappedContacts = contacts.slice(0, SCOUT_CAMP_LIMITS.maxScanResults);

    scanSeq += 1;
    const scan = {
      id: `scan-${scanSeq}`,
      atMs: currentNowMs,
      planet: posCheck.position.planet,
      position: {
        x: posCheck.position.x,
        y: posCheck.position.y,
        z: posCheck.position.z,
        planet: posCheck.position.planet,
      },
      skillLevel: clampedSkill,
      range: scanRange,
      masking: { ...masking },
      contacts: cappedContacts,
      contactCount: cappedContacts.length,
    };

    scanHistory.unshift(scan);
    if (scanHistory.length > maxScanHistory) {
      scanHistory.length = maxScanHistory;
    }
    stats.totalScans += 1;
    notify();
    return {
      ok: true,
      scan: deepFreeze({
        ...scan,
        position: { ...scan.position },
        masking: { ...scan.masking },
        contacts: scan.contacts.map((c) => ({ ...c })),
      }),
    };
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs) || nowMs < 0) {
      return { ok: false, reason: 'invalid_time' };
    }
    if (nowMs > currentNowMs) {
      currentNowMs = nowMs;
    }
    const hadCamp = activeCamp !== null;
    const expired = expireIfDue(currentNowMs);
    const remainingMs = activeCamp ? Math.max(0, activeCamp.expiresAtMs - currentNowMs) : 0;
    if (expired || hadCamp) {
      notify();
    }
    return { ok: true, nowMs: currentNowMs, expired, remainingMs };
  }

  function getSnapshot(nowMs) {
    if (nowMs !== undefined && (!isFiniteNumber(nowMs) || nowMs < 0)) {
      return buildSnapshot(currentNowMs);
    }
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a callback function');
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
    currentNowMs = initialClock();
    campSeq = 0;
    scanSeq = 0;
    activeCamp = null;
    activeVisitors = new Map();
    lifetimeVisitorIds = new Set();
    moduleState = new Map();
    scanHistory = [];
    lastCampSummary = null;
    currentSkillLevel = defaultSkillLevel;
    stats = {
      campsDeployed: 0,
      campsExpired: 0,
      campsDisbanded: 0,
      totalScans: 0,
      lifetimeXp: 0,
    };
    notify();
  }

  return Object.freeze({
    deployCamp,
    disbandCamp,
    addVisitor,
    removeVisitor,
    toggleModule,
    scanArea,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

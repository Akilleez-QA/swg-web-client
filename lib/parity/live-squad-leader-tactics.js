// Live Squad Leader Passive/Active Group Tactics Aura Planner runtime.
// Reuses canonical lib/parity/ exports:
//   - ui-mediators-wave2.js (GroupPartyModel, SWG_GROUP_LIMITS)
//   - combat-state-rules.js (ATTRIBUTES, CREATURE_STATES, HAM_POOL_INDICES, POSTURES, computeHamPoolState, getPostureName)
//   - ui-mediators.js       (BuffDisplayModel, HudCooldownTracker, SAFE_KEY_RE, sanitizeMacroText)
//   - index.js              (PARITY_OBJECT_TAGS, getParityCoverageSummary)
//
// Pure browser ES module (SWG Source / swg-source):
//   - Zero Node built-in imports, zero DOM globals
//   - Deterministic injectable opts.clock / opts.initialNowMs (starts at 0)
//   - Monotonic tick(nowMs) driving HAM drain, cooldowns, and active command expiry

import { GroupPartyModel, SWG_GROUP_LIMITS } from './ui-mediators-wave2.js';
import {
  ATTRIBUTES,
  CREATURE_STATES,
  HAM_POOL_INDICES,
  POSTURES,
  computeHamPoolState,
  getPostureName,
} from './combat-state-rules.js';
import {
  BuffDisplayModel,
  HudCooldownTracker,
  SAFE_KEY_RE,
  sanitizeMacroText,
} from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const SQUAD_LEADER_RANK_LABELS = Object.freeze([
  'Novice',
  'Mobility',
  'Strategy',
  'Leadership',
  'Master',
]);

export const SQUAD_LEADER_POOL_INDICES = Object.freeze({
  health: HAM_POOL_INDICES[0],
  action: HAM_POOL_INDICES[1],
  mind: HAM_POOL_INDICES[2],
});

export const SQUAD_LEADER_LIMITS = Object.freeze({
  minRank: 0,
  maxRank: 4,
  defaultRank: 0,
  maxGroupSize: SWG_GROUP_LIMITS.maxSize,
  baseAuraRangeM: 48,
  rangePerRankM: 8,
  minAuraRangeM: 16,
  maxDistanceM: 256,
  falloffStartRatio: 0.5,
  minPoolValue: 1,
  maxPoolValue: 100_000,
  defaultHealthPool: 1_000,
  defaultActionPool: 1_000,
  defaultMindPool: 1_000,
  maxRegenPerSec: 1_000,
  maxLogEntries: 64,
  maxSubscribers: 64,
  maxNameLength: 48,
  maxProfessionLength: 32,
  maxLabelLength: 64,
  maxTimestampMs: 1e15,
});

export const SQUAD_LEADER_COMMANDS = Object.freeze({
  rally: Object.freeze({
    id: 'rally',
    label: 'Rally',
    minRank: 0,
    durationMs: 20_000,
    cooldownMs: 45_000,
    actionCost: 60,
    mindCost: 140,
    defenseBonus: 12,
    rangedAccuracyBonus: 4,
    terrainBonus: 0,
    creatureState: CREATURE_STATES.Rallied,
    description: 'Inspires group morale and defensive resolve.',
  }),
  retreat: Object.freeze({
    id: 'retreat',
    label: 'Retreat',
    minRank: 0,
    durationMs: 15_000,
    cooldownMs: 40_000,
    actionCost: 120,
    mindCost: 60,
    defenseBonus: 18,
    rangedAccuracyBonus: -6,
    terrainBonus: 10,
    creatureState: CREATURE_STATES.CombatAttitudeEvasive,
    description: 'Disengage order boosting evasion and terrain negotiation.',
  }),
  steady_aim: Object.freeze({
    id: 'steady_aim',
    label: 'Steady Aim',
    minRank: 1,
    durationMs: 25_000,
    cooldownMs: 35_000,
    actionCost: 80,
    mindCost: 120,
    defenseBonus: 0,
    rangedAccuracyBonus: 18,
    terrainBonus: 0,
    creatureState: CREATURE_STATES.Aiming,
    description: 'Focuses group fire for increased ranged accuracy.',
  }),
  volley_fire: Object.freeze({
    id: 'volley_fire',
    label: 'Volley Fire',
    minRank: 2,
    durationMs: 18_000,
    cooldownMs: 50_000,
    actionCost: 150,
    mindCost: 110,
    defenseBonus: -4,
    rangedAccuracyBonus: 24,
    terrainBonus: 0,
    creatureState: CREATURE_STATES.CombatAttitudeAggressive,
    description: 'Synchronized barrage raising ranged accuracy at slight defense cost.',
  }),
  boost_morale: Object.freeze({
    id: 'boost_morale',
    label: 'Boost Morale',
    minRank: 3,
    durationMs: 30_000,
    cooldownMs: 60_000,
    actionCost: 50,
    mindCost: 180,
    defenseBonus: 15,
    rangedAccuracyBonus: 10,
    terrainBonus: 6,
    creatureState: CREATURE_STATES.Rallied,
    description: 'Sustained morale surge bolstering defense, aim, and terrain footing.',
  }),
  form_up: Object.freeze({
    id: 'form_up',
    label: 'Form Up',
    minRank: 4,
    durationMs: 25_000,
    cooldownMs: 55_000,
    actionCost: 110,
    mindCost: 130,
    defenseBonus: 22,
    rangedAccuracyBonus: 12,
    terrainBonus: 8,
    creatureState: CREATURE_STATES.Cover,
    description: 'Tightens squad formation for maximum mutual defense and coordination.',
  }),
});

export const SQUAD_LEADER_COMMAND_IDS = Object.freeze(Object.keys(SQUAD_LEADER_COMMANDS));

export const SQUAD_LEADER_FORMATIONS = Object.freeze({
  wedge: Object.freeze({
    id: 'wedge',
    label: 'Wedge',
    defenseMod: 4,
    rangedAccuracyMod: 8,
    rangeMod: 0,
    terrainMod: 0,
  }),
  line: Object.freeze({
    id: 'line',
    label: 'Line',
    defenseMod: 2,
    rangedAccuracyMod: 12,
    rangeMod: 4,
    terrainMod: -2,
  }),
  circle: Object.freeze({
    id: 'circle',
    label: 'Defensive Circle',
    defenseMod: 14,
    rangedAccuracyMod: 0,
    rangeMod: -4,
    terrainMod: 0,
  }),
  skirmish: Object.freeze({
    id: 'skirmish',
    label: 'Skirmish',
    defenseMod: 6,
    rangedAccuracyMod: 6,
    rangeMod: 12,
    terrainMod: 8,
  }),
  column: Object.freeze({
    id: 'column',
    label: 'Column',
    defenseMod: 0,
    rangedAccuracyMod: 2,
    rangeMod: 6,
    terrainMod: 14,
  }),
});

export const SQUAD_LEADER_FORMATION_IDS = Object.freeze(Object.keys(SQUAD_LEADER_FORMATIONS));

export const SQUAD_LEADER_TERRAIN_TYPES = Object.freeze({
  plains: Object.freeze({
    id: 'plains',
    label: 'Plains',
    basePenalty: 0,
    defenseBonus: 0,
    rangedAccuracyBonus: 4,
  }),
  desert: Object.freeze({
    id: 'desert',
    label: 'Desert',
    basePenalty: 12,
    defenseBonus: 2,
    rangedAccuracyBonus: 2,
  }),
  forest: Object.freeze({
    id: 'forest',
    label: 'Forest',
    basePenalty: 18,
    defenseBonus: 10,
    rangedAccuracyBonus: -4,
  }),
  mountain: Object.freeze({
    id: 'mountain',
    label: 'Mountain',
    basePenalty: 25,
    defenseBonus: 14,
    rangedAccuracyBonus: -2,
  }),
  swamp: Object.freeze({
    id: 'swamp',
    label: 'Swamp',
    basePenalty: 28,
    defenseBonus: 6,
    rangedAccuracyBonus: -6,
  }),
  urban: Object.freeze({
    id: 'urban',
    label: 'Urban',
    basePenalty: 8,
    defenseBonus: 12,
    rangedAccuracyBonus: 2,
  }),
  water: Object.freeze({
    id: 'water',
    label: 'Water',
    basePenalty: 32,
    defenseBonus: -4,
    rangedAccuracyBonus: -8,
  }),
});

export const SQUAD_LEADER_TERRAIN_IDS = Object.freeze(Object.keys(SQUAD_LEADER_TERRAIN_TYPES));

export const SQUAD_LEADER_AURAS = Object.freeze({
  terrain_negotiation: Object.freeze({
    id: 'terrain_negotiation',
    label: 'Terrain Negotiation',
    minRank: 0,
    mindDrainPerSec: 0,
    actionDrainPerSec: 0,
    defenseBonus: 0,
    rangedAccuracyBonus: 0,
    terrainBonus: 10,
  }),
  steady_stance: Object.freeze({
    id: 'steady_stance',
    label: 'Steady Stance',
    minRank: 1,
    mindDrainPerSec: 2,
    actionDrainPerSec: 4,
    defenseBonus: 6,
    rangedAccuracyBonus: 4,
    terrainBonus: 0,
  }),
  defensive_cover: Object.freeze({
    id: 'defensive_cover',
    label: 'Defensive Cover',
    minRank: 2,
    mindDrainPerSec: 3,
    actionDrainPerSec: 5,
    defenseBonus: 12,
    rangedAccuracyBonus: 0,
    terrainBonus: 0,
  }),
  ranged_discipline: Object.freeze({
    id: 'ranged_discipline',
    label: 'Ranged Discipline',
    minRank: 3,
    mindDrainPerSec: 5,
    actionDrainPerSec: 3,
    defenseBonus: 0,
    rangedAccuracyBonus: 14,
    terrainBonus: 0,
  }),
  tactical_command: Object.freeze({
    id: 'tactical_command',
    label: 'Tactical Command',
    minRank: 4,
    mindDrainPerSec: 6,
    actionDrainPerSec: 6,
    defenseBonus: 8,
    rangedAccuracyBonus: 10,
    terrainBonus: 8,
  }),
});

export const SQUAD_LEADER_AURA_IDS = Object.freeze(Object.keys(SQUAD_LEADER_AURAS));

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const PARITY_METADATA = Object.freeze({
  maxGroupSize: SWG_GROUP_LIMITS.maxSize,
  grupSupported: PARITY_OBJECT_TAGS.includes('PURG'),
  creoSupported: PARITY_OBJECT_TAGS.includes('OERC'),
  coverage: getParityCoverageSummary(),
  attributes: Object.freeze({
    health: ATTRIBUTES.Health,
    action: ATTRIBUTES.Action,
    mind: ATTRIBUTES.Mind,
  }),
});

function round4(value) {
  return Math.round(value * 10_000) / 10_000;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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

function isForbiddenKey(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return (
    !trimmed ||
    FORBIDDEN_KEYS.has(value) ||
    FORBIDDEN_KEYS.has(trimmed) ||
    FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function normalizeSafeKey(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeCatalogId(value, catalog) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (isForbiddenKey(trimmed)) return null;
  return Object.hasOwn(catalog, trimmed) ? trimmed : null;
}

function sanitizeText(value, fallback, maxLength = SQUAD_LEADER_LIMITS.maxLabelLength) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  const raw = sanitizeMacroText(String(value), maxLength);
  const cleaned = raw.replace(CONTROL_AND_BIDI_RE, '').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function makePoolState(rawCurrent, rawMax, rawWounds, fallbackMax) {
  const max = isFiniteNumber(rawMax)
    ? clamp(Math.floor(rawMax), SQUAD_LEADER_LIMITS.minPoolValue, SQUAD_LEADER_LIMITS.maxPoolValue)
    : fallbackMax;
  const wounds = isFiniteNumber(rawWounds) ? clamp(rawWounds, 0, max) : 0;
  const effectiveMax = Math.max(0, max - wounds);
  const current = isFiniteNumber(rawCurrent) ? clamp(rawCurrent, 0, effectiveMax) : effectiveMax;
  return { current, max, wounds };
}

function computeAttenuation(distanceM, falloffStartM, effectiveAuraRangeM, online) {
  if (!online) return 0;
  if (!isFiniteNumber(distanceM) || distanceM < 0) return 0;
  if (effectiveAuraRangeM <= 0 || distanceM >= effectiveAuraRangeM) return 0;
  if (distanceM <= falloffStartM) return 1;
  const span = effectiveAuraRangeM - falloffStartM;
  if (span <= 0) return 0;
  return round4(clamp((effectiveAuraRangeM - distanceM) / span, 0, 1));
}

function isValidPosture(value) {
  return Number.isInteger(value) && value >= 0 && value < POSTURES.NumberOfPostures;
}

export function createSquadLeaderTacticsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const externalClock = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs =
    isFiniteNumber(options.initialNowMs) && options.initialNowMs >= 0
      ? clamp(options.initialNowMs, 0, SQUAD_LEADER_LIMITS.maxTimestampMs)
      : 0;
  const maxLogEntries = isFiniteNumber(options.maxLogEntries)
    ? clamp(Math.floor(options.maxLogEntries), 1, 256)
    : SQUAD_LEADER_LIMITS.maxLogEntries;
  const maxSubscribers = isFiniteNumber(options.maxSubscribers)
    ? clamp(Math.floor(options.maxSubscribers), 1, 128)
    : SQUAD_LEADER_LIMITS.maxSubscribers;
  const baseAuraRangeOverride = isFiniteNumber(options.maxAuraRangeM)
    ? clamp(options.maxAuraRangeM, SQUAD_LEADER_LIMITS.minAuraRangeM, SQUAD_LEADER_LIMITS.maxDistanceM)
    : null;
  const actionRegenPerSec = isFiniteNumber(options.actionRegenPerSec)
    ? clamp(options.actionRegenPerSec, 0, SQUAD_LEADER_LIMITS.maxRegenPerSec)
    : 0;
  const mindRegenPerSec = isFiniteNumber(options.mindRegenPerSec)
    ? clamp(options.mindRegenPerSec, 0, SQUAD_LEADER_LIMITS.maxRegenPerSec)
    : 0;
  const preferredLeaderKey = normalizeSafeKey(options.leaderKey) ?? null;

  const initialRank =
    typeof options.rank === 'number' &&
    Number.isInteger(options.rank) &&
    options.rank >= SQUAD_LEADER_LIMITS.minRank &&
    options.rank <= SQUAD_LEADER_LIMITS.maxRank
      ? options.rank
      : SQUAD_LEADER_LIMITS.defaultRank;
  const initialFormation =
    normalizeCatalogId(options.formation, SQUAD_LEADER_FORMATIONS) ?? 'wedge';
  const initialTerrain =
    normalizeCatalogId(options.terrainType, SQUAD_LEADER_TERRAIN_TYPES) ?? 'plains';

  const initialPools = {
    health: makePoolState(
      options.healthCurrent,
      options.healthMax,
      options.healthWounds,
      SQUAD_LEADER_LIMITS.defaultHealthPool,
    ),
    action: makePoolState(
      options.actionCurrent,
      options.actionMax,
      options.actionWounds,
      SQUAD_LEADER_LIMITS.defaultActionPool,
    ),
    mind: makePoolState(
      options.mindCurrent,
      options.mindMax,
      options.mindWounds,
      SQUAD_LEADER_LIMITS.defaultMindPool,
    ),
  };

  let nowMs = initialNowMs;
  const readInternalClock = () => nowMs;

  let groupModel = new GroupPartyModel({ clock: readInternalClock });
  const cooldownTracker = new HudCooldownTracker({ maxEntries: 64, clock: readInternalClock });
  const buffModel = new BuffDisplayModel({
    maxBuffs: 16,
    maxDebuffs: 4,
    maxStates: 16,
    maxTotal: 36,
    clock: readInternalClock,
  });

  let rank = initialRank;
  let formation = initialFormation;
  let terrainType = initialTerrain;
  let pools = {
    health: { ...initialPools.health },
    action: { ...initialPools.action },
    mind: { ...initialPools.mind },
  };
  let logSeq = 0;
  const enabledAuras = new Set(['terrain_negotiation']);
  const activeCommands = new Map();
  const memberMeta = new Map();
  const commandLog = [];
  const subscribers = new Set();

  function syncAuraBuff(auraId, isEnabled) {
    const buffId = `aura:${auraId}`;
    if (!isEnabled) {
      buffModel.remove(buffId);
      return;
    }
    const spec = SQUAD_LEADER_AURAS[auraId];
    buffModel.upsert(
      {
        id: buffId,
        name: spec.label,
        group: 'squad_aura',
        kind: 'buff',
        stacks: 1,
        priority: 10 + spec.minRank,
        appliedAtMs: nowMs,
        expiresAtMs: null,
        visible: true,
      },
      { now: nowMs },
    );
  }

  function syncCommandBuff(commandId, entry) {
    const buffId = `cmd:${commandId}`;
    if (!entry) {
      buffModel.remove(buffId);
      return;
    }
    const spec = SQUAD_LEADER_COMMANDS[commandId];
    buffModel.upsert(
      {
        id: buffId,
        name: spec.label,
        group: 'squad_command',
        kind: 'buff',
        stacks: 1,
        priority: 30 + spec.minRank,
        appliedAtMs: entry.startedAtMs,
        expiresAtMs: entry.expiresAtMs,
        visible: true,
      },
      { now: nowMs },
    );
  }

  syncAuraBuff('terrain_negotiation', true);

  function pushLog(type, detail, meta = {}) {
    logSeq += 1;
    const entry = {
      seq: logSeq,
      atMs: nowMs,
      type: sanitizeText(type, 'event', 32),
      detail: sanitizeText(detail, '', 160),
      commandId: meta.commandId ?? null,
      auraId: meta.auraId ?? null,
      affectedMembers: isFiniteNumber(meta.affectedMembers) ? Math.max(0, Math.floor(meta.affectedMembers)) : null,
    };
    commandLog.unshift(entry);
    while (commandLog.length > maxLogEntries) {
      commandLog.pop();
    }
    return entry;
  }

  function computeRangeWindow() {
    const formSpec = SQUAD_LEADER_FORMATIONS[formation];
    const base = baseAuraRangeOverride !== null
      ? baseAuraRangeOverride
      : SQUAD_LEADER_LIMITS.baseAuraRangeM + rank * SQUAD_LEADER_LIMITS.rangePerRankM;
    const effectiveAuraRangeM = round4(
      clamp(base + formSpec.rangeMod, SQUAD_LEADER_LIMITS.minAuraRangeM, SQUAD_LEADER_LIMITS.maxDistanceM),
    );
    const falloffStartM = round4(effectiveAuraRangeM * SQUAD_LEADER_LIMITS.falloffStartRatio);
    return { effectiveAuraRangeM, falloffStartM };
  }

  function computeBonuses() {
    const formSpec = SQUAD_LEADER_FORMATIONS[formation];
    const terrainSpec = SQUAD_LEADER_TERRAIN_TYPES[terrainType];

    const passiveDefense = round4(2 + rank * 3 + formSpec.defenseMod + terrainSpec.defenseBonus);
    const passiveRanged = round4(2 + rank * 3 + formSpec.rangedAccuracyMod + terrainSpec.rangedAccuracyBonus);
    const passiveTerrain = round4(4 + rank * 4 + formSpec.terrainMod);

    let auraDefense = 0;
    let auraRanged = 0;
    let auraTerrain = 0;
    let actionDrainPerSec = 0;
    let mindDrainPerSec = 0;

    for (let i = 0; i < SQUAD_LEADER_AURA_IDS.length; i += 1) {
      const auraId = SQUAD_LEADER_AURA_IDS[i];
      if (!enabledAuras.has(auraId)) continue;
      const spec = SQUAD_LEADER_AURAS[auraId];
      auraDefense += spec.defenseBonus;
      auraRanged += spec.rangedAccuracyBonus;
      auraTerrain += spec.terrainBonus;
      actionDrainPerSec += spec.actionDrainPerSec;
      mindDrainPerSec += spec.mindDrainPerSec;
    }

    let activeDefense = 0;
    let activeRanged = 0;
    let activeTerrain = 0;

    for (const [commandId, entry] of activeCommands) {
      if (nowMs >= entry.expiresAtMs) continue;
      const spec = SQUAD_LEADER_COMMANDS[commandId];
      activeDefense += spec.defenseBonus;
      activeRanged += spec.rangedAccuracyBonus;
      activeTerrain += spec.terrainBonus;
    }

    const totalPassiveDefense = round4(passiveDefense + auraDefense);
    const totalPassiveRanged = round4(passiveRanged + auraRanged);
    const totalPassiveTerrain = round4(passiveTerrain + auraTerrain);

    const totalDefense = round4(totalPassiveDefense + activeDefense);
    const totalRanged = round4(totalPassiveRanged + activeRanged);
    const totalTerrain = round4(totalPassiveTerrain + activeTerrain);

    const passiveNetTerrainPenalty = Math.max(0, round4(terrainSpec.basePenalty - totalPassiveTerrain));
    const netTerrainPenalty = Math.max(0, round4(terrainSpec.basePenalty - totalTerrain));

    return {
      passive: {
        defense: totalPassiveDefense,
        rangedAccuracy: totalPassiveRanged,
        terrainNegotiation: totalPassiveTerrain,
        netTerrainPenalty: passiveNetTerrainPenalty,
      },
      active: {
        defense: round4(activeDefense),
        rangedAccuracy: round4(activeRanged),
        terrainNegotiation: round4(activeTerrain),
      },
      total: {
        defense: totalDefense,
        rangedAccuracy: totalRanged,
        terrainNegotiation: totalTerrain,
        netTerrainPenalty,
      },
      drainPerSec: {
        action: round4(actionDrainPerSec),
        mind: round4(mindDrainPerSec),
      },
    };
  }

  function buildSnapshot() {
    const { effectiveAuraRangeM, falloffStartM } = computeRangeWindow();
    const bonuses = computeBonuses();
    const formSpec = SQUAD_LEADER_FORMATIONS[formation];
    const terrainSpec = SQUAD_LEADER_TERRAIN_TYPES[terrainType];

    const healthState = computeHamPoolState(pools.health.current, pools.health.max, pools.health.wounds);
    const actionState = computeHamPoolState(pools.action.current, pools.action.max, pools.action.wounds);
    const mindState = computeHamPoolState(pools.mind.current, pools.mind.max, pools.mind.wounds);

    const auras = SQUAD_LEADER_AURA_IDS.map((auraId) => {
      const spec = SQUAD_LEADER_AURAS[auraId];
      return {
        id: spec.id,
        label: spec.label,
        minRank: spec.minRank,
        unlocked: rank >= spec.minRank,
        enabled: enabledAuras.has(auraId),
        mindDrainPerSec: spec.mindDrainPerSec,
        actionDrainPerSec: spec.actionDrainPerSec,
        defenseBonus: spec.defenseBonus,
        rangedAccuracyBonus: spec.rangedAccuracyBonus,
        terrainBonus: spec.terrainBonus,
      };
    });

    const commands = [];
    const activeCommandList = [];

    for (let i = 0; i < SQUAD_LEADER_COMMAND_IDS.length; i += 1) {
      const commandId = SQUAD_LEADER_COMMAND_IDS[i];
      const spec = SQUAD_LEADER_COMMANDS[commandId];
      const activeEntry = activeCommands.get(commandId) ?? null;
      const active = activeEntry !== null && activeEntry.expiresAtMs > nowMs;
      const remainingMs = active ? Math.max(0, round4(activeEntry.expiresAtMs - nowMs)) : 0;
      const cdState = cooldownTracker.getEffectiveState(commandId, {
        includeGlobal: false,
        now: nowMs,
      });

      const cmdView = {
        id: spec.id,
        label: spec.label,
        description: spec.description,
        minRank: spec.minRank,
        unlocked: rank >= spec.minRank,
        active,
        remainingMs,
        durationMs: spec.durationMs,
        cooldownMs: spec.cooldownMs,
        cooldownRemainingMs: cdState.active ? Math.max(0, round4(cdState.remainingMs)) : 0,
        ready: rank >= spec.minRank && cdState.ready,
        actionCost: spec.actionCost,
        mindCost: spec.mindCost,
        defenseBonus: spec.defenseBonus,
        rangedAccuracyBonus: spec.rangedAccuracyBonus,
        terrainBonus: spec.terrainBonus,
        creatureState: spec.creatureState,
      };
      commands.push(cmdView);

      if (active) {
        activeCommandList.push({
          id: spec.id,
          label: spec.label,
          startedAtMs: activeEntry.startedAtMs,
          expiresAtMs: activeEntry.expiresAtMs,
          durationMs: activeEntry.durationMs,
          remainingMs,
          defenseBonus: spec.defenseBonus,
          rangedAccuracyBonus: spec.rangedAccuracyBonus,
          terrainBonus: spec.terrainBonus,
          creatureState: spec.creatureState,
        });
      }
    }

    const groupSnap = groupModel.getSnapshot({ now: nowMs });
    let inRangeCount = 0;
    let outOfRangeCount = 0;

    const members = groupSnap.members.map((gm) => {
      const meta = memberMeta.get(gm.key);
      const distanceM = meta ? meta.distanceM : 0;
      const online = meta ? meta.online : gm.online;
      const posture = meta ? meta.posture : POSTURES.Upright;
      const attenuation = computeAttenuation(distanceM, falloffStartM, effectiveAuraRangeM, online);
      const inRange = attenuation > 0;
      if (inRange) inRangeCount += 1;
      else outOfRangeCount += 1;

      return {
        key: gm.key,
        name: meta ? meta.name : gm.name,
        slot: gm.slot,
        level: meta ? meta.level : gm.level,
        profession: meta ? meta.profession : gm.profession,
        posture,
        postureName: getPostureName(posture) ?? 'upright',
        online,
        isLeader: gm.isLeader,
        distanceM,
        inRange,
        attenuation,
        effectiveDefenseBonus: round4(bonuses.total.defense * attenuation),
        effectiveRangedAccuracyBonus: round4(bonuses.total.rangedAccuracy * attenuation),
        effectiveTerrainBonus: round4(bonuses.total.terrainNegotiation * attenuation),
      };
    });

    const buffDisplay = buffModel.getDisplay({ now: nowMs });

    return deepFreeze({
      nowMs,
      rank,
      rankLabel: SQUAD_LEADER_RANK_LABELS[rank] ?? 'Novice',
      formation,
      formationLabel: formSpec.label,
      terrainType,
      terrainLabel: terrainSpec.label,
      terrainBasePenalty: terrainSpec.basePenalty,
      effectiveAuraRangeM,
      falloffStartM,
      leaderHam: {
        health: { ...healthState },
        action: { ...actionState },
        mind: { ...mindState },
      },
      passiveBonuses: bonuses.passive,
      activeBonuses: bonuses.active,
      totalBonuses: bonuses.total,
      drainPerSec: bonuses.drainPerSec,
      auras,
      commands,
      activeCommands: activeCommandList,
      group: {
        size: members.length,
        maxSize: SQUAD_LEADER_LIMITS.maxGroupSize,
        leaderKey: groupSnap.leaderKey,
        inRangeCount,
        outOfRangeCount,
        members,
      },
      buffs: buffDisplay.buffs.map((b) => ({
        id: b.id,
        name: b.name,
        group: b.group,
        remainingMs: b.remainingMs,
        blinking: b.blinking,
      })),
      commandLog: commandLog.map((e) => ({ ...e })),
      parity: PARITY_METADATA,
    });
  }

  function emit(snapshot) {
    if (subscribers.size === 0) return;
    const snap = snapshot ?? buildSnapshot();
    for (const listener of Array.from(subscribers)) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber exceptions so runtime stays deterministic.
      }
    }
  }

  function fail(code, error, extra = {}) {
    return deepFreeze({ ok: false, code, error, ...extra, snapshot: buildSnapshot() });
  }

  function ok(extra = {}) {
    const snapshot = buildSnapshot();
    emit(snapshot);
    return deepFreeze({ ok: true, ...extra, snapshot });
  }

  function countInRangeMembers() {
    const { effectiveAuraRangeM, falloffStartM } = computeRangeWindow();
    const groupSnap = groupModel.getSnapshot({ now: nowMs });
    let count = 0;
    for (let i = 0; i < groupSnap.members.length; i += 1) {
      const gm = groupSnap.members[i];
      const meta = memberMeta.get(gm.key);
      const distanceM = meta ? meta.distanceM : 0;
      const online = meta ? meta.online : gm.online;
      if (computeAttenuation(distanceM, falloffStartM, effectiveAuraRangeM, online) > 0) {
        count += 1;
      }
    }
    return count;
  }

  function setSquadLeaderRank(nextRank) {
    if (
      typeof nextRank !== 'number' ||
      !Number.isInteger(nextRank) ||
      nextRank < SQUAD_LEADER_LIMITS.minRank ||
      nextRank > SQUAD_LEADER_LIMITS.maxRank
    ) {
      return fail(
        'invalid_rank',
        `Squad Leader rank must be an integer between ${SQUAD_LEADER_LIMITS.minRank} and ${SQUAD_LEADER_LIMITS.maxRank}.`,
      );
    }
    rank = nextRank;
    const disabledAuras = [];
    for (const auraId of Array.from(enabledAuras)) {
      if (SQUAD_LEADER_AURAS[auraId].minRank > rank) {
        enabledAuras.delete(auraId);
        syncAuraBuff(auraId, false);
        disabledAuras.push(auraId);
      }
    }
    pushLog(
      'rank_change',
      `Rank set to ${SQUAD_LEADER_RANK_LABELS[rank]} (${rank})` +
        (disabledAuras.length ? `; disabled ${disabledAuras.join(', ')}` : ''),
    );
    return ok({ rank, rankLabel: SQUAD_LEADER_RANK_LABELS[rank], disabledAuras });
  }

  function syncMember(rawMember) {
    if (!isPlainObject(rawMember)) {
      return fail('invalid_member', 'Member payload must be a plain object.');
    }
    const key = normalizeSafeKey(rawMember.key);
    if (!key) {
      return fail('invalid_key', 'Invalid or forbidden member key.');
    }

    const rawDistance = rawMember.distanceM !== undefined ? rawMember.distanceM : 0;
    if (!isFiniteNumber(rawDistance) || rawDistance < 0) {
      return fail('invalid_distance', 'Member distanceM must be a non-negative finite number.');
    }
    const distanceM = round4(clamp(rawDistance, 0, SQUAD_LEADER_LIMITS.maxDistanceM));

    if (rawMember.level !== undefined && (!isFiniteNumber(rawMember.level) || rawMember.level < 1)) {
      return fail('invalid_level', 'Member level must be a finite number >= 1.');
    }
    const level = rawMember.level !== undefined ? clamp(Math.floor(rawMember.level), 1, 200) : 1;

    let posture = POSTURES.Upright;
    if (rawMember.posture !== undefined) {
      if (!isValidPosture(rawMember.posture)) {
        return fail('invalid_posture', 'Invalid creature posture value.');
      }
      posture = rawMember.posture;
    }

    const existing = memberMeta.get(key);
    const name = sanitizeText(
      rawMember.name !== undefined ? rawMember.name : existing ? existing.name : key,
      key,
      SQUAD_LEADER_LIMITS.maxNameLength,
    );
    const profession = sanitizeText(
      rawMember.profession !== undefined
        ? rawMember.profession
        : existing
          ? existing.profession
          : 'scout',
      'scout',
      SQUAD_LEADER_LIMITS.maxProfessionLength,
    );
    const online =
      rawMember.online !== undefined ? Boolean(rawMember.online) : existing ? existing.online : true;

    if (!existing) {
      const added = groupModel.addMember({ key, name, level, profession, online });
      if (!added.ok) {
        return fail(added.code, added.error);
      }
      if (rawMember.isLeader === true || (preferredLeaderKey && key === preferredLeaderKey)) {
        groupModel.setLeader(key);
      }
      pushLog('member_join', `${name} joined squad (${distanceM}m)`);
    } else if (rawMember.isLeader === true) {
      groupModel.setLeader(key);
    }

    memberMeta.set(key, {
      key,
      name,
      level,
      profession,
      online,
      distanceM,
      posture,
    });

    const { effectiveAuraRangeM, falloffStartM } = computeRangeWindow();
    const attenuation = computeAttenuation(distanceM, falloffStartM, effectiveAuraRangeM, online);

    return ok({
      member: {
        key,
        name,
        level,
        profession,
        online,
        distanceM,
        posture,
        inRange: attenuation > 0,
        attenuation,
      },
    });
  }

  function removeMember(rawKey) {
    const key = normalizeSafeKey(rawKey);
    if (!key) {
      return fail('invalid_key', 'Invalid or forbidden member key.');
    }
    const existing = memberMeta.get(key);
    const removed = groupModel.removeMember(key);
    if (!removed) {
      return fail('not_found', `Member "${key}" is not in the group.`);
    }
    memberMeta.delete(key);
    pushLog('member_leave', `${existing ? existing.name : key} left squad`);
    return ok({ removedKey: key });
  }

  function setFormation(rawFormation) {
    const formationId = normalizeCatalogId(rawFormation, SQUAD_LEADER_FORMATIONS);
    if (!formationId) {
      return fail('invalid_formation', 'Unsupported squad formation.');
    }
    formation = formationId;
    pushLog('formation', `Formation changed to ${SQUAD_LEADER_FORMATIONS[formationId].label}`);
    return ok({ formation: formationId });
  }

  function setTerrainType(rawTerrain) {
    const terrainId = normalizeCatalogId(rawTerrain, SQUAD_LEADER_TERRAIN_TYPES);
    if (!terrainId) {
      return fail('invalid_terrain', 'Unsupported terrain type.');
    }
    terrainType = terrainId;
    pushLog('terrain', `Terrain set to ${SQUAD_LEADER_TERRAIN_TYPES[terrainId].label}`);
    return ok({ terrainType: terrainId });
  }

  function toggleAura(rawAuraId, enabled) {
    const auraId = normalizeCatalogId(rawAuraId, SQUAD_LEADER_AURAS);
    if (!auraId) {
      return fail('invalid_aura', 'Unsupported squad leader aura.');
    }
    const spec = SQUAD_LEADER_AURAS[auraId];
    const targetEnabled = typeof enabled === 'boolean' ? enabled : !enabledAuras.has(auraId);

    if (targetEnabled) {
      if (rank < spec.minRank) {
        return fail(
          'insufficient_rank',
          `${spec.label} requires rank ${spec.minRank} (${SQUAD_LEADER_RANK_LABELS[spec.minRank]}).`,
        );
      }
      if (spec.actionDrainPerSec > 0) {
        const actionState = computeHamPoolState(
          pools.action.current,
          pools.action.max,
          pools.action.wounds,
        );
        if (actionState.incapacitated || actionState.clampedCurrent <= 0) {
          return fail('insufficient_ham', `${spec.label} requires available Action pool.`, {
            pool: 'action',
          });
        }
      }
      if (spec.mindDrainPerSec > 0) {
        const mindState = computeHamPoolState(
          pools.mind.current,
          pools.mind.max,
          pools.mind.wounds,
        );
        if (mindState.incapacitated || mindState.clampedCurrent <= 0) {
          return fail('insufficient_ham', `${spec.label} requires available Mind pool.`, {
            pool: 'mind',
          });
        }
      }
      enabledAuras.add(auraId);
      syncAuraBuff(auraId, true);
      pushLog('aura_on', `${spec.label} enabled`, { auraId });
    } else {
      enabledAuras.delete(auraId);
      syncAuraBuff(auraId, false);
      pushLog('aura_off', `${spec.label} disabled`, { auraId });
    }

    return ok({ auraId, enabled: targetEnabled });
  }

  function activateCommand(rawCommandId, cmdOpts = {}) {
    const commandId = normalizeCatalogId(rawCommandId, SQUAD_LEADER_COMMANDS);
    if (!commandId) {
      return fail('invalid_command', 'Unsupported squad leader command.');
    }
    const spec = SQUAD_LEADER_COMMANDS[commandId];

    if (isPlainObject(cmdOpts) && cmdOpts.nowMs !== undefined) {
      if (!isFiniteNumber(cmdOpts.nowMs) || cmdOpts.nowMs < 0) {
        return fail('invalid_time', 'Command nowMs must be a non-negative finite number.');
      }
      if (cmdOpts.nowMs > nowMs) {
        nowMs = Math.min(cmdOpts.nowMs, SQUAD_LEADER_LIMITS.maxTimestampMs);
      }
    }

    if (rank < spec.minRank) {
      return fail(
        'insufficient_rank',
        `${spec.label} requires rank ${spec.minRank} (${SQUAD_LEADER_RANK_LABELS[spec.minRank]}).`,
      );
    }

    const cdState = cooldownTracker.getEffectiveState(commandId, {
      includeGlobal: false,
      now: nowMs,
    });
    if (!cdState.ready) {
      return fail(
        'on_cooldown',
        `${spec.label} is on cooldown for ${round4(cdState.remainingMs)}ms.`,
        { remainingMs: round4(cdState.remainingMs) },
      );
    }

    const actionState = computeHamPoolState(
      pools.action.current,
      pools.action.max,
      pools.action.wounds,
    );
    if (actionState.clampedCurrent < spec.actionCost) {
      return fail(
        'insufficient_ham',
        `Not enough Action for ${spec.label} (need ${spec.actionCost}, have ${round4(actionState.clampedCurrent)}).`,
        { pool: 'action', required: spec.actionCost, available: round4(actionState.clampedCurrent) },
      );
    }

    const mindState = computeHamPoolState(pools.mind.current, pools.mind.max, pools.mind.wounds);
    if (mindState.clampedCurrent < spec.mindCost) {
      return fail(
        'insufficient_ham',
        `Not enough Mind for ${spec.label} (need ${spec.mindCost}, have ${round4(mindState.clampedCurrent)}).`,
        { pool: 'mind', required: spec.mindCost, available: round4(mindState.clampedCurrent) },
      );
    }

    pools.action.current = round4(Math.max(0, pools.action.current - spec.actionCost));
    pools.mind.current = round4(Math.max(0, pools.mind.current - spec.mindCost));

    const entry = {
      commandId,
      startedAtMs: nowMs,
      durationMs: spec.durationMs,
      expiresAtMs: nowMs + spec.durationMs,
    };
    activeCommands.set(commandId, entry);
    cooldownTracker.start(commandId, spec.cooldownMs, { now: nowMs });
    syncCommandBuff(commandId, entry);

    const affectedMembers = countInRangeMembers();
    pushLog(
      'command',
      `${spec.label} activated (${affectedMembers} in range, -${spec.actionCost} Act / -${spec.mindCost} Mind)`,
      { commandId, affectedMembers },
    );

    return ok({
      commandId,
      activatedAtMs: entry.startedAtMs,
      expiresAtMs: entry.expiresAtMs,
      cooldownMs: spec.cooldownMs,
      affectedMembers,
      costs: { action: spec.actionCost, mind: spec.mindCost },
    });
  }

  function tick(explicitNowMs) {
    let candidate = explicitNowMs;
    if (candidate === undefined) {
      if (externalClock) {
        candidate = externalClock();
      } else {
        candidate = nowMs;
      }
    }
    if (!isFiniteNumber(candidate) || candidate < 0) {
      return fail('invalid_time', 'tick(nowMs) requires a non-negative finite timestamp.');
    }
    const clampedTarget = Math.min(candidate, SQUAD_LEADER_LIMITS.maxTimestampMs);

    if (clampedTarget < nowMs) {
      return deepFreeze({
        ok: true,
        nowMs,
        dtMs: 0,
        clamped: true,
        hamDrained: { action: 0, mind: 0 },
        expiredCommands: [],
        disabledAuras: [],
        snapshot: buildSnapshot(),
      });
    }

    const dtMs = round4(clampedTarget - nowMs);
    const dtSec = dtMs / 1000;
    nowMs = clampedTarget;

    let actionDrainTotal = 0;
    let mindDrainTotal = 0;
    for (const auraId of enabledAuras) {
      const spec = SQUAD_LEADER_AURAS[auraId];
      actionDrainTotal += spec.actionDrainPerSec;
      mindDrainTotal += spec.mindDrainPerSec;
    }

    const actionDrained = dtSec > 0 ? round4(actionDrainTotal * dtSec) : 0;
    const mindDrained = dtSec > 0 ? round4(mindDrainTotal * dtSec) : 0;

    if (dtSec > 0) {
      const actionEffMax = Math.max(0, pools.action.max - pools.action.wounds);
      const mindEffMax = Math.max(0, pools.mind.max - pools.mind.wounds);
      const netAction = actionRegenPerSec * dtSec - actionDrained;
      const netMind = mindRegenPerSec * dtSec - mindDrained;
      pools.action.current = round4(clamp(pools.action.current + netAction, 0, actionEffMax));
      pools.mind.current = round4(clamp(pools.mind.current + netMind, 0, mindEffMax));
    }

    const disabledAuras = [];
    for (const auraId of Array.from(enabledAuras)) {
      const spec = SQUAD_LEADER_AURAS[auraId];
      const actionDepleted = spec.actionDrainPerSec > 0 && pools.action.current <= 0;
      const mindDepleted = spec.mindDrainPerSec > 0 && pools.mind.current <= 0;
      if (actionDepleted || mindDepleted) {
        enabledAuras.delete(auraId);
        syncAuraBuff(auraId, false);
        disabledAuras.push(auraId);
        pushLog('aura_depleted', `${spec.label} auto-disabled (HAM depleted)`, { auraId });
      }
    }

    const expiredCommands = [];
    for (const [commandId, entry] of activeCommands) {
      if (nowMs >= entry.expiresAtMs) {
        activeCommands.delete(commandId);
        syncCommandBuff(commandId, null);
        expiredCommands.push(commandId);
        pushLog('command_expired', `${SQUAD_LEADER_COMMANDS[commandId].label} expired`, {
          commandId,
        });
      }
    }

    cooldownTracker.prune(nowMs);
    buffModel.prune(nowMs);

    const snapshot = buildSnapshot();
    if (dtMs > 0 || expiredCommands.length > 0 || disabledAuras.length > 0) {
      emit(snapshot);
    }

    return deepFreeze({
      ok: true,
      nowMs,
      dtMs,
      clamped: false,
      hamDrained: { action: actionDrained, mind: mindDrained },
      expiredCommands,
      disabledAuras,
      snapshot,
    });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(listener)) {
      const oldest = subscribers.values().next().value;
      if (oldest !== undefined) subscribers.delete(oldest);
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset(resetOpts = {}) {
    const r = isPlainObject(resetOpts) ? resetOpts : {};
    nowMs =
      isFiniteNumber(r.initialNowMs) && r.initialNowMs >= 0
        ? clamp(r.initialNowMs, 0, SQUAD_LEADER_LIMITS.maxTimestampMs)
        : initialNowMs;
    rank =
      typeof r.rank === 'number' &&
      Number.isInteger(r.rank) &&
      r.rank >= SQUAD_LEADER_LIMITS.minRank &&
      r.rank <= SQUAD_LEADER_LIMITS.maxRank
        ? r.rank
        : initialRank;
    formation = normalizeCatalogId(r.formation, SQUAD_LEADER_FORMATIONS) ?? initialFormation;
    terrainType = normalizeCatalogId(r.terrainType, SQUAD_LEADER_TERRAIN_TYPES) ?? initialTerrain;

    pools = {
      health: { ...initialPools.health },
      action: { ...initialPools.action },
      mind: { ...initialPools.mind },
    };

    groupModel = new GroupPartyModel({ clock: readInternalClock });
    cooldownTracker.reset();
    buffModel.clear();
    activeCommands.clear();
    memberMeta.clear();
    commandLog.length = 0;
    logSeq = 0;
    enabledAuras.clear();
    enabledAuras.add('terrain_negotiation');
    syncAuraBuff('terrain_negotiation', true);

    return ok({ resetAtMs: nowMs });
  }

  return Object.freeze({
    setSquadLeaderRank,
    syncMember,
    removeMember,
    activateCommand,
    setFormation,
    setTerrainType,
    toggleAura,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

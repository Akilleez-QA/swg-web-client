// Live SWG Fishing Minigame, Cast Tension & Trophy Records runtime.
// Wired directly to existing SWG parity modules:
//   - SAFE_KEY_RE from ./ui-mediators.js
//   - SUI_COMMAND_TYPES, SuiPageRegistry, isWithinRange from ./sui-page-model.js
//   - getParityCoverageSummary, getParityWireOwner, PARITY_WIRE_MESSAGE_NAMES from ./index.js
//
// Pure, zero-host-path ESM — browser-safe, zero runtime randomness.
// Prototype-safe, non-finite guarded, bounded caps, deep-frozen snapshots.

import { SAFE_KEY_RE } from './ui-mediators.js';
import {
  SUI_COMMAND_TYPES,
  SuiPageRegistry,
  isWithinRange,
} from './sui-page-model.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  getParityCoverageSummary,
  getParityWireOwner,
} from './index.js';

export const FISHING_STATES = Object.freeze([
  'idle',
  'waiting',
  'nibble',
  'bite',
  'snagged',
  'caught',
  'lost',
]);

export const FISHING_ACTIONS = Object.freeze([
  'tug_up',
  'tug_left',
  'tug_right',
  'small_reel',
  'stop',
]);

const TUG_ACTIONS = Object.freeze(['tug_up', 'tug_left', 'tug_right']);

export const FISHING_LIMITS = Object.freeze({
  minTension: 0,
  maxTension: 100,
  lineBreakTension: 100,
  minReelProgress: 0,
  maxReelProgress: 100,
  minWaterQuality: 1,
  maxWaterQuality: 1000,
  defaultWaterQuality: 500,
  minItemQuality: 1,
  maxItemQuality: 1000,
  defaultSeed: 0x57474631,
  defaultWaitMs: 3000,
  minWaitMs: 1200,
  maxWaitMs: 8000,
  nibbleWindowMs: 5000,
  biteWindowMs: 12000,
  snagWindowMs: 8000,
  maxHistoryEntries: 32,
  maxSubscribers: 128,
  maxLabelLength: 64,
  maxPlanetLength: 32,
  maxTrophySpecies: 64,
  maxWrongNibbleActions: 3,
  suiPageId: 1042,
  suiMaxRange: 32,
});

export const FISHING_PLANETS = Object.freeze([
  'corellia',
  'dantooine',
  'dathomir',
  'endor',
  'lok',
  'naboo',
  'rori',
  'talus',
  'tatooine',
  'yavin4',
]);

const PLANET_SET = new Set(FISHING_PLANETS);
const ACTION_SET = new Set(FISHING_ACTIONS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/g;

export const FISHING_RODS = Object.freeze([
  Object.freeze({
    id: 'basic_pole',
    label: 'Basic Fishing Pole',
    quality: 150,
    tensionDampening: 2,
    biteBonus: 0,
    snagResist: 10,
  }),
  Object.freeze({
    id: 'fiberglass_rod',
    label: 'Fiberglass Rod',
    quality: 420,
    tensionDampening: 5,
    biteBonus: 12,
    snagResist: 25,
  }),
  Object.freeze({
    id: 'composite_rod',
    label: 'Composite Rod',
    quality: 720,
    tensionDampening: 8,
    biteBonus: 25,
    snagResist: 45,
  }),
  Object.freeze({
    id: 'master_angler_rod',
    label: 'Master Angler Rod',
    quality: 960,
    tensionDampening: 12,
    biteBonus: 40,
    snagResist: 70,
  }),
]);

export const FISHING_BAITS = Object.freeze([
  Object.freeze({
    id: 'chum',
    label: 'Fish Chum',
    quality: 180,
    attractionBonus: 8,
    trophyBonus: 5,
  }),
  Object.freeze({
    id: 'insect',
    label: 'Live Insect',
    quality: 300,
    attractionBonus: 15,
    trophyBonus: 10,
  }),
  Object.freeze({
    id: 'worm',
    label: 'Swamp Worm',
    quality: 450,
    attractionBonus: 22,
    trophyBonus: 18,
  }),
  Object.freeze({
    id: 'grub',
    label: 'Silt Grub',
    quality: 600,
    attractionBonus: 30,
    trophyBonus: 25,
  }),
  Object.freeze({
    id: 'firefly',
    label: 'Glow Firefly',
    quality: 780,
    attractionBonus: 38,
    trophyBonus: 35,
  }),
  Object.freeze({
    id: 'minnow_lure',
    label: 'Artisan Minnow Lure',
    quality: 940,
    attractionBonus: 48,
    trophyBonus: 50,
  }),
]);

const ROD_PRESET_MAP = new Map(FISHING_RODS.map((r) => [r.id, r]));
const BAIT_PRESET_MAP = new Map(FISHING_BAITS.map((b) => [b.id, b]));

export const FISHING_SPECIES_TABLE = Object.freeze([
  Object.freeze({
    id: 'blackfish',
    name: 'Blackfish',
    planet: 'corellia',
    rarity: 'common',
    minLengthCm: 18,
    maxLengthCm: 64,
    minWeightKg: 0.4,
    maxWeightKg: 3.8,
    fightStrength: 4,
    preferredBait: 'worm',
    basePoints: 100,
  }),
  Object.freeze({
    id: 'bluefish',
    name: 'Bluefish',
    planet: 'corellia',
    rarity: 'uncommon',
    minLengthCm: 24,
    maxLengthCm: 82,
    minWeightKg: 0.8,
    maxWeightKg: 5.4,
    fightStrength: 6,
    preferredBait: 'minnow_lure',
    basePoints: 160,
  }),
  Object.freeze({
    id: 'canal_bass',
    name: 'Coronet Canal Bass',
    planet: 'corellia',
    rarity: 'rare',
    minLengthCm: 38,
    maxLengthCm: 112,
    minWeightKg: 1.9,
    maxWeightKg: 9.6,
    fightStrength: 8,
    preferredBait: 'firefly',
    basePoints: 260,
  }),
  Object.freeze({
    id: 'faa',
    name: 'Faa',
    planet: 'naboo',
    rarity: 'common',
    minLengthCm: 16,
    maxLengthCm: 58,
    minWeightKg: 0.3,
    maxWeightKg: 2.9,
    fightStrength: 3,
    preferredBait: 'chum',
    basePoints: 95,
  }),
  Object.freeze({
    id: 'laa',
    name: 'Laa',
    planet: 'naboo',
    rarity: 'uncommon',
    minLengthCm: 22,
    maxLengthCm: 76,
    minWeightKg: 0.7,
    maxWeightKg: 4.8,
    fightStrength: 5,
    preferredBait: 'insect',
    basePoints: 150,
  }),
  Object.freeze({
    id: 'golden_faa',
    name: 'Golden Faa',
    planet: 'naboo',
    rarity: 'rare',
    minLengthCm: 32,
    maxLengthCm: 98,
    minWeightKg: 1.4,
    maxWeightKg: 7.5,
    fightStrength: 7,
    preferredBait: 'firefly',
    basePoints: 290,
  }),
  Object.freeze({
    id: 'silt_crawler',
    name: 'Silt Crawler',
    planet: 'tatooine',
    rarity: 'common',
    minLengthCm: 14,
    maxLengthCm: 48,
    minWeightKg: 0.3,
    maxWeightKg: 2.2,
    fightStrength: 5,
    preferredBait: 'grub',
    basePoints: 120,
  }),
  Object.freeze({
    id: 'sand_eel',
    name: 'Dune Sand Eel',
    planet: 'tatooine',
    rarity: 'rare',
    minLengthCm: 40,
    maxLengthCm: 135,
    minWeightKg: 1.6,
    maxWeightKg: 8.8,
    fightStrength: 9,
    preferredBait: 'minnow_lure',
    basePoints: 310,
  }),
  Object.freeze({
    id: 'plains_trout',
    name: 'Dantooine Plains Trout',
    planet: 'dantooine',
    rarity: 'common',
    minLengthCm: 20,
    maxLengthCm: 70,
    minWeightKg: 0.5,
    maxWeightKg: 4.1,
    fightStrength: 4,
    preferredBait: 'insect',
    basePoints: 115,
  }),
  Object.freeze({
    id: 'ray',
    name: 'Marsh Ray',
    planet: 'dathomir',
    rarity: 'uncommon',
    minLengthCm: 35,
    maxLengthCm: 128,
    minWeightKg: 2.0,
    maxWeightKg: 12.4,
    fightStrength: 8,
    preferredBait: 'grub',
    basePoints: 220,
  }),
  Object.freeze({
    id: 'mire_carp',
    name: 'Mire Carp',
    planet: 'dathomir',
    rarity: 'rare',
    minLengthCm: 42,
    maxLengthCm: 118,
    minWeightKg: 2.5,
    maxWeightKg: 11.2,
    fightStrength: 9,
    preferredBait: 'chum',
    basePoints: 280,
  }),
  Object.freeze({
    id: 'blowfish',
    name: 'Blowfish',
    planet: 'endor',
    rarity: 'uncommon',
    minLengthCm: 20,
    maxLengthCm: 62,
    minWeightKg: 0.6,
    maxWeightKg: 4.2,
    fightStrength: 6,
    preferredBait: 'worm',
    basePoints: 155,
  }),
  Object.freeze({
    id: 'forest_pike',
    name: 'Forest Pike',
    planet: 'endor',
    rarity: 'rare',
    minLengthCm: 44,
    maxLengthCm: 140,
    minWeightKg: 2.4,
    maxWeightKg: 13.0,
    fightStrength: 9,
    preferredBait: 'minnow_lure',
    basePoints: 300,
  }),
  Object.freeze({
    id: 'canyon_darter',
    name: 'Canyon Darter',
    planet: 'lok',
    rarity: 'uncommon',
    minLengthCm: 22,
    maxLengthCm: 74,
    minWeightKg: 0.7,
    maxWeightKg: 4.9,
    fightStrength: 7,
    preferredBait: 'insect',
    basePoints: 185,
  }),
  Object.freeze({
    id: 'striped_fish',
    name: 'Striped Fish',
    planet: 'rori',
    rarity: 'common',
    minLengthCm: 18,
    maxLengthCm: 68,
    minWeightKg: 0.4,
    maxWeightKg: 3.6,
    fightStrength: 4,
    preferredBait: 'worm',
    basePoints: 105,
  }),
  Object.freeze({
    id: 'reef_catfish',
    name: 'Reef Catfish',
    planet: 'talus',
    rarity: 'uncommon',
    minLengthCm: 28,
    maxLengthCm: 92,
    minWeightKg: 1.2,
    maxWeightKg: 7.2,
    fightStrength: 6,
    preferredBait: 'chum',
    basePoints: 170,
  }),
  Object.freeze({
    id: 'jungle_perch',
    name: 'Jungle Perch',
    planet: 'yavin4',
    rarity: 'uncommon',
    minLengthCm: 24,
    maxLengthCm: 80,
    minWeightKg: 0.9,
    maxWeightKg: 5.8,
    fightStrength: 6,
    preferredBait: 'firefly',
    basePoints: 175,
  }),
  Object.freeze({
    id: 'deep_ray',
    name: 'Deep Temple Ray',
    planet: 'yavin4',
    rarity: 'rare',
    minLengthCm: 48,
    maxLengthCm: 152,
    minWeightKg: 3.2,
    maxWeightKg: 15.8,
    fightStrength: 10,
    preferredBait: 'minnow_lure',
    basePoints: 340,
  }),
]);

const SPECIES_BY_PLANET = new Map();
for (const planet of FISHING_PLANETS) {
  SPECIES_BY_PLANET.set(planet, []);
}
for (const sp of FISHING_SPECIES_TABLE) {
  const list = SPECIES_BY_PLANET.get(sp.planet);
  if (list) list.push(sp);
}

const TOTAL_SPECIES_COUNT = FISHING_SPECIES_TABLE.length;

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function assertSafeKey(key, fieldName) {
  if (typeof key !== 'string') {
    throw new TypeError(`${fieldName} must be a string`);
  }
  const trimmed = key.trim();
  if (isForbiddenKey(trimmed) || isForbiddenKey(trimmed.toLowerCase()) || !SAFE_KEY_RE.test(trimmed)) {
    throw new RangeError(`Invalid or forbidden ${fieldName}: ${trimmed}`);
  }
  return trimmed;
}

function assertFiniteNumber(value, fieldName) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${fieldName} must be a finite number`);
  }
  return value;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function sanitizeLabel(input, fallback, maxLen = FISHING_LIMITS.maxLabelLength) {
  if (input === undefined || input === null) return fallback;
  let raw;
  if (typeof input === 'string') {
    raw = input;
  } else if (typeof input === 'object') {
    try {
      raw = String(input);
    } catch {
      return fallback;
    }
  } else {
    raw = String(input);
  }
  const cleaned = raw.replace(CONTROL_CHAR_RE, '').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
  } else {
    const keys = Reflect.ownKeys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

// Deterministic PRNG step (Mulberry32 integer mixer, zero Math.random).
function nextRandomU32(state) {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = (t ^ (t >>> 14)) >>> 0;
  return { state: nextState, value };
}

function normalizeRod(input) {
  if (typeof input === 'string') {
    const key = assertSafeKey(input, 'rod').toLowerCase();
    const preset = ROD_PRESET_MAP.get(key);
    if (!preset) {
      throw new RangeError(`Unknown fishing rod preset: ${key}`);
    }
    return { ...preset };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('rod must be a preset key string or object');
  }
  const id = assertSafeKey(input.id ?? 'custom_rod', 'rod.id').toLowerCase();
  const label = sanitizeLabel(input.label, id);
  const quality = input.quality === undefined
    ? 300
    : clamp(assertFiniteNumber(input.quality, 'rod.quality'), FISHING_LIMITS.minItemQuality, FISHING_LIMITS.maxItemQuality);
  const tensionDampening = input.tensionDampening === undefined
    ? Math.max(1, Math.round(quality / 100))
    : clamp(assertFiniteNumber(input.tensionDampening, 'rod.tensionDampening'), 0, 20);
  const biteBonus = input.biteBonus === undefined
    ? Math.round(quality / 25)
    : clamp(assertFiniteNumber(input.biteBonus, 'rod.biteBonus'), 0, 100);
  const snagResist = input.snagResist === undefined
    ? Math.round(quality / 15)
    : clamp(assertFiniteNumber(input.snagResist, 'rod.snagResist'), 0, 100);
  return {
    id,
    label,
    quality: round2(quality),
    tensionDampening: round2(tensionDampening),
    biteBonus: round2(biteBonus),
    snagResist: round2(snagResist),
  };
}

function normalizeBait(input) {
  if (typeof input === 'string') {
    const key = assertSafeKey(input, 'bait').toLowerCase();
    const preset = BAIT_PRESET_MAP.get(key);
    if (!preset) {
      throw new RangeError(`Unknown fishing bait preset: ${key}`);
    }
    return { ...preset };
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('bait must be a preset key string or object');
  }
  const id = assertSafeKey(input.id ?? 'custom_bait', 'bait.id').toLowerCase();
  const label = sanitizeLabel(input.label, id);
  const quality = input.quality === undefined
    ? 300
    : clamp(assertFiniteNumber(input.quality, 'bait.quality'), FISHING_LIMITS.minItemQuality, FISHING_LIMITS.maxItemQuality);
  const attractionBonus = input.attractionBonus === undefined
    ? Math.round(quality / 20)
    : clamp(assertFiniteNumber(input.attractionBonus, 'bait.attractionBonus'), 0, 100);
  const trophyBonus = input.trophyBonus === undefined
    ? Math.round(quality / 25)
    : clamp(assertFiniteNumber(input.trophyBonus, 'bait.trophyBonus'), 0, 100);
  return {
    id,
    label,
    quality: round2(quality),
    attractionBonus: round2(attractionBonus),
    trophyBonus: round2(trophyBonus),
  };
}

function normalizePlanet(input) {
  const key = assertSafeKey(input, 'planet').toLowerCase();
  if (!PLANET_SET.has(key)) {
    throw new RangeError(`Unsupported fishing planet: ${key}`);
  }
  return key;
}

function normalizeAction(input) {
  const key = assertSafeKey(input, 'action').toLowerCase();
  if (!ACTION_SET.has(key)) {
    throw new RangeError(`Invalid fishing action: ${key}`);
  }
  return key;
}

function pickSpeciesForCast(planet, waterQuality, bait, rod, rng) {
  const pool = SPECIES_BY_PLANET.get(planet) ?? FISHING_SPECIES_TABLE;
  const weights = pool.map((sp) => {
    let w = 100;
    if (sp.rarity === 'uncommon') w = 45 + Math.round(waterQuality / 25);
    if (sp.rarity === 'rare') w = 15 + Math.round(waterQuality / 30) + Math.round(bait.trophyBonus * 0.6);
    if (sp.preferredBait === bait.id) w += 35;
    w += Math.round(rod.biteBonus * 0.2);
    return Math.max(1, w);
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  const r = rng();
  let roll = r % totalWeight;
  for (let i = 0; i < pool.length; i += 1) {
    if (roll < weights[i]) return pool[i];
    roll -= weights[i];
  }
  return pool[0];
}

function computeFishMetrics(species, waterQuality, bait, rod, rng) {
  const lenFrac = rng() / 0xffffffff;
  const wtFrac = rng() / 0xffffffff;
  const qualityBias = clamp((waterQuality / 1000) * 0.28 + (bait.trophyBonus / 100) * 0.16 + (rod.quality / 1000) * 0.08, 0, 0.5);
  const biasedLen = clamp(lenFrac * (1 - qualityBias) + qualityBias, 0, 1);
  const biasedWt = clamp(wtFrac * (1 - qualityBias) + qualityBias, 0, 1);
  const lengthCm = round2(species.minLengthCm + (species.maxLengthCm - species.minLengthCm) * biasedLen);
  const weightKg = round2(species.minWeightKg + (species.maxWeightKg - species.minWeightKg) * biasedWt);
  const sizeRatio = (biasedLen + biasedWt) * 0.5;
  const score = Math.round(species.basePoints * (0.75 + sizeRatio * 1.25));
  const weightClass = weightKg < 2 ? 'light' : weightKg < 6 ? 'medium' : 'heavy';
  return { lengthCm, weightKg, score, weightClass };
}

function buildParityMeta() {
  const summary = getParityCoverageSummary();
  return Object.freeze({
    wireOwnerSuiCreate: getParityWireOwner('SuiCreatePageMessage'),
    hasSuiCreatePage: PARITY_WIRE_MESSAGE_NAMES.includes('SuiCreatePageMessage'),
    wireMessageCount: summary.wireMessages,
    suiCommandSetProperty: SUI_COMMAND_TYPES.SCT_setProperty,
  });
}

const PARITY_META = buildParityMeta();

export function createFishingMinigameRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};

  let initialSeed = FISHING_LIMITS.defaultSeed;
  if (options.seed !== undefined) {
    const seedNum = assertFiniteNumber(options.seed, 'opts.seed');
    initialSeed = Math.trunc(seedNum) >>> 0;
  }

  let manualNowMs = 0;
  let clockFn = () => manualNowMs;
  if (typeof options.nowMs === 'function') {
    clockFn = () => {
      const val = options.nowMs();
      return assertFiniteNumber(val, 'nowMs');
    };
  } else if (options.nowMs !== undefined) {
    manualNowMs = assertFiniteNumber(options.nowMs, 'opts.nowMs');
  }

  const maxHistory = options.maxHistoryEntries === undefined
    ? FISHING_LIMITS.maxHistoryEntries
    : clamp(Math.trunc(assertFiniteNumber(options.maxHistoryEntries, 'opts.maxHistoryEntries')), 1, 128);
  const maxSubscribers = options.maxSubscribers === undefined
    ? FISHING_LIMITS.maxSubscribers
    : clamp(Math.trunc(assertFiniteNumber(options.maxSubscribers, 'opts.maxSubscribers')), 1, 512);

  const suiRegistry = new SuiPageRegistry({ maxPages: 4, maxWidgets: 32, maxPropertiesPerWidget: 16 });
  const playerPos = { x: 0, y: 0, z: 0 };

  let rngState = initialSeed;
  let lastNowMs = clockFn();
  let state = 'idle';
  let stateEnteredAtMs = lastNowMs;
  let lastTickAtMs = lastNowMs;
  let castCount = 0;
  let tension = 0;
  let reelProgress = 0;
  let planet = options.planet !== undefined ? normalizePlanet(options.planet) : 'naboo';
  let waterQuality = options.waterQuality !== undefined
    ? clamp(assertFiniteNumber(options.waterQuality, 'opts.waterQuality'), FISHING_LIMITS.minWaterQuality, FISHING_LIMITS.maxWaterQuality)
    : FISHING_LIMITS.defaultWaterQuality;
  let equippedRod = options.rod !== undefined ? normalizeRod(options.rod) : { ...FISHING_RODS[0] };
  let equippedBait = options.bait !== undefined ? normalizeBait(options.bait) : { ...FISHING_BAITS[0] };
  let expectedAction = null;
  let waitDurationMs = FISHING_LIMITS.defaultWaitMs;
  let wrongNibbleActions = 0;
  let activeCandidate = null;
  let lastCatch = null;
  let lossReason = null;
  let lastEvent = 'Ready to cast.';
  let totalCaught = 0;
  let totalLost = 0;
  let lineBreaks = 0;
  let snagsEncountered = 0;
  let longestCatch = null;
  let heaviestCatch = null;
  let highestScoreCatch = null;
  const trophyBySpecies = new Map();
  const history = [];
  let nextHistorySeq = 1;
  const subscribers = new Set();

  function nextU32() {
    const step = nextRandomU32(rngState);
    rngState = step.state;
    return step.value;
  }

  function pickExpectedTug() {
    return TUG_ACTIONS[nextU32() % TUG_ACTIONS.length];
  }

  function pushHistory(kind, message, atMs) {
    history.push({
      seq: nextHistorySeq++,
      atMs,
      kind,
      state,
      message: sanitizeLabel(message, '', 160),
    });
    while (history.length > maxHistory) {
      history.shift();
    }
  }

  function syncSuiPage(atMs) {
    const commands = [
      {
        type: SUI_COMMAND_TYPES.SCT_setProperty,
        parametersWide: [
          ['Title', 'Text', 'Fishing'],
          ['Prompt', 'Text', lastEvent],
          ['State', 'Text', state],
          ['Tension', 'Text', String(Math.round(tension))],
          ['ReelProgress', 'Text', String(Math.round(reelProgress))],
          ['Planet', 'Text', planet],
          ['Rod', 'Text', equippedRod.label],
          ['Bait', 'Text', equippedBait.label],
        ],
      },
    ];
    suiRegistry.apply(
      {
        type: 'SuiCreatePageMessage',
        pageData: {
          pageId: FISHING_LIMITS.suiPageId,
          pageName: 'Script.fishing',
          associatedObjectId: '0',
          associatedLocation: { x: 0, y: 0, z: 0 },
          maxRangeFromObject: FISHING_LIMITS.suiMaxRange,
          commands,
        },
      },
      { nowMs: atMs },
    );
  }

  function updateTrophyRecords(entry) {
    let existing = trophyBySpecies.get(entry.speciesId);
    const isNewSpecies = !existing;
    let isNewLengthRecord = false;
    let isNewWeightRecord = false;

    if (!existing) {
      if (trophyBySpecies.size >= FISHING_LIMITS.maxTrophySpecies) {
        return { isNewSpecies: false, isNewLengthRecord: false, isNewWeightRecord: false };
      }
      existing = {
        speciesId: entry.speciesId,
        name: entry.name,
        planet: entry.planet,
        rarity: entry.rarity,
        catchCount: 1,
        bestLengthCm: entry.lengthCm,
        bestWeightKg: entry.weightKg,
        bestScore: entry.score,
        firstCaughtAtMs: entry.caughtAtMs,
        lastCaughtAtMs: entry.caughtAtMs,
      };
      trophyBySpecies.set(entry.speciesId, existing);
      isNewLengthRecord = true;
      isNewWeightRecord = true;
    } else {
      existing.catchCount += 1;
      existing.lastCaughtAtMs = entry.caughtAtMs;
      if (entry.lengthCm > existing.bestLengthCm) {
        existing.bestLengthCm = entry.lengthCm;
        isNewLengthRecord = true;
      }
      if (entry.weightKg > existing.bestWeightKg) {
        existing.bestWeightKg = entry.weightKg;
        isNewWeightRecord = true;
      }
      if (entry.score > existing.bestScore) {
        existing.bestScore = entry.score;
      }
    }

    if (!longestCatch || entry.lengthCm > longestCatch.lengthCm) {
      longestCatch = {
        speciesId: entry.speciesId,
        name: entry.name,
        planet: entry.planet,
        lengthCm: entry.lengthCm,
        weightKg: entry.weightKg,
        score: entry.score,
        caughtAtMs: entry.caughtAtMs,
      };
    }
    if (!heaviestCatch || entry.weightKg > heaviestCatch.weightKg) {
      heaviestCatch = {
        speciesId: entry.speciesId,
        name: entry.name,
        planet: entry.planet,
        lengthCm: entry.lengthCm,
        weightKg: entry.weightKg,
        score: entry.score,
        caughtAtMs: entry.caughtAtMs,
      };
    }
    if (!highestScoreCatch || entry.score > highestScoreCatch.score) {
      highestScoreCatch = {
        speciesId: entry.speciesId,
        name: entry.name,
        planet: entry.planet,
        lengthCm: entry.lengthCm,
        weightKg: entry.weightKg,
        score: entry.score,
        caughtAtMs: entry.caughtAtMs,
      };
    }

    return { isNewSpecies, isNewLengthRecord, isNewWeightRecord };
  }

  function buildSnapshot(atMsOverride) {
    const now = atMsOverride !== undefined ? assertFiniteNumber(atMsOverride, 'nowMs') : lastNowMs;
    const elapsedInStateMs = Math.max(0, now - stateEnteredAtMs);
    const bySpecies = Array.from(trophyBySpecies.values())
      .map((item) => ({ ...item }))
      .sort((a, b) => a.speciesId.localeCompare(b.speciesId));
    const uniqueSpeciesCount = bySpecies.length;
    const completionPct = round2((uniqueSpeciesCount / TOTAL_SPECIES_COUNT) * 100);
    const page = suiRegistry.getPage(FISHING_LIMITS.suiPageId);
    const suiWithinRange = page ? isWithinRange(playerPos, page) : true;

    const snap = {
      state,
      nowMs: now,
      elapsedInStateMs,
      castCount,
      planet,
      waterQuality,
      tension: round2(tension),
      reelProgress: round2(reelProgress),
      expectedAction,
      waitDurationMs,
      activeWeightClass: activeCandidate ? activeCandidate.weightClass : null,
      lossReason,
      lastEvent,
      rod: { ...equippedRod },
      bait: { ...equippedBait },
      lastCatch: lastCatch ? { ...lastCatch } : null,
      stats: {
        totalCaught,
        totalLost,
        lineBreaks,
        snagsEncountered,
        uniqueSpeciesCount,
        totalSpeciesCount: TOTAL_SPECIES_COUNT,
        completionPct,
      },
      trophyRecords: {
        longest: longestCatch ? { ...longestCatch } : null,
        heaviest: heaviestCatch ? { ...heaviestCatch } : null,
        highestScore: highestScoreCatch ? { ...highestScoreCatch } : null,
        bySpecies,
      },
      collection: {
        uniqueSpeciesCount,
        totalSpeciesCount: TOTAL_SPECIES_COUNT,
        completionPct,
        caughtIds: bySpecies.map((item) => item.speciesId),
      },
      history: history.map((entry) => ({ ...entry })),
      sui: {
        pageId: FISHING_LIMITS.suiPageId,
        pageName: 'Script.fishing',
        withinRange: suiWithinRange,
        warningCount: page ? page.snapshot().warnings.length : 0,
      },
      parityMeta: PARITY_META,
      availablePlanets: FISHING_PLANETS.slice(),
      availableRods: FISHING_RODS.map((r) => ({ ...r })),
      availableBaits: FISHING_BAITS.map((b) => ({ ...b })),
    };

    return deepFreeze(snap);
  }

  function emit() {
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
    return snap;
  }

  function transitionTo(nextState, atMs, message, kind = 'state') {
    state = nextState;
    stateEnteredAtMs = atMs;
    lastTickAtMs = atMs;
    lastEvent = message;
    pushHistory(kind, message, atMs);
    syncSuiPage(atMs);
  }

  function completeCatch(atMs) {
    const cand = activeCandidate;
    const entry = {
      speciesId: cand.species.id,
      name: cand.species.name,
      planet: cand.species.planet,
      rarity: cand.species.rarity,
      lengthCm: cand.lengthCm,
      weightKg: cand.weightKg,
      score: cand.score,
      caughtAtMs: atMs,
    };
    const recordFlags = updateTrophyRecords(entry);
    totalCaught += 1;
    lastCatch = {
      ...entry,
      isNewSpecies: recordFlags.isNewSpecies,
      isNewLengthRecord: recordFlags.isNewLengthRecord,
      isNewWeightRecord: recordFlags.isNewWeightRecord,
    };
    activeCandidate = null;
    expectedAction = null;
    lossReason = null;
    reelProgress = 100;
    tension = Math.min(tension, 40);
    transitionTo(
      'caught',
      atMs,
      `Caught ${entry.name} (${entry.lengthCm} cm, ${entry.weightKg} kg)!`,
      'catch',
    );
  }

  function completeLoss(reason, message, atMs) {
    totalLost += 1;
    if (reason === 'line_break' || reason === 'snag_break') {
      lineBreaks += 1;
    }
    lossReason = reason;
    activeCandidate = null;
    expectedAction = null;
    transitionTo('lost', atMs, message, 'loss');
  }

  function advanceTime(nowMs) {
    const rawTargetNow = assertFiniteNumber(nowMs, 'nowMs');
    const targetNow = rawTargetNow > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : rawTargetNow;
    if (targetNow < lastNowMs) {
      return false;
    }
    const dtMs = targetNow - lastTickAtMs;
    lastNowMs = targetNow;
    lastTickAtMs = targetNow;

    let changed = false;
    const elapsed = targetNow - stateEnteredAtMs;

    if (state === 'waiting' && elapsed >= waitDurationMs) {
      expectedAction = pickExpectedTug();
      wrongNibbleActions = 0;
      tension = clamp(tension + 6, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
      transitionTo('nibble', targetNow, `Something is nibbling the line! Try ${expectedAction}.`, 'nibble');
      changed = true;
    } else if (state === 'nibble' && elapsed >= FISHING_LIMITS.nibbleWindowMs) {
      completeLoss('bait_lost', 'The fish took your bait and swam away.', targetNow);
      changed = true;
    } else if (state === 'bite') {
      if (elapsed >= FISHING_LIMITS.biteWindowMs) {
        completeLoss('fish_escaped', 'The fish escaped the hook.', targetNow);
        changed = true;
      } else if (dtMs > 0 && activeCandidate) {
        const fightPerSec = Math.max(0.5, activeCandidate.species.fightStrength - equippedRod.tensionDampening * 0.25);
        const deltaTension = (dtMs / 1000) * fightPerSec * 2.2;
        if (deltaTension > 0) {
          tension = clamp(tension + deltaTension, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
          changed = true;
          if (tension >= FISHING_LIMITS.lineBreakTension) {
            completeLoss('line_break', 'The line snapped under excessive tension!', targetNow);
          } else {
            syncSuiPage(targetNow);
          }
        }
      }
    } else if (state === 'snagged' && elapsed >= FISHING_LIMITS.snagWindowMs) {
      completeLoss('snag_timeout', 'The line stayed snagged too long and broke free.', targetNow);
      changed = true;
    }

    return changed;
  }

  function equipRod(rod) {
    const nextRod = normalizeRod(rod);
    equippedRod = nextRod;
    lastEvent = `Equipped rod: ${nextRod.label}.`;
    pushHistory('tackle', lastEvent, lastNowMs);
    syncSuiPage(lastNowMs);
    return emit();
  }

  function setBait(bait) {
    const nextBait = normalizeBait(bait);
    equippedBait = nextBait;
    lastEvent = `Loaded bait: ${nextBait.label}.`;
    pushHistory('tackle', lastEvent, lastNowMs);
    syncSuiPage(lastNowMs);
    return emit();
  }

  function castLine(targetPlanet, targetWaterQuality) {
    const nextPlanet = normalizePlanet(targetPlanet);
    const nextQuality = targetWaterQuality === undefined
      ? FISHING_LIMITS.defaultWaterQuality
      : clamp(
          assertFiniteNumber(targetWaterQuality, 'waterQuality'),
          FISHING_LIMITS.minWaterQuality,
          FISHING_LIMITS.maxWaterQuality,
        );

    if (state === 'waiting' || state === 'nibble' || state === 'bite' || state === 'snagged') {
      throw new Error('Line is already cast; stop fishing before casting again.');
    }

    planet = nextPlanet;
    waterQuality = round2(nextQuality);
    castCount += 1;
    tension = 10;
    reelProgress = 0;
    lossReason = null;
    wrongNibbleActions = 0;
    expectedAction = null;

    const now = clockFn();
    if (now >= lastNowMs) lastNowMs = now;

    const waitReduction = (equippedBait.attractionBonus * 25) + (equippedRod.biteBonus * 12) + Math.round(waterQuality * 0.6);
    const jitter = nextU32() % 1400;
    waitDurationMs = clamp(
      FISHING_LIMITS.defaultWaitMs + 1600 + jitter - waitReduction,
      FISHING_LIMITS.minWaitMs,
      FISHING_LIMITS.maxWaitMs,
    );

    const species = pickSpeciesForCast(planet, waterQuality, equippedBait, equippedRod, nextU32);
    const metrics = computeFishMetrics(species, waterQuality, equippedBait, equippedRod, nextU32);
    activeCandidate = { species, ...metrics };

    transitionTo('waiting', lastNowMs, `Cast into ${planet} waters (quality ${waterQuality}). Waiting for a nibble...`, 'cast');
    return emit();
  }

  function stopFishing() {
    if (state === 'idle') {
      lastEvent = 'Already idle.';
      return emit();
    }
    const now = clockFn();
    if (now >= lastNowMs) lastNowMs = now;
    activeCandidate = null;
    expectedAction = null;
    tension = 0;
    reelProgress = 0;
    lossReason = null;
    wrongNibbleActions = 0;
    transitionTo('idle', lastNowMs, 'Reeled in line and stopped fishing.', 'stop');
    return emit();
  }

  function performAction(action) {
    const act = normalizeAction(action);
    if (act === 'stop') {
      return stopFishing();
    }

    const now = clockFn();
    if (now >= lastNowMs) lastNowMs = now;

    if (state === 'idle' || state === 'caught' || state === 'lost') {
      lastEvent = 'No active line in the water.';
      pushHistory('info', lastEvent, lastNowMs);
      return emit();
    }

    if (state === 'waiting') {
      const addTension = act === 'small_reel' ? 10 : 6;
      tension = clamp(tension + addTension, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
      if (tension >= FISHING_LIMITS.lineBreakTension) {
        completeLoss('line_break', 'The line snapped before a fish bit!', lastNowMs);
      } else {
        lastEvent = `Disturbed the line (${act}) while waiting.`;
        pushHistory('action', lastEvent, lastNowMs);
        syncSuiPage(lastNowMs);
      }
      return emit();
    }

    if (state === 'nibble') {
      if (act === expectedAction) {
        tension = clamp(tension + 6, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        reelProgress = 12;
        expectedAction = pickExpectedTug();
        transitionTo('bite', lastNowMs, `Hook set! Fish is fighting (${activeCandidate.weightClass}). Try ${expectedAction}!`, 'bite');
      } else if (act === 'small_reel') {
        tension = clamp(tension + 22, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        if (tension >= FISHING_LIMITS.lineBreakTension) {
          completeLoss('line_break', 'Reeled too hard on a nibble and snapped the line!', lastNowMs);
        } else if (tension >= 70) {
          snagsEncountered += 1;
          expectedAction = pickExpectedTug();
          transitionTo('snagged', lastNowMs, `Line snagged on submerged debris! Free it with ${expectedAction}.`, 'snag');
        } else {
          reelProgress = 8;
          expectedAction = pickExpectedTug();
          transitionTo('bite', lastNowMs, `Forced the hook set! Fish is on (${activeCandidate.weightClass}). Try ${expectedAction}.`, 'bite');
        }
      } else {
        wrongNibbleActions += 1;
        tension = clamp(tension + 16, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        if (tension >= FISHING_LIMITS.lineBreakTension) {
          completeLoss('line_break', 'The line snapped while setting the hook!', lastNowMs);
        } else if (wrongNibbleActions >= FISHING_LIMITS.maxWrongNibbleActions) {
          completeLoss('bait_lost', 'Too many mistimed tugs — the fish stole the bait.', lastNowMs);
        } else {
          lastEvent = `Off-timing ${act} on nibble! Try ${expectedAction}.`;
          pushHistory('action', lastEvent, lastNowMs);
          syncSuiPage(lastNowMs);
        }
      }
      return emit();
    }

    if (state === 'bite') {
      if (act === expectedAction) {
        const relief = Math.max(4, 8 + equippedRod.tensionDampening);
        const gain = Math.min(48, 30 + Math.round(equippedRod.quality / 100));
        tension = clamp(tension - relief, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        reelProgress = clamp(reelProgress + gain, FISHING_LIMITS.minReelProgress, FISHING_LIMITS.maxReelProgress);
        if (reelProgress >= FISHING_LIMITS.maxReelProgress) {
          completeCatch(lastNowMs);
        } else {
          expectedAction = pickExpectedTug();
          lastEvent = `Great ${act}! Reel progress ${Math.round(reelProgress)}%. Next: ${expectedAction}.`;
          pushHistory('action', lastEvent, lastNowMs);
          syncSuiPage(lastNowMs);
        }
      } else if (act === 'small_reel') {
        const gain = 26 + Math.round(equippedRod.quality / 120);
        const strain = Math.max(8, 24 - Math.round(equippedRod.tensionDampening * 0.5));
        tension = clamp(tension + strain, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        reelProgress = clamp(reelProgress + gain, FISHING_LIMITS.minReelProgress, FISHING_LIMITS.maxReelProgress);
        if (tension >= FISHING_LIMITS.lineBreakTension) {
          completeLoss('line_break', 'The line snapped while reeling in!', lastNowMs);
        } else if (reelProgress >= FISHING_LIMITS.maxReelProgress) {
          completeCatch(lastNowMs);
        } else {
          lastEvent = `Reeled in! Progress ${Math.round(reelProgress)}%, tension ${Math.round(tension)}%.`;
          pushHistory('action', lastEvent, lastNowMs);
          syncSuiPage(lastNowMs);
        }
      } else {
        const fightSpike = Math.max(12, 26 - Math.round(equippedRod.tensionDampening * 0.4));
        tension = clamp(tension + fightSpike, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        reelProgress = clamp(reelProgress - 5, FISHING_LIMITS.minReelProgress, FISHING_LIMITS.maxReelProgress);
        if (tension >= FISHING_LIMITS.lineBreakTension) {
          completeLoss('line_break', 'Wrong tug spiked tension and snapped the line!', lastNowMs);
        } else {
          const snagRoll = nextU32() % 100;
          if (tension >= 60 && snagRoll >= equippedRod.snagResist) {
            snagsEncountered += 1;
            expectedAction = pickExpectedTug();
            transitionTo('snagged', lastNowMs, `Line snagged! Work it free with ${expectedAction}.`, 'snag');
          } else {
            lastEvent = `Fish surged against ${act}! Tension ${Math.round(tension)}%. Try ${expectedAction}.`;
            pushHistory('action', lastEvent, lastNowMs);
            syncSuiPage(lastNowMs);
          }
        }
      }
      return emit();
    }

    if (state === 'snagged') {
      if (act === expectedAction) {
        tension = clamp(tension - 18, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        expectedAction = pickExpectedTug();
        transitionTo('bite', lastNowMs, `Snag cleared! Fish still hooked. Try ${expectedAction}.`, 'unsnag');
      } else {
        tension = clamp(tension + 30, FISHING_LIMITS.minTension, FISHING_LIMITS.maxTension);
        if (tension >= FISHING_LIMITS.lineBreakTension) {
          completeLoss('snag_break', 'The snagged line snapped clean!', lastNowMs);
        } else {
          lastEvent = `Still snagged! Tension ${Math.round(tension)}%. Try ${expectedAction}.`;
          pushHistory('action', lastEvent, lastNowMs);
          syncSuiPage(lastNowMs);
        }
      }
      return emit();
    }

    return emit();
  }

  function tick(nowMs) {
    const changed = advanceTime(nowMs);
    if (changed) return emit();
    return buildSnapshot();
  }

  function getSnapshot(nowMs) {
    if (nowMs !== undefined) {
      assertFiniteNumber(nowMs, 'nowMs');
      return buildSnapshot(nowMs);
    }
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError('Maximum subscriber limit reached');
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
    rngState = initialSeed;
    const now = clockFn();
    lastNowMs = now;
    state = 'idle';
    stateEnteredAtMs = now;
    lastTickAtMs = now;
    castCount = 0;
    tension = 0;
    reelProgress = 0;
    planet = options.planet !== undefined ? normalizePlanet(options.planet) : 'naboo';
    waterQuality = options.waterQuality !== undefined
      ? clamp(assertFiniteNumber(options.waterQuality, 'opts.waterQuality'), FISHING_LIMITS.minWaterQuality, FISHING_LIMITS.maxWaterQuality)
      : FISHING_LIMITS.defaultWaterQuality;
    equippedRod = options.rod !== undefined ? normalizeRod(options.rod) : { ...FISHING_RODS[0] };
    equippedBait = options.bait !== undefined ? normalizeBait(options.bait) : { ...FISHING_BAITS[0] };
    expectedAction = null;
    waitDurationMs = FISHING_LIMITS.defaultWaitMs;
    wrongNibbleActions = 0;
    activeCandidate = null;
    lastCatch = null;
    lossReason = null;
    lastEvent = 'Ready to cast.';
    totalCaught = 0;
    totalLost = 0;
    lineBreaks = 0;
    snagsEncountered = 0;
    longestCatch = null;
    heaviestCatch = null;
    highestScoreCatch = null;
    trophyBySpecies.clear();
    history.length = 0;
    nextHistorySeq = 1;
    suiRegistry.clear();
    syncSuiPage(now);
    return emit();
  }

  syncSuiPage(lastNowMs);

  return Object.freeze({
    equipRod,
    setBait,
    castLine,
    performAction,
    stopFishing,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

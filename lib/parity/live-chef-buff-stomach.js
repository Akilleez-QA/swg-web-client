// Live Chef Buff Food, Stomach Fill & Recipe Cookbook parity runtime.
// Wired to canonical lib/parity/ exports:
//   - client-misc-messages.js (CLIENT_MISC_OPCODES, encodeStomachRequestMessage,
//                              parseStomachRequestMessage)
//   - ui-mediators.js         (BuffDisplayModel, SAFE_KEY_RE, SWG_BUFF_LIMITS)
//   - index.js                (parseParityMessage, parseParityObjectMessage)
//
// Pure, zero-host-path ESM: zero node:* imports, Uint8Array only, zero DOM globals,
// deterministic with injectable clock / initialNowMs / tick(nowMs).

import {
  CLIENT_MISC_OPCODES,
  encodeStomachRequestMessage,
  parseStomachRequestMessage,
} from './client-misc-messages.js';
import {
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import {
  BuffDisplayModel,
  SAFE_KEY_RE,
  SWG_BUFF_LIMITS,
} from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const STOMACH_REQUEST_OPCODE = CLIENT_MISC_OPCODES.StomachRequestMessage;
const DECAY_EPSILON = 1e-6;

export const CHEF_STOMACH_LIMITS = Object.freeze({
  minFill: 0,
  maxFill: 100,
  defaultFoodDecayPerMinute: 1.0,
  defaultDrinkDecayPerMinute: 1.5,
  maxActiveBuffs: 16,
  maxRecipes: 128,
  maxHistory: 64,
  maxSubscribers: 64,
  maxPacketBytes: 65_536,
  maxIngredientsPerRecipe: 12,
  maxConflicts: 16,
  maxStatsPerItem: 16,
  maxDurationMs: 24 * 60 * 60 * 1000,
  defaultDurationMs: 30 * 60 * 1000,
  maxBonusValue: 10_000,
  maxFilling: 100,
  maxQuality: 100,
  maxTextLength: 128,
  maxFilterLength: 64,
  blinkThresholdMs: SWG_BUFF_LIMITS.blinkThresholdMs,
});

export const CHEF_FOOD_CATEGORIES = Object.freeze([
  'all',
  'food',
  'drink',
  'dessert',
  'buff_food',
  'buff_drink',
]);

export const CHEF_KINDS = Object.freeze(['all', 'food', 'drink']);

const VALID_CATEGORIES = new Set(CHEF_FOOD_CATEGORIES);
const VALID_KINDS = new Set(CHEF_KINDS);
const VALID_ITEM_KINDS = new Set(['food', 'drink']);
const VALID_ITEM_CATEGORIES = new Set(['food', 'drink', 'dessert']);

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
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function sanitizeText(value, maxLength = CHEF_STOMACH_LIMITS.maxTextLength) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0
    ? maxLength
    : CHEF_STOMACH_LIMITS.maxTextLength;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function roundValue(value, decimals = 2) {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function toSafeUint8Array(input) {
  if (!(input instanceof Uint8Array)) return null;
  try {
    const backing = input.buffer;
    if (backing?.detached) return null;
    if (input.byteLength > CHEF_STOMACH_LIMITS.maxPacketBytes) return null;
    const out = new Uint8Array(input.byteLength);
    out.set(input);
    return out;
  } catch {
    return null;
  }
}

function normalizeStatsMap(rawStats) {
  if (rawStats === undefined || rawStats === null) return { ok: true, stats: {} };
  if (!isPlainObject(rawStats)) {
    return fail('invalid_stats', 'stats must be a plain object');
  }
  const keys = Object.keys(rawStats);
  if (keys.length > CHEF_STOMACH_LIMITS.maxStatsPerItem) {
    return fail('too_many_stats', `stats exceeds max ${CHEF_STOMACH_LIMITS.maxStatsPerItem}`);
  }
  const stats = {};
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!isSafeKey(key)) {
      return fail('invalid_key', `Unsafe stat key: ${sanitizeText(key, 32)}`);
    }
    const rawVal = rawStats[key];
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
      return fail('invalid_value', `Stat value for ${key} must be a finite number`);
    }
    stats[key] = roundValue(
      clamp(rawVal, -CHEF_STOMACH_LIMITS.maxBonusValue, CHEF_STOMACH_LIMITS.maxBonusValue),
      2,
    );
  }
  return { ok: true, stats };
}

function normalizeConflictsList(rawConflicts) {
  if (rawConflicts === undefined || rawConflicts === null) return { ok: true, conflicts: [] };
  if (!Array.isArray(rawConflicts)) {
    return fail('invalid_conflicts', 'conflictsWith must be an array');
  }
  if (rawConflicts.length > CHEF_STOMACH_LIMITS.maxConflicts) {
    return fail('too_many_conflicts', `conflictsWith exceeds max ${CHEF_STOMACH_LIMITS.maxConflicts}`);
  }
  const out = [];
  const seen = new Set();
  for (let i = 0; i < rawConflicts.length; i += 1) {
    if (!Object.hasOwn(rawConflicts, i)) continue;
    const entry = rawConflicts[i];
    if (!isSafeKey(entry)) {
      return fail('invalid_key', 'Unsafe conflict key');
    }
    if (!seen.has(entry)) {
      seen.add(entry);
      out.push(entry);
    }
  }
  return { ok: true, conflicts: out };
}

function normalizeIngredients(rawIngredients) {
  if (rawIngredients === undefined || rawIngredients === null) return { ok: true, ingredients: [] };
  if (!Array.isArray(rawIngredients)) {
    return fail('invalid_ingredients', 'ingredients must be an array');
  }
  if (rawIngredients.length > CHEF_STOMACH_LIMITS.maxIngredientsPerRecipe) {
    return fail('too_many_ingredients', 'ingredients exceeds maximum allowed count');
  }
  const out = [];
  for (let i = 0; i < rawIngredients.length; i += 1) {
    if (!Object.hasOwn(rawIngredients, i)) continue;
    const ing = rawIngredients[i];
    if (!isPlainObject(ing) || hasForbiddenOwnKey(ing)) {
      return fail('invalid_ingredient', 'Invalid ingredient entry');
    }
    const slot = sanitizeText(ing.slot ?? `ingredient_${i + 1}`, 48) || `ingredient_${i + 1}`;
    const resourceClass = sanitizeText(ing.resourceClass ?? 'organic', 64) || 'organic';
    const units = ing.units === undefined ? 10 : ing.units;
    if (typeof units !== 'number' || !Number.isFinite(units) || units < 0 || units > 10_000) {
      return fail('invalid_value', 'Ingredient units must be a finite number in [0, 10000]');
    }
    const weightOQ = ing.weightOQ === undefined ? 0.5 : ing.weightOQ;
    const weightFL = ing.weightFL === undefined ? 0.25 : ing.weightFL;
    const weightPE = ing.weightPE === undefined ? 0.25 : ing.weightPE;
    for (const w of [weightOQ, weightFL, weightPE]) {
      if (typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 1) {
        return fail('invalid_value', 'Ingredient weights must be finite numbers in [0, 1]');
      }
    }
    out.push({
      slot,
      resourceClass,
      units: Math.round(units),
      weightOQ: roundValue(weightOQ, 3),
      weightFL: roundValue(weightFL, 3),
      weightPE: roundValue(weightPE, 3),
    });
  }
  return { ok: true, ingredients: out };
}

function normalizeIngredientStats(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) {
    return fail('invalid_ingredient_stats', 'ingredientStats must be a plain object');
  }
  const fields = ['oq', 'fl', 'pe'];
  const normalized = {};
  for (const f of fields) {
    if (!Object.hasOwn(raw, f) || raw[f] === undefined) continue;
    const v = raw[f];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return fail('invalid_value', `ingredientStats.${f} must be a finite number`);
    }
    normalized[f] = clamp(v, 0, 1000);
  }
  if (Object.keys(normalized).length === 0) return { ok: true, value: null };
  return { ok: true, value: normalized };
}

function computeRecipeQualityFromIngredients(recipe, ingredientStats) {
  if (!ingredientStats || !Array.isArray(recipe?.ingredients) || recipe.ingredients.length === 0) {
    return null;
  }
  let oqW = 0;
  let flW = 0;
  let peW = 0;
  let totalWeight = 0;
  for (const ing of recipe.ingredients) {
    const units = Number.isFinite(ing.units) && ing.units > 0 ? ing.units : 1;
    oqW += (ing.weightOQ ?? 0) * units;
    flW += (ing.weightFL ?? 0) * units;
    peW += (ing.weightPE ?? 0) * units;
    totalWeight += ((ing.weightOQ ?? 0) + (ing.weightFL ?? 0) + (ing.weightPE ?? 0)) * units;
  }
  if (totalWeight <= 0) return null;
  const oq = ingredientStats.oq ?? 500;
  const fl = ingredientStats.fl ?? 500;
  const pe = ingredientStats.pe ?? 500;
  const weightedRaw = (oq * oqW + fl * flW + pe * peW) / totalWeight;
  return roundValue(clamp(weightedRaw / 10, 0, CHEF_STOMACH_LIMITS.maxQuality), 2);
}

const RAW_CHEF_RECIPES = [
  {
    id: 'pikatta_pie',
    name: 'Pikatta Pie',
    kind: 'food',
    category: 'food',
    buffGroup: 'food_dodge',
    conflictsWith: ['food_evasion'],
    filling: 30,
    durationMs: 3_600_000,
    quality: 75,
    craftDifficulty: 65,
    xp: 220,
    skillRequired: 'crafting_chef_dish_04',
    stats: { dodge: 45, block_value: 20 },
    ingredients: [
      { slot: 'dough', resourceClass: 'cereal', units: 20, weightOQ: 0.5, weightFL: 0.25, weightPE: 0.25 },
      { slot: 'filling', resourceClass: 'meat', units: 30, weightOQ: 0.4, weightFL: 0.3, weightPE: 0.3 },
      { slot: 'spice', resourceClass: 'vegetable', units: 12, weightOQ: 0.34, weightFL: 0.33, weightPE: 0.33 },
    ],
    description: 'Savory Corellian pie granting heightened dodge and glancing defense.',
  },
  {
    id: 'synthsteak',
    name: 'Synthsteak',
    kind: 'food',
    category: 'food',
    buffGroup: 'food_melee_defense',
    conflictsWith: [],
    filling: 35,
    durationMs: 3_600_000,
    quality: 80,
    craftDifficulty: 72,
    xp: 260,
    skillRequired: 'crafting_chef_master',
    stats: { melee_defense: 30, health_max: 350 },
    ingredients: [
      { slot: 'protein', resourceClass: 'meat_avian', units: 35, weightOQ: 0.5, weightFL: 0.2, weightPE: 0.3 },
      { slot: 'seasoning', resourceClass: 'fruit', units: 10, weightOQ: 0.3, weightFL: 0.4, weightPE: 0.3 },
      { slot: 'searing_oil', resourceClass: 'water', units: 15, weightOQ: 0.6, weightFL: 0.2, weightPE: 0.2 },
    ],
    description: 'Dense cultured cut that bolsters health reserves and close-quarters guard.',
  },
  {
    id: 'rakririan_burnout_sauce',
    name: 'Rakririan Burnout Sauce',
    kind: 'food',
    category: 'food',
    buffGroup: 'food_accuracy',
    conflictsWith: [],
    filling: 25,
    durationMs: 2_700_000,
    quality: 70,
    craftDifficulty: 58,
    xp: 180,
    skillRequired: 'crafting_chef_dish_03',
    stats: { ranged_accuracy: 25, action_max: 300 },
    ingredients: [
      { slot: 'pepper_base', resourceClass: 'vegetable_greens', units: 18, weightOQ: 0.4, weightFL: 0.4, weightPE: 0.2 },
      { slot: 'liquid', resourceClass: 'water', units: 12, weightOQ: 0.5, weightFL: 0.25, weightPE: 0.25 },
    ],
    description: 'Fiery dipping sauce prized by sharpshooters for focus and stamina.',
  },
  {
    id: 'breath_of_heaven',
    name: 'Breath of Heaven',
    kind: 'food',
    category: 'food',
    buffGroup: 'food_constitution',
    conflictsWith: ['food_dodge'],
    filling: 40,
    durationMs: 3_600_000,
    quality: 85,
    craftDifficulty: 80,
    xp: 310,
    skillRequired: 'crafting_chef_master',
    stats: { constitution: 85, stamina: 75 },
    ingredients: [
      { slot: 'flora', resourceClass: 'vegetable_fungi', units: 25, weightOQ: 0.45, weightFL: 0.25, weightPE: 0.3 },
      { slot: 'broth', resourceClass: 'water', units: 20, weightOQ: 0.5, weightFL: 0.25, weightPE: 0.25 },
      { slot: 'essence', resourceClass: 'milk_domesticated', units: 15, weightOQ: 0.34, weightFL: 0.33, weightPE: 0.33 },
    ],
    description: 'Masterwork Naboo broth reinforcing stamina and endurance.',
  },
  {
    id: 'kanali_wafers',
    name: 'Kanali Wafers',
    kind: 'food',
    category: 'dessert',
    buffGroup: 'food_precision',
    conflictsWith: [],
    filling: 15,
    durationMs: 1_800_000,
    quality: 68,
    craftDifficulty: 48,
    xp: 140,
    skillRequired: 'crafting_chef_dessert_02',
    stats: { precision: 65, luck: 35 },
    ingredients: [
      { slot: 'flour', resourceClass: 'cereal_wheat', units: 15, weightOQ: 0.5, weightFL: 0.3, weightPE: 0.2 },
      { slot: 'sweetener', resourceClass: 'fruit_berries', units: 12, weightOQ: 0.3, weightFL: 0.5, weightPE: 0.2 },
    ],
    description: 'Crisp spiced wafers that sharpen precision and fortune.',
  },
  {
    id: 'exo_protein_wafers',
    name: 'Exo-Protein Wafers',
    kind: 'food',
    category: 'dessert',
    buffGroup: 'food_attributes',
    conflictsWith: [],
    filling: 20,
    durationMs: 3_600_000,
    quality: 74,
    craftDifficulty: 60,
    xp: 200,
    skillRequired: 'crafting_chef_dessert_03',
    stats: { strength: 50, constitution: 50 },
    ingredients: [
      { slot: 'concentrate', resourceClass: 'meat_herbivore', units: 22, weightOQ: 0.45, weightFL: 0.2, weightPE: 0.35 },
      { slot: 'binder', resourceClass: 'milk_wild', units: 10, weightOQ: 0.5, weightFL: 0.25, weightPE: 0.25 },
    ],
    description: 'High-density expedition ration supporting sustained strength.',
  },
  {
    id: 'citros_snow_cake',
    name: 'Citros Snow Cake',
    kind: 'food',
    category: 'dessert',
    buffGroup: 'food_crafting',
    conflictsWith: [],
    filling: 18,
    durationMs: 2_700_000,
    quality: 76,
    craftDifficulty: 64,
    xp: 215,
    skillRequired: 'crafting_chef_dessert_04',
    stats: { crafting_assembly: 12, crafting_experimentation: 8 },
    ingredients: [
      { slot: 'citrus', resourceClass: 'fruit_flowers', units: 16, weightOQ: 0.3, weightFL: 0.5, weightPE: 0.2 },
      { slot: 'cream', resourceClass: 'milk_domesticated', units: 14, weightOQ: 0.5, weightFL: 0.25, weightPE: 0.25 },
    ],
    description: 'Chilled artisan pastry favored by crafters for steady assembly.',
  },
  {
    id: 'vasarian_brandy',
    name: 'Vasarian Brandy',
    kind: 'drink',
    category: 'drink',
    buffGroup: 'drink_mind',
    conflictsWith: [],
    filling: 20,
    durationMs: 3_600_000,
    quality: 82,
    craftDifficulty: 70,
    xp: 240,
    skillRequired: 'crafting_chef_drink_04',
    stats: { mind_max: 450, action_regen: 25 },
    ingredients: [
      { slot: 'vintage', resourceClass: 'fruit_berries', units: 28, weightOQ: 0.4, weightFL: 0.4, weightPE: 0.2 },
      { slot: 'water', resourceClass: 'water', units: 20, weightOQ: 0.6, weightFL: 0.2, weightPE: 0.2 },
    ],
    description: 'Aged spirit renowned across the galaxy for mental fortitude and recovery.',
  },
  {
    id: 'accarragm',
    name: 'Accarragm',
    kind: 'drink',
    category: 'drink',
    buffGroup: 'drink_health',
    conflictsWith: [],
    filling: 18,
    durationMs: 3_600_000,
    quality: 78,
    craftDifficulty: 62,
    xp: 210,
    skillRequired: 'crafting_chef_drink_03',
    stats: { health_max: 500 },
    ingredients: [
      { slot: 'ferment', resourceClass: 'cereal_rice', units: 24, weightOQ: 0.5, weightFL: 0.3, weightPE: 0.2 },
      { slot: 'spring_water', resourceClass: 'water', units: 16, weightOQ: 0.5, weightFL: 0.2, weightPE: 0.3 },
    ],
    description: 'Robust fermented tonic that expands vitality reserves.',
  },
  {
    id: 'bespin_port',
    name: 'Bespin Port',
    kind: 'drink',
    category: 'drink',
    buffGroup: 'drink_dodge',
    conflictsWith: [],
    filling: 15,
    durationMs: 3_600_000,
    quality: 80,
    craftDifficulty: 68,
    xp: 230,
    skillRequired: 'crafting_chef_drink_04',
    stats: { dodge: 25, agility: 60 },
    ingredients: [
      { slot: 'cloud_fruit', resourceClass: 'fruit', units: 20, weightOQ: 0.35, weightFL: 0.45, weightPE: 0.2 },
      { slot: 'condensed_mist', resourceClass: 'water', units: 18, weightOQ: 0.5, weightFL: 0.2, weightPE: 0.3 },
    ],
    description: 'Velvety vintage that sharpens reflexes and agility.',
  },
  {
    id: 'flameout',
    name: 'Flameout',
    kind: 'drink',
    category: 'drink',
    buffGroup: 'drink_berserk',
    conflictsWith: ['drink_dodge'],
    filling: 20,
    durationMs: 1_800_000,
    quality: 75,
    craftDifficulty: 66,
    xp: 225,
    skillRequired: 'crafting_chef_master',
    stats: { melee_damage: 35, toughness: -10 },
    ingredients: [
      { slot: 'distillate', resourceClass: 'cereal_corn', units: 20, weightOQ: 0.4, weightFL: 0.4, weightPE: 0.2 },
      { slot: 'ember_extract', resourceClass: 'vegetable', units: 14, weightOQ: 0.3, weightFL: 0.4, weightPE: 0.3 },
    ],
    description: 'Volatile cantina pour trading poise for explosive strike power.',
  },
  {
    id: 'corellian_ale',
    name: 'Corellian Ale',
    kind: 'drink',
    category: 'drink',
    buffGroup: 'drink_stamina',
    conflictsWith: [],
    filling: 15,
    durationMs: 1_800_000,
    quality: 65,
    craftDifficulty: 32,
    xp: 95,
    skillRequired: 'crafting_chef_novice',
    stats: { stamina: 45, action_regen: 15 },
    ingredients: [
      { slot: 'malt', resourceClass: 'cereal_oats', units: 15, weightOQ: 0.5, weightFL: 0.35, weightPE: 0.15 },
      { slot: 'water', resourceClass: 'water', units: 15, weightOQ: 0.5, weightFL: 0.25, weightPE: 0.25 },
    ],
    description: 'Classic amber brew easing fatigue between spacer contracts.',
  },
  {
    id: 'veil_of_stars',
    name: 'Veil of Stars',
    kind: 'drink',
    category: 'drink',
    buffGroup: 'drink_crafting',
    conflictsWith: [],
    filling: 22,
    durationMs: 3_600_000,
    quality: 84,
    craftDifficulty: 75,
    xp: 280,
    skillRequired: 'crafting_chef_master',
    stats: { crafting_experimentation: 10, resource_harvest: 10 },
    ingredients: [
      { slot: 'nectar', resourceClass: 'fruit_flowers', units: 20, weightOQ: 0.34, weightFL: 0.33, weightPE: 0.33 },
      { slot: 'vapor', resourceClass: 'water', units: 18, weightOQ: 0.5, weightFL: 0.25, weightPE: 0.25 },
    ],
    description: 'Luminous liqueur prized by artisans and surveyors alike.',
  },
];

export const CHEF_RECIPES = deepFreeze(RAW_CHEF_RECIPES);

export function calculateRecipeStats(recipe, ingredientStats) {
  if (!isPlainObject(recipe) || hasForbiddenOwnKey(recipe)) {
    return fail('invalid_recipe', 'recipe must be a plain object');
  }
  const baseStatsRes = normalizeStatsMap(recipe.stats);
  if (!baseStatsRes.ok) return baseStatsRes;
  const ingStatsRes = normalizeIngredientStats(ingredientStats);
  if (!ingStatsRes.ok) return ingStatsRes;
  const ingListRes = normalizeIngredients(recipe.ingredients);
  if (!ingListRes.ok) return ingListRes;

  const baseDurationMs = recipe.durationMs === undefined
    ? CHEF_STOMACH_LIMITS.defaultDurationMs
    : recipe.durationMs;
  if (typeof baseDurationMs !== 'number' || !Number.isFinite(baseDurationMs) || baseDurationMs <= 0) {
    return fail('invalid_value', 'durationMs must be a positive finite number');
  }

  const baseQuality = recipe.quality === undefined ? 50 : recipe.quality;
  if (typeof baseQuality !== 'number' || !Number.isFinite(baseQuality)) {
    return fail('invalid_value', 'quality must be a finite number');
  }

  const computedQuality = computeRecipeQualityFromIngredients(
    { ingredients: ingListRes.ingredients },
    ingStatsRes.value,
  );
  const quality = computedQuality !== null
    ? computedQuality
    : clamp(baseQuality, 0, CHEF_STOMACH_LIMITS.maxQuality);

  const scale = computedQuality !== null ? clamp(0.5 + computedQuality / 100, 0.5, 1.5) : 1.0;
  const scaledStats = {};
  for (const [k, v] of Object.entries(baseStatsRes.stats)) {
    scaledStats[k] = roundValue(v * scale, 2);
  }
  const durationMs = Math.round(
    clamp(baseDurationMs * scale, 1000, CHEF_STOMACH_LIMITS.maxDurationMs),
  );

  return deepFreeze({
    ok: true,
    quality,
    scale: roundValue(scale, 3),
    durationMs,
    stats: scaledStats,
  });
}

export function encodeStomachRequestPacket() {
  const buf = encodeStomachRequestMessage();
  const out = new Uint8Array(buf.byteLength);
  out.set(buf);
  return out;
}

function normalizeRecipeDefinition(raw) {
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) {
    return fail('invalid_recipe', 'Recipe must be a plain object without forbidden keys');
  }
  if (!isSafeKey(raw.id)) {
    return fail('invalid_key', 'Recipe id must match SAFE_KEY_RE and not be forbidden');
  }
  const kind = VALID_ITEM_KINDS.has(raw.kind) ? raw.kind : 'food';
  const defaultCat = kind === 'drink' ? 'drink' : 'food';
  const category = VALID_ITEM_CATEGORIES.has(raw.category) ? raw.category : defaultCat;
  const buffGroup = raw.buffGroup === undefined ? raw.id : raw.buffGroup;
  if (!isSafeKey(buffGroup)) {
    return fail('invalid_key', 'buffGroup must match SAFE_KEY_RE and not be forbidden');
  }
  const filling = raw.filling === undefined ? 0 : raw.filling;
  if (typeof filling !== 'number' || !Number.isFinite(filling) || filling < 0 || filling > CHEF_STOMACH_LIMITS.maxFilling) {
    return fail('invalid_value', 'filling must be a finite number in [0, 100]');
  }
  const durationMs = raw.durationMs === undefined ? CHEF_STOMACH_LIMITS.defaultDurationMs : raw.durationMs;
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0 || durationMs > CHEF_STOMACH_LIMITS.maxDurationMs) {
    return fail('invalid_value', 'durationMs must be a positive finite number within limits');
  }
  const quality = raw.quality === undefined ? 50 : raw.quality;
  if (typeof quality !== 'number' || !Number.isFinite(quality) || quality < 0 || quality > CHEF_STOMACH_LIMITS.maxQuality) {
    return fail('invalid_value', 'quality must be a finite number in [0, 100]');
  }
  const craftDifficulty = raw.craftDifficulty === undefined ? 1 : raw.craftDifficulty;
  if (typeof craftDifficulty !== 'number' || !Number.isFinite(craftDifficulty)) {
    return fail('invalid_value', 'craftDifficulty must be a finite number');
  }
  const xp = raw.xp === undefined ? 0 : raw.xp;
  if (typeof xp !== 'number' || !Number.isFinite(xp)) {
    return fail('invalid_value', 'xp must be a finite number');
  }
  const statsRes = normalizeStatsMap(raw.stats);
  if (!statsRes.ok) return statsRes;
  const conflictsRes = normalizeConflictsList(raw.conflictsWith);
  if (!conflictsRes.ok) return conflictsRes;
  const ingredientsRes = normalizeIngredients(raw.ingredients);
  if (!ingredientsRes.ok) return ingredientsRes;

  return {
    ok: true,
    recipe: deepFreeze({
      id: raw.id,
      name: sanitizeText(raw.name ?? raw.id, CHEF_STOMACH_LIMITS.maxTextLength) || raw.id,
      kind,
      category,
      buffGroup,
      conflictsWith: conflictsRes.conflicts,
      filling: roundValue(filling, 2),
      durationMs: Math.round(durationMs),
      quality: roundValue(quality, 2),
      craftDifficulty: clampInt(craftDifficulty, 1, 1, 100),
      xp: clampInt(xp, 0, 0, 100_000),
      skillRequired: sanitizeText(raw.skillRequired ?? 'crafting_chef_novice', 64) || 'crafting_chef_novice',
      stats: statsRes.stats,
      ingredients: ingredientsRes.ingredients,
      description: sanitizeText(raw.description ?? '', 256),
    }),
  };
}

function recipeMatchesFilter(recipe, filter) {
  if (filter.kind !== 'all' && recipe.kind !== filter.kind) return false;
  if (filter.category !== 'all') {
    if (filter.category === 'buff_food' && recipe.kind !== 'food') return false;
    else if (filter.category === 'buff_drink' && recipe.kind !== 'drink') return false;
    else if (
      filter.category !== 'buff_food' &&
      filter.category !== 'buff_drink' &&
      recipe.category !== filter.category
    ) {
      return false;
    }
  }
  if (filter.skill) {
    if (!recipe.skillRequired.toLowerCase().includes(filter.skill.toLowerCase())) return false;
  }
  if (filter.query) {
    const q = filter.query.toLowerCase();
    const inName = recipe.name.toLowerCase().includes(q);
    const inId = recipe.id.toLowerCase().includes(q);
    const inGroup = recipe.buffGroup.toLowerCase().includes(q);
    const inDesc = recipe.description.toLowerCase().includes(q);
    const inStat = Object.keys(recipe.stats).some((k) => k.toLowerCase().includes(q));
    const inIng = recipe.ingredients.some((ing) => ing.resourceClass.toLowerCase().includes(q));
    if (!inName && !inId && !inGroup && !inDesc && !inStat && !inIng) return false;
  }
  return true;
}

function readU16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU32LE(bytes, offset) {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function defaultFilter() {
  return {
    query: '',
    category: 'all',
    kind: 'all',
    skill: '',
  };
}

export function createChefBuffStomachRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
    ? options.initialNowMs
    : 0;

  const foodMax = clamp(
    typeof options.foodMax === 'number' && Number.isFinite(options.foodMax) ? options.foodMax : CHEF_STOMACH_LIMITS.maxFill,
    1,
    CHEF_STOMACH_LIMITS.maxFill,
  );
  const drinkMax = clamp(
    typeof options.drinkMax === 'number' && Number.isFinite(options.drinkMax) ? options.drinkMax : CHEF_STOMACH_LIMITS.maxFill,
    1,
    CHEF_STOMACH_LIMITS.maxFill,
  );
  const initialFood = clamp(
    typeof options.food === 'number' && Number.isFinite(options.food) ? options.food : 0,
    0,
    foodMax,
  );
  const initialDrink = clamp(
    typeof options.drink === 'number' && Number.isFinite(options.drink) ? options.drink : 0,
    0,
    drinkMax,
  );
  const foodDecayPerMinute = typeof options.foodDecayPerMinute === 'number' &&
    Number.isFinite(options.foodDecayPerMinute) &&
    options.foodDecayPerMinute >= 0
    ? options.foodDecayPerMinute
    : CHEF_STOMACH_LIMITS.defaultFoodDecayPerMinute;
  const drinkDecayPerMinute = typeof options.drinkDecayPerMinute === 'number' &&
    Number.isFinite(options.drinkDecayPerMinute) &&
    options.drinkDecayPerMinute >= 0
    ? options.drinkDecayPerMinute
    : CHEF_STOMACH_LIMITS.defaultDrinkDecayPerMinute;

  const maxActiveBuffs = clampInt(
    options.maxActiveBuffs,
    CHEF_STOMACH_LIMITS.maxActiveBuffs,
    1,
    SWG_BUFF_LIMITS.maxTotal,
  );
  const maxHistory = clampInt(options.maxHistory, CHEF_STOMACH_LIMITS.maxHistory, 1, 512);
  const maxSubscribers = clampInt(options.maxSubscribers, CHEF_STOMACH_LIMITS.maxSubscribers, 1, 256);

  // Build recipe catalog (default SWG recipes + optional validated custom recipes).
  const recipeMap = new Map();
  for (const raw of RAW_CHEF_RECIPES) {
    const res = normalizeRecipeDefinition(raw);
    if (res.ok && recipeMap.size < CHEF_STOMACH_LIMITS.maxRecipes) {
      recipeMap.set(res.recipe.id, res.recipe);
    }
  }
  if (Array.isArray(options.recipes)) {
    for (let i = 0; i < options.recipes.length; i += 1) {
      if (!Object.hasOwn(options.recipes, i)) continue;
      if (recipeMap.size >= CHEF_STOMACH_LIMITS.maxRecipes) break;
      const res = normalizeRecipeDefinition(options.recipes[i]);
      if (res.ok) {
        recipeMap.set(res.recipe.id, res.recipe);
      }
    }
  }

  let currentNowMs = clockFn ? (Number.isFinite(clockFn()) ? clockFn() : initialNowMs) : initialNowMs;
  let food = initialFood;
  let drink = initialDrink;
  let revision = 0;
  let stomachRequestCount = 0;
  let lastStomachRequestAtMs = null;
  let filter = defaultFilter();
  let history = [];
  const activeBuffs = new Map();
  const subscribers = new Set();

  function makeBuffDisplay() {
    return new BuffDisplayModel({
      maxBuffs: Math.min(maxActiveBuffs, 64),
      maxDebuffs: 4,
      maxStates: 8,
      maxTotal: Math.min(Math.max(maxActiveBuffs, 1), 64),
      blinkThresholdMs: CHEF_STOMACH_LIMITS.blinkThresholdMs,
      clock: () => currentNowMs,
    });
  }

  let buffDisplay = makeBuffDisplay();

  function pushHistory(event) {
    history.push(
      deepFreeze({
        ...event,
        atMs: currentNowMs,
      }),
    );
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
  }

  function resolveClockCandidate(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs !== 'number' || !Number.isFinite(explicitNowMs)) return null;
      return explicitNowMs;
    }
    if (clockFn) {
      const val = clockFn();
      if (typeof val === 'number' && Number.isFinite(val)) return val;
    }
    return currentNowMs;
  }

  function decayStomachValues(baseFood, baseDrink, elapsedMs) {
    if (elapsedMs <= 0) return { food: baseFood, drink: baseDrink };
    const elapsedMinutes = elapsedMs / 60_000;
    const nextFood = clamp(baseFood - elapsedMinutes * foodDecayPerMinute, 0, foodMax);
    const nextDrink = clamp(baseDrink - elapsedMinutes * drinkDecayPerMinute, 0, drinkMax);
    return {
      food: nextFood < DECAY_EPSILON ? 0 : nextFood,
      drink: nextDrink < DECAY_EPSILON ? 0 : nextDrink,
    };
  }

  function advanceTo(targetNowMs) {
    const candidate = resolveClockCandidate(targetNowMs);
    if (candidate === null || candidate < currentNowMs) return false;
    const elapsedMs = candidate - currentNowMs;
    let changed = false;

    if (elapsedMs > 0) {
      const decayed = decayStomachValues(food, drink, elapsedMs);
      if (Math.abs(decayed.food - food) > DECAY_EPSILON || Math.abs(decayed.drink - drink) > DECAY_EPSILON) {
        food = decayed.food;
        drink = decayed.drink;
        changed = true;
      }
      currentNowMs = candidate;
    }

    const expiredIds = [];
    for (const [id, buff] of activeBuffs) {
      if (currentNowMs >= buff.expiresAtMs) {
        expiredIds.push(id);
      }
    }
    for (const id of expiredIds) {
      const buff = activeBuffs.get(id);
      activeBuffs.delete(id);
      buffDisplay.remove(id);
      pushHistory({ type: 'buff_expired', id, buffGroup: buff.buffGroup, kind: buff.kind });
      changed = true;
    }
    if (expiredIds.length > 0) {
      buffDisplay.prune(currentNowMs);
    }

    if (changed) revision += 1;
    return changed;
  }

  function buildSnapshot(explicitNowMs) {
    let evalNow = currentNowMs;
    let evalFood = food;
    let evalDrink = drink;

    if (explicitNowMs !== undefined && typeof explicitNowMs === 'number' && Number.isFinite(explicitNowMs) && explicitNowMs > currentNowMs) {
      evalNow = explicitNowMs;
      const decayed = decayStomachValues(food, drink, explicitNowMs - currentNowMs);
      evalFood = decayed.food;
      evalDrink = decayed.drink;
    }

    const roundedFood = roundValue(evalFood, 2);
    const roundedDrink = roundValue(evalDrink, 2);
    const foodPct = roundValue(clamp((roundedFood / foodMax) * 100, 0, 100), 1);
    const drinkPct = roundValue(clamp((roundedDrink / drinkMax) * 100, 0, 100), 1);
    const totalPct = roundValue(clamp(((roundedFood + roundedDrink) / (foodMax + drinkMax)) * 100, 0, 100), 1);

    const projectedBuffs = [];
    const activeTotals = {};
    let activeFoodBuffs = 0;
    let activeDrinkBuffs = 0;

    for (const buff of activeBuffs.values()) {
      if (evalNow >= buff.expiresAtMs) continue;
      const remainingMs = Math.max(0, buff.expiresAtMs - evalNow);
      const remainingPct = buff.durationMs > 0
        ? roundValue(clamp((remainingMs / buff.durationMs) * 100, 0, 100), 1)
        : 0;
      if (buff.kind === 'drink') activeDrinkBuffs += 1;
      else activeFoodBuffs += 1;

      for (const [statKey, val] of Object.entries(buff.stats)) {
        activeTotals[statKey] = roundValue((activeTotals[statKey] ?? 0) + val, 2);
      }

      projectedBuffs.push({
        id: buff.id,
        name: buff.name,
        kind: buff.kind,
        category: buff.category,
        buffGroup: buff.buffGroup,
        conflictsWith: [...buff.conflictsWith],
        filling: buff.filling,
        quality: buff.quality,
        appliedAtMs: buff.appliedAtMs,
        durationMs: buff.durationMs,
        expiresAtMs: buff.expiresAtMs,
        remainingMs,
        remainingPct,
        blinking: remainingMs <= CHEF_STOMACH_LIMITS.blinkThresholdMs,
        stats: { ...buff.stats },
      });
    }

    projectedBuffs.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'food' ? -1 : 1;
      if (a.expiresAtMs !== b.expiresAtMs) return a.expiresAtMs - b.expiresAtMs;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    const recipes = [...recipeMap.values()];
    const filteredRecipes = recipes.filter((r) => recipeMatchesFilter(r, filter));

    return deepFreeze({
      nowMs: evalNow,
      revision,
      stomach: {
        food: roundedFood,
        foodMax,
        foodPct,
        foodDecayPerMinute,
        drink: roundedDrink,
        drinkMax,
        drinkPct,
        drinkDecayPerMinute,
        totalPct,
      },
      activeBuffs: projectedBuffs,
      buffDisplay: buffDisplay.getDisplay({ now: evalNow }),
      activeTotals,
      counts: {
        activeBuffs: projectedBuffs.length,
        activeFoodBuffs,
        activeDrinkBuffs,
        recipes: recipes.length,
        filteredRecipes: filteredRecipes.length,
        stomachRequests: stomachRequestCount,
        history: history.length,
      },
      filter: { ...filter },
      recipes,
      filteredRecipes,
      lastStomachRequestAtMs,
      history: [...history],
      limits: CHEF_STOMACH_LIMITS,
    });
  }

  function emit(snapshot) {
    if (subscribers.size === 0) return;
    const snap = snapshot ?? buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber failures so runtime state stays consistent.
      }
    }
  }

  function resolveConsumable(input, expectedKind) {
    if (typeof input === 'string') {
      if (!isSafeKey(input)) {
        return fail('invalid_key', 'Item id must match SAFE_KEY_RE and not be forbidden');
      }
      const recipe = recipeMap.get(input);
      if (!recipe) {
        return fail('unknown_recipe', `Unknown recipe id: ${sanitizeText(input, 48)}`);
      }
      if (recipe.kind !== expectedKind) {
        return fail(
          'wrong_slot',
          `Item ${recipe.id} is a ${recipe.kind} and cannot be consumed as ${expectedKind}`,
        );
      }
      return { ok: true, item: recipe, replaceExisting: true };
    }

    if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
      return fail('invalid_item', 'Consumable must be a recipe id or plain object without forbidden keys');
    }

    const baseRecipe = typeof input.id === 'string' && isSafeKey(input.id) ? recipeMap.get(input.id) : null;
    const id = input.id !== undefined ? input.id : baseRecipe?.id;
    if (!isSafeKey(id)) {
      return fail('invalid_key', 'Consumable id must match SAFE_KEY_RE and not be forbidden');
    }
    if (input.kind !== undefined && input.kind !== expectedKind) {
      return fail('wrong_slot', `Item ${id} has kind ${sanitizeText(String(input.kind), 16)}, expected ${expectedKind}`);
    }

    const buffGroup = input.buffGroup !== undefined ? input.buffGroup : (baseRecipe?.buffGroup ?? id);
    if (!isSafeKey(buffGroup)) {
      return fail('invalid_key', 'buffGroup must match SAFE_KEY_RE and not be forbidden');
    }

    const rawFilling = input.filling !== undefined ? input.filling : (baseRecipe?.filling ?? 0);
    if (typeof rawFilling !== 'number' || !Number.isFinite(rawFilling) || rawFilling < 0 || rawFilling > CHEF_STOMACH_LIMITS.maxFilling) {
      return fail('invalid_value', 'filling must be a finite number in [0, 100]');
    }

    const rawDuration = input.durationMs !== undefined
      ? input.durationMs
      : (baseRecipe?.durationMs ?? CHEF_STOMACH_LIMITS.defaultDurationMs);
    if (typeof rawDuration !== 'number' || !Number.isFinite(rawDuration) || rawDuration <= 0 || rawDuration > CHEF_STOMACH_LIMITS.maxDurationMs) {
      return fail('invalid_value', 'durationMs must be a positive finite number within limits');
    }

    const rawQuality = input.quality !== undefined ? input.quality : (baseRecipe?.quality ?? 50);
    if (typeof rawQuality !== 'number' || !Number.isFinite(rawQuality) || rawQuality < 0 || rawQuality > CHEF_STOMACH_LIMITS.maxQuality) {
      return fail('invalid_value', 'quality must be a finite number in [0, 100]');
    }

    const statsRes = input.stats !== undefined
      ? normalizeStatsMap(input.stats)
      : { ok: true, stats: baseRecipe ? { ...baseRecipe.stats } : {} };
    if (!statsRes.ok) return statsRes;

    const conflictsRes = input.conflictsWith !== undefined
      ? normalizeConflictsList(input.conflictsWith)
      : { ok: true, conflicts: baseRecipe ? [...baseRecipe.conflictsWith] : [] };
    if (!conflictsRes.ok) return conflictsRes;

    let finalQuality = roundValue(rawQuality, 2);
    let finalDurationMs = Math.round(rawDuration);
    let finalStats = statsRes.stats;

    if (input.ingredientStats !== undefined) {
      const calcRes = calculateRecipeStats(
        {
          stats: statsRes.stats,
          durationMs: rawDuration,
          quality: rawQuality,
          ingredients: baseRecipe?.ingredients ?? input.ingredients ?? [],
        },
        input.ingredientStats,
      );
      if (!calcRes.ok) return calcRes;
      finalQuality = calcRes.quality;
      finalDurationMs = calcRes.durationMs;
      finalStats = { ...calcRes.stats };
    }

    const category = VALID_ITEM_CATEGORIES.has(input.category)
      ? input.category
      : (baseRecipe?.category ?? (expectedKind === 'drink' ? 'drink' : 'food'));

    return {
      ok: true,
      replaceExisting: input.replaceExisting !== false,
      item: {
        id,
        name: sanitizeText(input.name ?? baseRecipe?.name ?? id, CHEF_STOMACH_LIMITS.maxTextLength) || id,
        kind: expectedKind,
        category,
        buffGroup,
        conflictsWith: conflictsRes.conflicts,
        filling: roundValue(rawFilling, 2),
        durationMs: finalDurationMs,
        quality: finalQuality,
        stats: finalStats,
      },
    };
  }

  function consumeInSlot(input, expectedKind) {
    advanceTo();
    const resolved = resolveConsumable(input, expectedKind);
    if (!resolved.ok) return resolved;
    const { item, replaceExisting } = resolved;

    const currentFill = expectedKind === 'drink' ? drink : food;
    const maxFill = expectedKind === 'drink' ? drinkMax : foodMax;
    if (item.filling > 0 && currentFill + item.filling > maxFill + DECAY_EPSILON) {
      return fail(
        'stomach_full',
        `${expectedKind === 'drink' ? 'Drink' : 'Food'} stomach is too full`,
        {
          slot: expectedKind,
          current: roundValue(currentFill, 2),
          max: maxFill,
          available: roundValue(Math.max(0, maxFill - currentFill), 2),
          required: item.filling,
        },
      );
    }

    // Detect mutually exclusive conflicts (same buffGroup, explicit conflictsWith, or same id).
    const conflictIds = [];
    for (const [existingId, existing] of activeBuffs) {
      const sameId = existingId === item.id;
      const sameGroup = existing.buffGroup === item.buffGroup;
      const newExcludesExisting = item.conflictsWith.includes(existingId) || item.conflictsWith.includes(existing.buffGroup);
      const existingExcludesNew = existing.conflictsWith.includes(item.id) || existing.conflictsWith.includes(item.buffGroup);
      if (sameId || sameGroup || newExcludesExisting || existingExcludesNew) {
        conflictIds.push(existingId);
      }
    }

    if (conflictIds.length > 0 && !replaceExisting) {
      return fail('buff_conflict', 'Active buff conflicts with requested consumable', {
        conflicts: conflictIds,
      });
    }

    for (const cid of conflictIds) {
      activeBuffs.delete(cid);
      buffDisplay.remove(cid);
    }

    // Enforce bounded active buff cap by evicting soonest-expiring buff.
    while (activeBuffs.size >= maxActiveBuffs) {
      let victimId = null;
      let victimExp = Infinity;
      for (const [bid, b] of activeBuffs) {
        if (b.expiresAtMs < victimExp || (b.expiresAtMs === victimExp && bid < victimId)) {
          victimId = bid;
          victimExp = b.expiresAtMs;
        }
      }
      if (victimId === null) break;
      activeBuffs.delete(victimId);
      buffDisplay.remove(victimId);
      pushHistory({ type: 'buff_evicted', id: victimId });
    }

    const nextFill = clamp(currentFill + item.filling, 0, maxFill);
    if (expectedKind === 'drink') drink = nextFill;
    else food = nextFill;

    const appliedAtMs = currentNowMs;
    const expiresAtMs = appliedAtMs + item.durationMs;
    const buffEntry = {
      id: item.id,
      name: item.name,
      kind: expectedKind,
      category: item.category,
      buffGroup: item.buffGroup,
      conflictsWith: [...item.conflictsWith],
      filling: item.filling,
      quality: item.quality,
      appliedAtMs,
      durationMs: item.durationMs,
      expiresAtMs,
      stats: { ...item.stats },
    };

    activeBuffs.set(item.id, buffEntry);
    buffDisplay.upsert({
      id: item.id,
      name: item.name,
      group: item.buffGroup,
      kind: 'buff',
      stacks: 1,
      priority: expectedKind === 'food' ? 20 : 10,
      appliedAtMs,
      expiresAtMs,
      visible: true,
    }, { now: currentNowMs });

    pushHistory({
      type: expectedKind === 'drink' ? 'consume_drink' : 'consume_food',
      id: item.id,
      buffGroup: item.buffGroup,
      filling: item.filling,
      replacedBuffIds: conflictIds,
    });

    revision += 1;
    const snapshot = buildSnapshot();
    emit(snapshot);

    const projectedBuff = snapshot.activeBuffs.find((b) => b.id === item.id) ?? null;
    return deepFreeze({
      ok: true,
      buff: projectedBuff,
      replacedBuffIds: conflictIds,
      stomach: snapshot.stomach,
      snapshot,
    });
  }

  function consumeFood(item) {
    return consumeInSlot(item, 'food');
  }

  function consumeDrink(item) {
    return consumeInSlot(item, 'drink');
  }

  function setStomach(nextFood, nextDrink) {
    if (nextFood === undefined && nextDrink === undefined) {
      return fail('invalid_stomach', 'At least one of food or drink must be provided');
    }
    if (nextFood !== undefined && (typeof nextFood !== 'number' || !Number.isFinite(nextFood))) {
      return fail('invalid_value', 'food must be a finite number');
    }
    if (nextDrink !== undefined && (typeof nextDrink !== 'number' || !Number.isFinite(nextDrink))) {
      return fail('invalid_value', 'drink must be a finite number');
    }

    advanceTo();
    if (nextFood !== undefined) food = clamp(nextFood, 0, foodMax);
    if (nextDrink !== undefined) drink = clamp(nextDrink, 0, drinkMax);
    pushHistory({ type: 'set_stomach', food: roundValue(food, 2), drink: roundValue(drink, 2) });
    revision += 1;
    const snapshot = buildSnapshot();
    emit(snapshot);
    return deepFreeze({ ok: true, stomach: snapshot.stomach, snapshot });
  }

  function setFilter(input) {
    if (typeof input === 'string') {
      filter = {
        ...filter,
        query: sanitizeText(input, CHEF_STOMACH_LIMITS.maxFilterLength),
      };
    } else if (isPlainObject(input) && !hasForbiddenOwnKey(input)) {
      const next = { ...filter };
      if (input.query !== undefined) {
        if (typeof input.query !== 'string') {
          return fail('invalid_filter', 'filter.query must be a string');
        }
        next.query = sanitizeText(input.query, CHEF_STOMACH_LIMITS.maxFilterLength);
      }
      if (input.category !== undefined) {
        if (!VALID_CATEGORIES.has(input.category)) {
          return fail('invalid_filter', 'Unsupported filter category');
        }
        next.category = input.category;
      }
      if (input.kind !== undefined) {
        if (!VALID_KINDS.has(input.kind)) {
          return fail('invalid_filter', 'Unsupported filter kind');
        }
        next.kind = input.kind;
      }
      if (input.skill !== undefined) {
        if (typeof input.skill !== 'string') {
          return fail('invalid_filter', 'filter.skill must be a string');
        }
        next.skill = sanitizeText(input.skill, CHEF_STOMACH_LIMITS.maxFilterLength);
      }
      filter = next;
    } else {
      return fail('invalid_filter', 'filter must be a string or plain object');
    }

    revision += 1;
    const snapshot = buildSnapshot();
    emit(snapshot);
    return deepFreeze({ ok: true, filter: snapshot.filter, snapshot });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) {
      return fail('invalid_message', 'message must be a plain object without forbidden keys');
    }
    const type = msg.type;
    if (typeof type !== 'string' || isForbiddenKey(type)) {
      return fail('invalid_message', 'message.type must be a valid string');
    }

    if (type === 'StomachRequestMessage') {
      advanceTo();
      stomachRequestCount += 1;
      lastStomachRequestAtMs = currentNowMs;
      pushHistory({ type: 'stomach_request', count: stomachRequestCount });
      revision += 1;
      const snapshot = buildSnapshot();
      emit(snapshot);
      return deepFreeze({
        ok: true,
        type: 'StomachRequestMessage',
        requestCount: stomachRequestCount,
        requestedAtMs: currentNowMs,
        stomach: snapshot.stomach,
        requestPacketByteLength: encodeStomachRequestPacket().byteLength,
        snapshot,
      });
    }

    if (type === 'StomachUpdate' || type === 'StomachSnapshot') {
      return setStomach(msg.food, msg.drink);
    }

    if (type === 'ConsumeFood') {
      return consumeFood(msg.item ?? msg.id);
    }

    if (type === 'ConsumeDrink') {
      return consumeDrink(msg.item ?? msg.id);
    }

    if (msg.objectTag === 'PLAY' && typeof msg.foodCurrent === 'number' && Number.isFinite(msg.foodCurrent)) {
      return setStomach(msg.foodCurrent, undefined);
    }

    return fail('unsupported_message', `Unsupported message type: ${sanitizeText(type, 48)}`);
  }

  function applyPacket(bytes) {
    const safeBytes = toSafeUint8Array(bytes);
    if (!safeBytes) {
      return fail('invalid_packet', 'Packet must be a non-detached Uint8Array within size limits');
    }
    if (safeBytes.byteLength < 6) {
      return fail('protocol_error', 'Packet shorter than 6-byte GameNetworkMessage header');
    }

    const memberCount = readU16LE(safeBytes, 0);
    const opcodeVal = readU32LE(safeBytes, 2);

    try {
      if (opcodeVal === STOMACH_REQUEST_OPCODE) {
        if (memberCount !== 1 || safeBytes.byteLength !== 6) {
          return fail('protocol_error', 'Invalid StomachRequestMessage framing');
        }
        const parsed = parseStomachRequestMessage(safeBytes);
        return applyMessage(parsed);
      }

      const objMsg = parseParityObjectMessage(safeBytes);
      if (objMsg !== undefined) {
        return applyMessage(objMsg);
      }

      const wireMsg = parseParityMessage(safeBytes);
      if (wireMsg !== undefined) {
        return applyMessage(wireMsg);
      }

      return fail('unsupported_opcode', `Unhandled opcode: 0x${opcodeVal.toString(16)}`);
    } catch (err) {
      return fail('protocol_error', err?.message ? sanitizeText(String(err.message), 96) : 'Malformed packet');
    }
  }

  function tick(nowMs) {
    if (nowMs !== undefined && (typeof nowMs !== 'number' || !Number.isFinite(nowMs))) {
      return buildSnapshot();
    }
    const changed = advanceTo(nowMs);
    const snapshot = buildSnapshot();
    if (changed) emit(snapshot);
    return snapshot;
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers) {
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
    currentNowMs = clockFn ? (Number.isFinite(clockFn()) ? clockFn() : initialNowMs) : initialNowMs;
    food = initialFood;
    drink = initialDrink;
    stomachRequestCount = 0;
    lastStomachRequestAtMs = null;
    filter = defaultFilter();
    history = [];
    activeBuffs.clear();
    buffDisplay = makeBuffDisplay();
    revision += 1;
    const snapshot = buildSnapshot();
    emit(snapshot);
    return snapshot;
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    consumeFood,
    consumeDrink,
    setStomach,
    setFilter,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

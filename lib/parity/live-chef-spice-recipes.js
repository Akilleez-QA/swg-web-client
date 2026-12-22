// Classic SWG Source Chef Food, Drink & Spice Meal Loadout Planner runtime.
// Wired to canonical lib/parity/ exports:
//   - economy-messages.js (ECONOMY_MESSAGE_NAMES, AUCTION_RESULT_NAMES, parseEconomyMessage)
//   - ui-mediators.js     (BuffDisplayModel, SWG_BUFF_LIMITS, SAFE_KEY_RE)
//   - index.js            (getParityCoverageSummary, getParityWireOwner, parseParityMessage)
//
// Pure browser ES module: zero node:* imports, zero DOM globals, deterministic
// with injectable opts.clock / initialNowMs starting at 0, monotonic tick(nowMs).

import {
  AUCTION_RESULT_NAMES,
  ECONOMY_MESSAGE_NAMES,
  parseEconomyMessage,
} from './economy-messages.js';
import {
  getParityCoverageSummary,
  getParityWireOwner,
  parseParityMessage,
} from './index.js';
import {
  BuffDisplayModel,
  SAFE_KEY_RE,
  SWG_BUFF_LIMITS,
} from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const CHEF_SPICE_LIMITS = Object.freeze({
  defaultMaxFood: 100,
  defaultMaxDrink: 100,
  minStomachCap: 10,
  maxStomachCap: 500,
  maxActiveCourses: 24,
  maxSavedPlans: 24,
  maxSavedPlansCap: 100,
  maxSubscribers: 64,
  maxHistory: 64,
  maxPlanNameLength: 64,
  maxPacketBytes: 65_536,
  blinkThresholdMs: SWG_BUFF_LIMITS.blinkThresholdMs,
});

export const CHEF_SPICE_PHASES = Object.freeze(['idle', 'boost', 'downer']);

export const CHEF_ITEM_KINDS = Object.freeze(['food', 'drink', 'spice']);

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

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function sanitizeText(value, maxLength = CHEF_SPICE_LIMITS.maxPlanNameLength) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0
    ? maxLength
    : CHEF_SPICE_LIMITS.maxPlanNameLength;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function round2(value) {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function computeBuffValue(stats) {
  if (!stats || typeof stats !== 'object') return 0;
  let total = 0;
  for (const key of Object.keys(stats)) {
    const val = stats[key];
    if (Number.isFinite(val) && val > 0) total += val;
  }
  return round2(total);
}

function computeEfficiency(buffValue, filling) {
  if (!Number.isFinite(buffValue) || buffValue <= 0) return 0;
  if (!Number.isFinite(filling) || filling <= 0) return round2(buffValue);
  return round2(buffValue / filling);
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function slugifyPlanName(name) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (!slug || FORBIDDEN_KEYS.has(slug)) return 'plan';
  return slug;
}

function makeCatalogItem(def) {
  const buffValue = computeBuffValue(def.kind === 'spice' ? def.boostStats : def.stats);
  const filling = def.kind === 'spice' ? 0 : def.filling;
  const efficiency = def.kind === 'spice' ? 0 : computeEfficiency(buffValue, filling);
  return deepFreeze({
    id: def.id,
    name: def.name,
    kind: def.kind,
    buffGroup: def.buffGroup,
    filling,
    durationMs: def.kind === 'spice' ? def.boostDurationMs : def.durationMs,
    boostDurationMs: def.kind === 'spice' ? def.boostDurationMs : 0,
    downerDurationMs: def.kind === 'spice' ? def.downerDurationMs : 0,
    stats: def.kind === 'spice' ? { ...def.boostStats } : { ...def.stats },
    downerStats: def.kind === 'spice' ? { ...def.downerStats } : {},
    buffValue,
    efficiency,
    marketCategory: def.marketCategory,
  });
}

const RAW_CATALOG = [
  // --- Classic SWG Source Drinks ---
  {
    id: 'brandy',
    name: 'Brandy',
    kind: 'drink',
    buffGroup: 'mind_focus',
    filling: 20,
    durationMs: 30 * 60 * 1000,
    stats: { mind: 250, focus: 120 },
    marketCategory: 'drink',
  },
  {
    id: 'vasarian_brandy',
    name: 'Vasarian Brandy',
    kind: 'drink',
    buffGroup: 'mind_focus',
    filling: 25,
    durationMs: 40 * 60 * 1000,
    stats: { mind: 650, focus: 220, willpower: 150 },
    marketCategory: 'drink',
  },
  {
    id: 'bespin_port',
    name: 'Bespin Port',
    kind: 'drink',
    buffGroup: 'crafting_experimentation',
    filling: 25,
    durationMs: 45 * 60 * 1000,
    stats: { experimentation: 12, assembly: 8, crafting_luck: 10 },
    marketCategory: 'drink',
  },
  {
    id: 'ruby_bliel',
    name: 'Ruby Bliel',
    kind: 'drink',
    buffGroup: 'mind_regen',
    filling: 18,
    durationMs: 30 * 60 * 1000,
    stats: { mind_regen: 180, willpower: 240 },
    marketCategory: 'drink',
  },
  {
    id: 'flameout',
    name: 'Flameout',
    kind: 'drink',
    buffGroup: 'accuracy_drink',
    filling: 22,
    durationMs: 40 * 60 * 1000,
    stats: { ranged_accuracy: 18, attack_speed: 14, action: 220 },
    marketCategory: 'drink',
  },
  {
    id: 'corellian_ale',
    name: 'Corellian Ale',
    kind: 'drink',
    buffGroup: 'entertain_drink',
    filling: 20,
    durationMs: 45 * 60 * 1000,
    stats: { entertainment_healing: 22, inspire_power: 18, mind: 160 },
    marketCategory: 'drink',
  },
  {
    id: 'breath_of_heaven',
    name: 'Breath of Heaven',
    kind: 'drink',
    buffGroup: 'defense_drink',
    filling: 24,
    durationMs: 40 * 60 * 1000,
    stats: { dodge: 18, defense_vs_blind: 12, constitution: 150 },
    marketCategory: 'drink',
  },
  {
    id: 'garrmorls_grog',
    name: "Garrmorl's Grog",
    kind: 'drink',
    buffGroup: 'burst_run',
    filling: 20,
    durationMs: 30 * 60 * 1000,
    stats: { burst_run_efficiency: 25, quickness: 180 },
    marketCategory: 'drink',
  },

  // --- Classic SWG Source Foods ---
  {
    id: 'pikatta_pie',
    name: 'Pikatta Pie',
    kind: 'food',
    buffGroup: 'dodge',
    filling: 25,
    durationMs: 45 * 60 * 1000,
    stats: { dodge: 32, agility: 180 },
    marketCategory: 'food',
  },
  {
    id: 'synthsteak',
    name: 'Synthsteak',
    kind: 'food',
    buffGroup: 'melee_accuracy',
    filling: 30,
    durationMs: 60 * 60 * 1000,
    stats: { melee_accuracy: 28, melee_defense: 18, strength: 260 },
    marketCategory: 'food',
  },
  {
    id: 'vercupti',
    name: 'Vercupti',
    kind: 'food',
    buffGroup: 'wound_resist',
    filling: 35,
    durationMs: 60 * 60 * 1000,
    stats: { health: 520, action: 480, mind: 320 },
    marketCategory: 'food',
  },
  {
    id: 'air_cake',
    name: 'Air Cake',
    kind: 'food',
    buffGroup: 'incap_recovery',
    filling: 15,
    durationMs: 40 * 60 * 1000,
    stats: { incap_recovery: 45, quickness: 140, stamina: 120 },
    marketCategory: 'dessert',
  },
  {
    id: 'bivoli_tempari',
    name: 'Bivoli Tempari',
    kind: 'food',
    buffGroup: 'health_armor',
    filling: 30,
    durationMs: 60 * 60 * 1000,
    stats: { health: 680, constitution: 240, armor_mitigation: 14 },
    marketCategory: 'food',
  },
  {
    id: 'pyollian_cake',
    name: 'Pyollian Cake',
    kind: 'food',
    buffGroup: 'crafting_assembly',
    filling: 20,
    durationMs: 45 * 60 * 1000,
    stats: { assembly: 18, experimentation: 6, precision: 140 },
    marketCategory: 'dessert',
  },
  {
    id: 'kanali_wafers',
    name: 'Kanali Wafers',
    kind: 'food',
    buffGroup: 'entertain_food',
    filling: 18,
    durationMs: 45 * 60 * 1000,
    stats: { entertainment_healing: 26, mind_heal: 180, willpower: 140 },
    marketCategory: 'dessert',
  },
  {
    id: 'exo_protein_wafers',
    name: 'Exo-Protein Wafers',
    kind: 'food',
    buffGroup: 'ham_regen',
    filling: 20,
    durationMs: 40 * 60 * 1000,
    stats: { health_regen: 140, action_regen: 140, stamina: 160 },
    marketCategory: 'food',
  },
  {
    id: 'veghash',
    name: 'Veghash',
    kind: 'food',
    buffGroup: 'health_armor',
    filling: 22,
    durationMs: 30 * 60 * 1000,
    stats: { health: 280, constitution: 110 },
    marketCategory: 'food',
  },
  {
    id: 'blood_chowder',
    name: 'Blood Chowder',
    kind: 'food',
    buffGroup: 'pvp_resist',
    filling: 28,
    durationMs: 45 * 60 * 1000,
    stats: { poison_resist: 24, disease_resist: 24, bleed_resist: 20, defense_vs_stun: 16 },
    marketCategory: 'food',
  },

  // --- Classic SWG Source Spices ---
  {
    id: 'muon_gold',
    name: 'Muon Gold',
    kind: 'spice',
    buffGroup: 'spice',
    boostDurationMs: 10 * 60 * 1000,
    downerDurationMs: 3 * 60 * 1000,
    boostStats: { mind: 600, focus: 350, willpower: 350 },
    downerStats: { mind: -250, focus: -150, willpower: -150 },
    marketCategory: 'spice',
  },
  {
    id: 'neutrinio_pixey',
    name: 'Neutrinio Pixey',
    kind: 'spice',
    buffGroup: 'spice',
    boostDurationMs: 10 * 60 * 1000,
    downerDurationMs: 3 * 60 * 1000,
    boostStats: { health: 500, action: 500, quickness: 200 },
    downerStats: { health: -220, action: -220, quickness: -90 },
    marketCategory: 'spice',
  },
  {
    id: 'neutron_pixey',
    name: 'Neutron Pixey',
    kind: 'spice',
    buffGroup: 'spice',
    boostDurationMs: 10 * 60 * 1000,
    downerDurationMs: 3 * 60 * 1000,
    boostStats: { health: 550, action: 550, strength: 220, agility: 220 },
    downerStats: { health: -240, action: -240, strength: -100, agility: -100 },
    marketCategory: 'spice',
  },
  {
    id: 'booster_blue',
    name: 'Booster Blue',
    kind: 'spice',
    buffGroup: 'spice',
    boostDurationMs: 8 * 60 * 1000,
    downerDurationMs: 150 * 1000,
    boostStats: { action: 650, quickness: 300, stamina: 260 },
    downerStats: { action: -280, quickness: -120, stamina: -100 },
    marketCategory: 'spice',
  },
  {
    id: 'shadow_paw',
    name: 'Shadow Paw',
    kind: 'spice',
    buffGroup: 'spice',
    boostDurationMs: 8 * 60 * 1000,
    downerDurationMs: 3 * 60 * 1000,
    boostStats: { dodge: 20, defense_vs_knockdown: 18, agility: 240 },
    downerStats: { dodge: -10, defense_vs_knockdown: -8, agility: -110 },
    marketCategory: 'spice',
  },
  {
    id: 'yarrock',
    name: 'Yarrock',
    kind: 'spice',
    buffGroup: 'spice',
    boostDurationMs: 10 * 60 * 1000,
    downerDurationMs: 3 * 60 * 1000,
    boostStats: { constitution: 300, focus: 220, crafting_luck: 8 },
    downerStats: { constitution: -120, focus: -100, crafting_luck: -4 },
    marketCategory: 'spice',
  },
];

export const CHEF_SPICE_CATALOG = deepFreeze(RAW_CATALOG.map(makeCatalogItem));

const CATALOG_BY_ID = new Map(CHEF_SPICE_CATALOG.map((item) => [item.id, item]));

export const CHEF_ROLE_PRESETS = deepFreeze([
  {
    id: 'pve_solo',
    label: 'PvE Solo',
    description: 'Balanced dodge, melee accuracy, regen, and mind sustain for solo hunting.',
    itemIds: ['pikatta_pie', 'synthsteak', 'exo_protein_wafers', 'vasarian_brandy', 'ruby_bliel'],
    recommendedSpiceId: 'neutrinio_pixey',
  },
  {
    id: 'raid_tank',
    label: 'Raid Tank',
    description: 'Maximum health pool, armor mitigation, wound resist, and defense sustain.',
    itemIds: ['bivoli_tempari', 'vercupti', 'air_cake', 'breath_of_heaven', 'vasarian_brandy', 'ruby_bliel'],
    recommendedSpiceId: 'neutron_pixey',
  },
  {
    id: 'crafter',
    label: 'Crafter',
    description: 'Experimentation and assembly focus with mind pool support for long sessions.',
    itemIds: ['pyollian_cake', 'air_cake', 'bespin_port', 'brandy'],
    recommendedSpiceId: 'yarrock',
  },
  {
    id: 'entertainer',
    label: 'Entertainer',
    description: 'Inspiration power, mind regeneration, and entertainment healing loadout.',
    itemIds: ['kanali_wafers', 'air_cake', 'corellian_ale', 'vasarian_brandy', 'ruby_bliel'],
    recommendedSpiceId: 'muon_gold',
  },
  {
    id: 'pvp',
    label: 'PvP',
    description: 'Wound and status resistance paired with ranged accuracy, dodge, and mind buffer.',
    itemIds: ['vercupti', 'pikatta_pie', 'blood_chowder', 'flameout', 'vasarian_brandy', 'breath_of_heaven'],
    recommendedSpiceId: 'booster_blue',
  },
]);

const PRESET_BY_ID = new Map(CHEF_ROLE_PRESETS.map((preset) => [preset.id, preset]));
const PRESET_BY_LABEL = new Map(CHEF_ROLE_PRESETS.map((preset) => [preset.label.toLowerCase(), preset]));

export function computeItemEfficiency(item) {
  if (!item || typeof item !== 'object') return 0;
  const stats = item.kind === 'spice' ? (item.boostStats ?? item.stats) : item.stats;
  const buffValue = computeBuffValue(stats);
  if (item.kind === 'spice') return 0;
  return computeEfficiency(buffValue, item.filling);
}

export function getChefSpiceParityWiring() {
  const summary = getParityCoverageSummary();
  return deepFreeze({
    economyMessages: ECONOMY_MESSAGE_NAMES.length,
    auctionResultCodes: AUCTION_RESULT_NAMES.length,
    economyWireOwner: getParityWireOwner('AuctionQueryHeadersResponseMessage'),
    uiBuffMaxBuffs: SWG_BUFF_LIMITS.maxBuffs,
    uiBuffMaxDebuffs: SWG_BUFF_LIMITS.maxDebuffs,
    parityWireMessages: summary.wireMessages,
    parityControllerCodecs: summary.controllerCodecs,
  });
}

// Route an economy wire packet through parity index / economy-messages decoders.
export function parseChefEconomyPacket(packet) {
  if (!(packet instanceof Uint8Array)) {
    return fail('invalid_packet', 'packet must be a Uint8Array');
  }
  if (packet.byteLength > CHEF_SPICE_LIMITS.maxPacketBytes) {
    return fail('packet_too_large', 'packet exceeds maxPacketBytes');
  }
  if (packet.buffer?.detached) {
    return fail('detached_packet', 'packet backing storage is detached');
  }
  try {
    const view = new Uint8Array(packet.byteLength);
    view.set(packet);
    const decoded = parseEconomyMessage(view) ?? parseParityMessage(view);
    if (!decoded) {
      return fail('unknown_packet', 'unrecognized economy wire opcode');
    }
    return deepFreeze({ ok: true, message: decoded });
  } catch (err) {
    return fail('malformed_packet', err instanceof Error ? err.message : 'failed to decode packet');
  }
}

function aggregateCourseStats(courses, spiceState) {
  const totals = new Map();
  const addStats = (stats) => {
    if (!stats || typeof stats !== 'object') return;
    for (const key of Object.keys(stats)) {
      const val = stats[key];
      if (!Number.isFinite(val)) continue;
      totals.set(key, round2((totals.get(key) ?? 0) + val));
    }
  };
  for (const course of courses) {
    addStats(course.stats);
  }
  if (spiceState.phase === 'boost') {
    addStats(spiceState.boostStats);
  } else if (spiceState.phase === 'downer') {
    addStats(spiceState.downerStats);
  }
  const out = {};
  for (const key of [...totals.keys()].sort()) {
    const val = totals.get(key);
    if (val !== 0) out[key] = val;
  }
  return out;
}

function makeEmptySpiceState() {
  return {
    phase: 'idle',
    spiceId: null,
    name: null,
    startedAtMs: null,
    boostEndsAtMs: null,
    downerEndsAtMs: null,
    boostStats: {},
    downerStats: {},
  };
}

export function createChefSpiceRecipesRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;

  const initialRaw = options.initialNowMs !== undefined
    ? options.initialNowMs
    : (clockFn ? clockFn() : 0);
  const startNowMs = Number.isFinite(initialRaw) && initialRaw >= 0 ? initialRaw : 0;

  const maxSavedPlans = Number.isInteger(options.maxSavedPlans)
    && options.maxSavedPlans >= 1
    && options.maxSavedPlans <= CHEF_SPICE_LIMITS.maxSavedPlansCap
    ? options.maxSavedPlans
    : CHEF_SPICE_LIMITS.maxSavedPlans;

  let currentNowMs = startNowMs;
  let maxFood = CHEF_SPICE_LIMITS.defaultMaxFood;
  let maxDrink = CHEF_SPICE_LIMITS.defaultMaxDrink;

  if (Number.isFinite(options.maxFood) && options.maxFood >= CHEF_SPICE_LIMITS.minStomachCap && options.maxFood <= CHEF_SPICE_LIMITS.maxStomachCap) {
    maxFood = Math.trunc(options.maxFood);
  }
  if (Number.isFinite(options.maxDrink) && options.maxDrink >= CHEF_SPICE_LIMITS.minStomachCap && options.maxDrink <= CHEF_SPICE_LIMITS.maxStomachCap) {
    maxDrink = Math.trunc(options.maxDrink);
  }

  const defaultMaxFood = maxFood;
  const defaultMaxDrink = maxDrink;

  let nextCourseSeq = 1;
  let nextPlanSeq = 1;
  let activePresetId = null;

  /** @type {Array<object>} */
  let courses = [];
  let spiceState = makeEmptySpiceState();
  /** @type {Array<object>} */
  let savedPlans = [];
  /** @type {Array<object>} */
  let history = [];
  /** @type {Set<Function>} */
  const listeners = new Set();

  const buffDisplay = new BuffDisplayModel({
    maxBuffs: SWG_BUFF_LIMITS.maxBuffs,
    maxDebuffs: SWG_BUFF_LIMITS.maxDebuffs,
    blinkThresholdMs: CHEF_SPICE_LIMITS.blinkThresholdMs,
    clock: () => currentNowMs,
  });

  const parityWiring = getChefSpiceParityWiring();

  function recordHistory(event, detail = '') {
    history.push({
      atMs: currentNowMs,
      event,
      detail: sanitizeText(String(detail), 128),
    });
    if (history.length > CHEF_SPICE_LIMITS.maxHistory) {
      history.splice(0, history.length - CHEF_SPICE_LIMITS.maxHistory);
    }
  }

  function usedFill(kind) {
    let total = 0;
    for (const c of courses) {
      if (c.kind === kind) total += c.filling;
    }
    return total;
  }

  function syncCourseBuff(course) {
    buffDisplay.upsert({
      id: `meal:${course.courseId}`,
      name: course.name,
      group: course.buffGroup,
      kind: 'buff',
      stacks: 1,
      priority: course.kind === 'food' ? 20 : 15,
      appliedAtMs: course.consumedAtMs,
      expiresAtMs: course.expiresAtMs,
      visible: true,
    }, { now: currentNowMs });
  }

  function syncSpiceBuff() {
    buffDisplay.remove('spice:boost');
    buffDisplay.remove('spice:downer');
    if (spiceState.phase === 'boost' && spiceState.boostEndsAtMs !== null) {
      buffDisplay.upsert({
        id: 'spice:boost',
        name: `${spiceState.name} (Boost)`,
        group: 'spice',
        kind: 'buff',
        stacks: 1,
        priority: 30,
        appliedAtMs: spiceState.startedAtMs,
        expiresAtMs: spiceState.boostEndsAtMs,
        visible: true,
      }, { now: currentNowMs });
    } else if (spiceState.phase === 'downer' && spiceState.downerEndsAtMs !== null) {
      buffDisplay.upsert({
        id: 'spice:downer',
        name: `${spiceState.name} (Downer)`,
        group: 'spice_downer',
        kind: 'debuff',
        stacks: 1,
        priority: 35,
        appliedAtMs: spiceState.boostEndsAtMs,
        expiresAtMs: spiceState.downerEndsAtMs,
        visible: true,
      }, { now: currentNowMs });
    }
  }

  function buildSnapshot() {
    const foodUsed = usedFill('food');
    const drinkUsed = usedFill('drink');
    const totalStomachUsed = foodUsed + drinkUsed;

    let foodBuffValue = 0;
    let drinkBuffValue = 0;
    for (const c of courses) {
      if (c.kind === 'food') foodBuffValue += c.buffValue;
      else if (c.kind === 'drink') drinkBuffValue += c.buffValue;
    }
    const mealBuffValue = round2(foodBuffValue + drinkBuffValue);
    const spiceBoostValue = spiceState.phase === 'boost' ? computeBuffValue(spiceState.boostStats) : 0;
    const totalBuffValue = round2(mealBuffValue + spiceBoostValue);

    const activeCoursesView = courses.map((c) => ({
      courseId: c.courseId,
      itemId: c.itemId,
      name: c.name,
      kind: c.kind,
      buffGroup: c.buffGroup,
      filling: c.filling,
      buffValue: c.buffValue,
      efficiency: c.efficiency,
      stats: { ...c.stats },
      consumedAtMs: c.consumedAtMs,
      expiresAtMs: c.expiresAtMs,
      remainingMs: Math.max(0, c.expiresAtMs - currentNowMs),
    }));

    const boostRemainingMs = spiceState.phase === 'boost' && spiceState.boostEndsAtMs !== null
      ? Math.max(0, spiceState.boostEndsAtMs - currentNowMs)
      : 0;
    const downerRemainingMs = spiceState.phase === 'downer' && spiceState.downerEndsAtMs !== null
      ? Math.max(0, spiceState.downerEndsAtMs - currentNowMs)
      : 0;

    const spiceView = {
      phase: spiceState.phase,
      spiceId: spiceState.spiceId,
      name: spiceState.name,
      startedAtMs: spiceState.startedAtMs,
      boostEndsAtMs: spiceState.boostEndsAtMs,
      downerEndsAtMs: spiceState.downerEndsAtMs,
      boostRemainingMs,
      downerRemainingMs,
      remainingMs: spiceState.phase === 'boost'
        ? boostRemainingMs
        : spiceState.phase === 'downer'
          ? downerRemainingMs
          : 0,
      activeStats: spiceState.phase === 'boost'
        ? { ...spiceState.boostStats }
        : spiceState.phase === 'downer'
          ? { ...spiceState.downerStats }
          : {},
      boostStats: { ...spiceState.boostStats },
      downerStats: { ...spiceState.downerStats },
    };

    const rankedCatalog = CHEF_SPICE_CATALOG
      .filter((item) => item.kind !== 'spice')
      .map((item) => ({
        id: item.id,
        name: item.name,
        kind: item.kind,
        efficiency: item.efficiency,
        buffValue: item.buffValue,
        filling: item.filling,
      }))
      .sort((a, b) => b.efficiency - a.efficiency || a.id.localeCompare(b.id));

    const buffDisplayState = buffDisplay.getDisplay({ now: currentNowMs });

    const snap = {
      nowMs: currentNowMs,
      activePresetId,
      stomach: {
        foodUsed,
        maxFood,
        foodRemaining: Math.max(0, maxFood - foodUsed),
        foodPercent: maxFood > 0 ? round2(Math.min(100, (foodUsed / maxFood) * 100)) : 0,
        drinkUsed,
        maxDrink,
        drinkRemaining: Math.max(0, maxDrink - drinkUsed),
        drinkPercent: maxDrink > 0 ? round2(Math.min(100, (drinkUsed / maxDrink) * 100)) : 0,
      },
      activeCourses: activeCoursesView,
      spice: spiceView,
      efficiency: {
        foodBuffValue: round2(foodBuffValue),
        drinkBuffValue: round2(drinkBuffValue),
        mealBuffValue,
        spiceBoostValue,
        totalBuffValue,
        totalStomachUsed,
        foodEfficiency: computeEfficiency(foodBuffValue, foodUsed),
        drinkEfficiency: computeEfficiency(drinkBuffValue, drinkUsed),
        overallEfficiency: computeEfficiency(mealBuffValue, totalStomachUsed),
        topRankedItems: rankedCatalog.slice(0, 5),
      },
      totalStats: aggregateCourseStats(courses, spiceState),
      buffDisplay: {
        buffs: buffDisplayState.buffs,
        debuffs: buffDisplayState.debuffs,
        slots: buffDisplayState.slots,
        overflowBuffs: buffDisplayState.overflowBuffs,
        overflowDebuffs: buffDisplayState.overflowDebuffs,
      },
      savedPlans: savedPlans.map((p) => ({
        planId: p.planId,
        name: p.name,
        presetId: p.presetId,
        itemIds: [...p.itemIds],
        spiceId: p.spiceId,
        foodUsed: p.foodUsed,
        drinkUsed: p.drinkUsed,
        maxFood: p.maxFood,
        maxDrink: p.maxDrink,
        mealBuffValue: p.mealBuffValue,
        overallEfficiency: p.overallEfficiency,
        savedAtMs: p.savedAtMs,
      })),
      maxSavedPlans,
      catalog: CHEF_SPICE_CATALOG,
      presets: CHEF_ROLE_PRESETS,
      history: history.map((h) => ({ ...h })),
      wiring: parityWiring,
    };

    return deepFreeze(snap);
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    for (const listener of [...listeners]) {
      try {
        listener(snap);
      } catch {
        // Keep listener errors isolated from runtime state transitions.
      }
    }
  }

  function advanceTime(targetNowMs) {
    if (targetNowMs <= currentNowMs) return false;
    currentNowMs = targetNowMs;
    let changed = false;

    const remainingCourses = [];
    for (const course of courses) {
      if (currentNowMs >= course.expiresAtMs) {
        buffDisplay.remove(`meal:${course.courseId}`);
        recordHistory('course_expired', course.name);
        changed = true;
      } else {
        remainingCourses.push(course);
      }
    }
    courses = remainingCourses;

    if (spiceState.phase === 'boost' && spiceState.boostEndsAtMs !== null && currentNowMs >= spiceState.boostEndsAtMs) {
      if (spiceState.downerEndsAtMs !== null && currentNowMs >= spiceState.downerEndsAtMs) {
        const spiceName = spiceState.name;
        spiceState = makeEmptySpiceState();
        syncSpiceBuff();
        recordHistory('spice_cleared', `${spiceName} boost & downer expired`);
        changed = true;
      } else {
        spiceState = {
          ...spiceState,
          phase: 'downer',
        };
        syncSpiceBuff();
        recordHistory('spice_downer', spiceState.name);
        changed = true;
      }
    } else if (spiceState.phase === 'downer' && spiceState.downerEndsAtMs !== null && currentNowMs >= spiceState.downerEndsAtMs) {
      const spiceName = spiceState.name;
      spiceState = makeEmptySpiceState();
      syncSpiceBuff();
      recordHistory('spice_cleared', `${spiceName} downer ended`);
      changed = true;
    }

    buffDisplay.prune(currentNowMs);
    return changed;
  }

  function readClockIfNeeded() {
    if (!clockFn) return;
    const raw = clockFn();
    if (Number.isFinite(raw) && raw > currentNowMs) {
      advanceTime(raw);
    }
  }

  function setStomachLimits(limits) {
    readClockIfNeeded();
    if (!isPlainObject(limits) || hasForbiddenOwnKey(limits)) {
      return fail('invalid_limits', 'limits must be a plain object without forbidden keys');
    }
    const nextMaxFood = limits.maxFood !== undefined ? limits.maxFood : maxFood;
    const nextMaxDrink = limits.maxDrink !== undefined ? limits.maxDrink : maxDrink;

    if (typeof nextMaxFood !== 'number' || !Number.isFinite(nextMaxFood)
      || typeof nextMaxDrink !== 'number' || !Number.isFinite(nextMaxDrink)) {
      return fail('invalid_limits', 'stomach limits must be finite numbers');
    }

    const flooredFood = Math.trunc(nextMaxFood);
    const flooredDrink = Math.trunc(nextMaxDrink);
    if (flooredFood < CHEF_SPICE_LIMITS.minStomachCap || flooredFood > CHEF_SPICE_LIMITS.maxStomachCap
      || flooredDrink < CHEF_SPICE_LIMITS.minStomachCap || flooredDrink > CHEF_SPICE_LIMITS.maxStomachCap) {
      return fail(
        'limits_out_of_range',
        `stomach limits must be between ${CHEF_SPICE_LIMITS.minStomachCap} and ${CHEF_SPICE_LIMITS.maxStomachCap}`,
      );
    }

    const foodUsed = usedFill('food');
    const drinkUsed = usedFill('drink');
    if (flooredFood < foodUsed || flooredDrink < drinkUsed) {
      return fail('limits_below_used', 'cannot lower stomach cap below currently consumed fill', {
        foodUsed,
        drinkUsed,
      });
    }

    maxFood = flooredFood;
    maxDrink = flooredDrink;
    recordHistory('limits_updated', `food=${maxFood}, drink=${maxDrink}`);
    notify();
    return deepFreeze({ ok: true, maxFood, maxDrink });
  }

  function consumeItemInternal(itemId, consumeOpts = {}) {
    if (isForbiddenKey(itemId) || !isSafeKey(itemId)) {
      return fail('invalid_item_id', 'invalid item id');
    }
    const item = CATALOG_BY_ID.get(itemId);
    if (!item) {
      return fail('unknown_item', `unknown catalog item: ${itemId}`);
    }
    if (item.kind === 'spice') {
      return fail('item_is_spice', 'use applySpice for spice items');
    }

    const optsObj = isPlainObject(consumeOpts) ? consumeOpts : {};
    if (hasForbiddenOwnKey(optsObj)) {
      return fail('invalid_options', 'forbidden key in options');
    }
    const replaceExisting = optsObj.replaceExisting === true;

    const conflictIndex = courses.findIndex((c) => c.buffGroup === item.buffGroup);
    let replacedCourse = null;
    if (conflictIndex >= 0) {
      if (!replaceExisting) {
        const existing = courses[conflictIndex];
        return fail(
          'buff_group_conflict',
          `buff group "${item.buffGroup}" is already active via ${existing.name}`,
          {
            conflictGroup: item.buffGroup,
            existingCourseId: existing.courseId,
            existingItemId: existing.itemId,
          },
        );
      }
      replacedCourse = courses[conflictIndex];
    }

    const cap = item.kind === 'food' ? maxFood : maxDrink;
    const currentUsed = usedFill(item.kind);
    const freed = replacedCourse && replacedCourse.kind === item.kind ? replacedCourse.filling : 0;
    const projectedUsed = currentUsed - freed + item.filling;

    if (projectedUsed > cap) {
      return fail(
        'stomach_full',
        `${item.kind} stomach cap exceeded (${projectedUsed}/${cap})`,
        {
          kind: item.kind,
          used: currentUsed,
          cap,
          needed: item.filling,
        },
      );
    }

    if (!replacedCourse && courses.length >= CHEF_SPICE_LIMITS.maxActiveCourses) {
      return fail('max_courses_reached', 'maximum active meal courses reached');
    }

    if (replacedCourse) {
      buffDisplay.remove(`meal:${replacedCourse.courseId}`);
      courses = courses.filter((c) => c.courseId !== replacedCourse.courseId);
    }

    const courseId = `course_${nextCourseSeq}`;
    nextCourseSeq += 1;
    const course = {
      courseId,
      itemId: item.id,
      name: item.name,
      kind: item.kind,
      buffGroup: item.buffGroup,
      filling: item.filling,
      buffValue: item.buffValue,
      efficiency: item.efficiency,
      stats: { ...item.stats },
      consumedAtMs: currentNowMs,
      expiresAtMs: currentNowMs + item.durationMs,
    };

    courses.push(course);
    syncCourseBuff(course);
    recordHistory('course_consumed', item.name);

    return {
      ok: true,
      courseId,
      itemId: item.id,
      replacedCourseId: replacedCourse ? replacedCourse.courseId : null,
      foodUsed: usedFill('food'),
      drinkUsed: usedFill('drink'),
    };
  }

  function consumeItem(itemId, consumeOpts) {
    readClockIfNeeded();
    const result = consumeItemInternal(itemId, consumeOpts);
    if (result.ok) {
      activePresetId = null;
      notify();
    }
    return deepFreeze(result);
  }

  function removeCourse(courseId) {
    readClockIfNeeded();
    if (isForbiddenKey(courseId) || !isSafeKey(courseId)) {
      return fail('invalid_course_id', 'invalid course id');
    }
    const idx = courses.findIndex((c) => c.courseId === courseId);
    if (idx < 0) {
      return fail('course_not_found', `course not found: ${courseId}`);
    }
    const [removed] = courses.splice(idx, 1);
    buffDisplay.remove(`meal:${removed.courseId}`);
    activePresetId = null;
    recordHistory('course_removed', removed.name);
    notify();
    return deepFreeze({
      ok: true,
      removedCourseId: removed.courseId,
      itemId: removed.itemId,
      freedFilling: removed.filling,
      kind: removed.kind,
    });
  }

  function applySpiceInternal(spiceId) {
    if (isForbiddenKey(spiceId) || !isSafeKey(spiceId)) {
      return fail('invalid_spice_id', 'invalid spice id');
    }
    const item = CATALOG_BY_ID.get(spiceId);
    if (!item || item.kind !== 'spice') {
      return fail('unknown_spice', `unknown spice item: ${spiceId}`);
    }
    if (spiceState.phase === 'boost') {
      return fail('spice_active', `cannot apply spice while ${spiceState.name} boost is active`, {
        phase: spiceState.phase,
        activeSpiceId: spiceState.spiceId,
      });
    }
    if (spiceState.phase === 'downer') {
      return fail('spice_downer_active', `cannot apply spice during ${spiceState.name} downer`, {
        phase: spiceState.phase,
        activeSpiceId: spiceState.spiceId,
      });
    }

    const boostEndsAtMs = currentNowMs + item.boostDurationMs;
    const downerEndsAtMs = boostEndsAtMs + item.downerDurationMs;
    spiceState = {
      phase: 'boost',
      spiceId: item.id,
      name: item.name,
      startedAtMs: currentNowMs,
      boostEndsAtMs,
      downerEndsAtMs,
      boostStats: { ...item.stats },
      downerStats: { ...item.downerStats },
    };
    syncSpiceBuff();
    recordHistory('spice_applied', item.name);
    return {
      ok: true,
      spiceId: item.id,
      phase: 'boost',
      boostEndsAtMs,
      downerEndsAtMs,
    };
  }

  function applySpice(spiceId) {
    readClockIfNeeded();
    const result = applySpiceInternal(spiceId);
    if (result.ok) {
      notify();
    }
    return deepFreeze(result);
  }

  function saveMealPlan(nameOrInput) {
    readClockIfNeeded();
    let rawName = '';
    if (typeof nameOrInput === 'string') {
      rawName = nameOrInput;
    } else if (isPlainObject(nameOrInput)) {
      if (hasForbiddenOwnKey(nameOrInput)) {
        return fail('invalid_plan', 'forbidden key in plan input');
      }
      rawName = nameOrInput.name;
    } else {
      return fail('invalid_plan_name', 'plan name must be a non-empty string');
    }

    if (typeof rawName !== 'string' || FORBIDDEN_KEYS.has(rawName.trim())) {
      return fail('invalid_plan_name', 'invalid plan name');
    }
    const cleanName = sanitizeText(rawName, CHEF_SPICE_LIMITS.maxPlanNameLength);
    if (!cleanName) {
      return fail('invalid_plan_name', 'plan name must not be empty');
    }
    if (savedPlans.length >= maxSavedPlans) {
      return fail('plan_cap_reached', `saved meal plan limit reached (${maxSavedPlans})`, {
        maxSavedPlans,
      });
    }

    const planId = `plan_${nextPlanSeq}_${slugifyPlanName(cleanName)}`;
    nextPlanSeq += 1;
    const foodUsed = usedFill('food');
    const drinkUsed = usedFill('drink');
    const totalUsed = foodUsed + drinkUsed;
    const mealBuffValue = round2(courses.reduce((sum, c) => sum + c.buffValue, 0));
    const overallEfficiency = computeEfficiency(mealBuffValue, totalUsed);

    const plan = {
      planId,
      name: cleanName,
      presetId: activePresetId,
      itemIds: courses.map((c) => c.itemId),
      spiceId: spiceState.spiceId,
      foodUsed,
      drinkUsed,
      maxFood,
      maxDrink,
      mealBuffValue,
      overallEfficiency,
      savedAtMs: currentNowMs,
    };

    savedPlans.push(plan);
    recordHistory('plan_saved', cleanName);
    notify();
    return deepFreeze({ ok: true, plan: { ...plan, itemIds: [...plan.itemIds] } });
  }

  function deleteMealPlan(planId) {
    readClockIfNeeded();
    if (isForbiddenKey(planId) || !isSafeKey(planId)) {
      return fail('invalid_plan_id', 'invalid plan id');
    }
    const idx = savedPlans.findIndex((p) => p.planId === planId);
    if (idx < 0) {
      return fail('plan_not_found', `saved plan not found: ${planId}`);
    }
    const [removed] = savedPlans.splice(idx, 1);
    recordHistory('plan_deleted', removed.name);
    notify();
    return deepFreeze({ ok: true, deletedPlanId: removed.planId, name: removed.name });
  }

  function setRolePreset(presetId, presetOpts = {}) {
    readClockIfNeeded();
    if (typeof presetId !== 'string' || FORBIDDEN_KEYS.has(presetId.trim())) {
      return fail('invalid_preset', 'invalid role preset id');
    }
    const optsObj = isPlainObject(presetOpts) ? presetOpts : {};
    if (hasForbiddenOwnKey(optsObj)) {
      return fail('invalid_options', 'forbidden key in preset options');
    }

    const preset = PRESET_BY_ID.get(presetId) ?? PRESET_BY_LABEL.get(presetId.trim().toLowerCase());
    if (!preset) {
      return fail('unknown_preset', `unknown role preset: ${presetId}`);
    }

    // Verify all preset items fit within current stomach limits before mutating state.
    let neededFood = 0;
    let neededDrink = 0;
    for (const id of preset.itemIds) {
      const item = CATALOG_BY_ID.get(id);
      if (!item) return fail('invalid_preset_item', `missing catalog item in preset: ${id}`);
      if (item.kind === 'food') neededFood += item.filling;
      else if (item.kind === 'drink') neededDrink += item.filling;
    }
    if (neededFood > maxFood || neededDrink > maxDrink) {
      return fail('preset_exceeds_stomach', 'preset exceeds current stomach caps', {
        neededFood,
        maxFood,
        neededDrink,
        maxDrink,
      });
    }

    for (const existing of courses) {
      buffDisplay.remove(`meal:${existing.courseId}`);
    }
    courses = [];

    for (const id of preset.itemIds) {
      consumeItemInternal(id);
    }

    let spiceResult = null;
    if (optsObj.applySpice === true && preset.recommendedSpiceId && spiceState.phase === 'idle') {
      spiceResult = applySpiceInternal(preset.recommendedSpiceId);
    }

    activePresetId = preset.id;
    recordHistory('preset_applied', preset.label);
    notify();

    return deepFreeze({
      ok: true,
      presetId: preset.id,
      label: preset.label,
      courseCount: courses.length,
      recommendedSpiceId: preset.recommendedSpiceId,
      spiceApplied: Boolean(spiceResult && spiceResult.ok),
    });
  }

  function tick(nowMs) {
    if (nowMs === undefined) {
      if (!clockFn) {
        return buildSnapshot();
      }
      const polled = clockFn();
      if (!Number.isFinite(polled) || polled < currentNowMs) {
        return buildSnapshot();
      }
      const changed = advanceTime(polled);
      if (changed) notify();
      return buildSnapshot();
    }

    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      return buildSnapshot();
    }
    if (nowMs <= currentNowMs) {
      return buildSnapshot();
    }
    const changed = advanceTime(nowMs);
    if (changed) notify();
    return buildSnapshot();
  }

  function getSnapshot() {
    readClockIfNeeded();
    return buildSnapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!listeners.has(listener) && listeners.size >= CHEF_SPICE_LIMITS.maxSubscribers) {
      throw new RangeError('subscriber limit reached');
    }
    listeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(listener);
    };
  }

  function reset(resetOpts = {}) {
    const optsObj = isPlainObject(resetOpts) ? resetOpts : {};
    for (const c of courses) {
      buffDisplay.remove(`meal:${c.courseId}`);
    }
    courses = [];
    spiceState = makeEmptySpiceState();
    syncSpiceBuff();
    buffDisplay.clear();
    activePresetId = null;
    if (optsObj.keepLimits !== true) {
      maxFood = defaultMaxFood;
      maxDrink = defaultMaxDrink;
    }
    if (optsObj.keepPlans !== true) {
      savedPlans = [];
    }
    history = [];
    if (typeof optsObj.nowMs === 'number' && Number.isFinite(optsObj.nowMs) && optsObj.nowMs >= currentNowMs) {
      currentNowMs = optsObj.nowMs;
    }
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    setStomachLimits,
    consumeItem,
    removeCourse,
    applySpice,
    saveMealPlan,
    deleteMealPlan,
    setRolePreset,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

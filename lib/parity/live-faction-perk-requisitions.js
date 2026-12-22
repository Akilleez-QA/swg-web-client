// Live Classic SWG Source Faction Perk Requisitions, FP Ledger & Rank Decay runtime.
// Wires existing SWG parity modules:
//   - lib/parity/combat-state-rules.js (PVP_FACTIONS, isAlignedFaction)
//   - lib/parity/ui-mediators.js       (SAFE_KEY_RE, sanitizeMacroText)
//   - lib/parity/index.js              (PARITY_WIRE_MESSAGE_NAMES, UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)
//
// Pure, zero-host-path, browser/Node-safe ESM:
//   - zero node:* imports
//   - zero Node binary globals
//   - zero non-deterministic RNG
//   - zero wall-clock fallback (injectable opts.clock / opts.initialNowMs starting at 0)
//   - monotonic tick(nowMs), exact integer FP ledger, deep-frozen snapshots

import { PVP_FACTIONS, isAlignedFaction } from './combat-state-rules.js';
import { SAFE_KEY_RE, sanitizeMacroText } from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
} from './index.js';

export { PVP_FACTIONS, isAlignedFaction, SAFE_KEY_RE };

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const BPS_DENOMINATOR = 10_000;
const BPS_DENOMINATOR_BIG = 10_000n;

const COVERAGE_SUMMARY = getParityCoverageSummary();

export const FACTION_PERK_PARITY_WIRED = Object.freeze({
  combatStateRules: true,
  uiMediators: true,
  parityIndex: true,
  wireMessageCount: PARITY_WIRE_MESSAGE_NAMES.length,
  uiMediatorModels: UI_MEDIATOR_MODEL_NAMES.length,
  objectTags: COVERAGE_SUMMARY.objectTags,
  pvpFactions: PVP_FACTIONS,
});

export const FACTION_PERK_FACTIONS = Object.freeze([
  'neutral',
  'rebel',
  'imperial',
]);

export const FACTION_PERK_CATEGORIES = Object.freeze([
  'armor_set',
  'weapon',
  'field_base',
  'turret',
  'mine',
  'combat_pet',
  'uniform',
  'banner',
]);

export const FACTION_PERK_CATEGORY_LABELS = Object.freeze({
  all: 'All Categories',
  armor_set: 'Armor Sets',
  weapon: 'Weapons',
  field_base: 'Field Bases',
  turret: 'Turrets',
  mine: 'Mines',
  combat_pet: 'Combat Pets',
  uniform: 'Uniforms',
  banner: 'Banners',
});

export const FACTION_PERK_TABS = Object.freeze([
  'catalog',
  'quotas',
  'ledger',
]);

export const FACTION_PERK_LIMITS = Object.freeze({
  minPoints: 0,
  maxPoints: 25_000,
  maxPointsCap: 100_000,
  minRank: 0,
  maxRank: 11,
  maxStanding: 50_000,
  maxDiscountBps: 2_500,
  maxPetQuota: 3,
  maxPetQuotaCap: 12,
  maxBaseQuota: 2,
  maxBaseQuotaCap: 8,
  maxQuantityPerReq: 10,
  maxLedgerEntries: 200,
  maxLedgerEntriesCap: 1_000,
  maxRequisitions: 100,
  maxRequisitionsCap: 500,
  maxSubscribers: 64,
  defaultDecayIntervalMs: 600_000,
  minDecayIntervalMs: 1_000,
  maxDecayIntervalMs: 30 * 24 * 3_600_000,
  defaultDecayAmount: 50,
  maxDecayAmount: 5_000,
  maxDecayStepsPerTick: 100,
  maxTextLength: 96,
});

export const FACTION_PERK_RANKS = Object.freeze({
  neutral: Object.freeze([
    Object.freeze({ rank: 0, title: 'Freelancer', minPoints: 0 }),
  ]),
  rebel: Object.freeze([
    Object.freeze({ rank: 0, title: 'Civilian', minPoints: 0 }),
    Object.freeze({ rank: 1, title: 'Private', minPoints: 200 }),
    Object.freeze({ rank: 2, title: 'Trooper', minPoints: 600 }),
    Object.freeze({ rank: 3, title: 'High Trooper', minPoints: 1_200 }),
    Object.freeze({ rank: 4, title: 'Sergeant', minPoints: 2_500 }),
    Object.freeze({ rank: 5, title: 'Senior Sergeant', minPoints: 5_000 }),
    Object.freeze({ rank: 6, title: 'Sergeant Major', minPoints: 8_000 }),
    Object.freeze({ rank: 7, title: 'Lieutenant', minPoints: 11_000 }),
    Object.freeze({ rank: 8, title: 'Captain', minPoints: 14_500 }),
    Object.freeze({ rank: 9, title: 'Major', minPoints: 18_000 }),
    Object.freeze({ rank: 10, title: 'Commander', minPoints: 21_500 }),
    Object.freeze({ rank: 11, title: 'General', minPoints: 25_000 }),
  ]),
  imperial: Object.freeze([
    Object.freeze({ rank: 0, title: 'Civilian', minPoints: 0 }),
    Object.freeze({ rank: 1, title: 'Private', minPoints: 200 }),
    Object.freeze({ rank: 2, title: 'Lance Corporal', minPoints: 600 }),
    Object.freeze({ rank: 3, title: 'Corporal', minPoints: 1_200 }),
    Object.freeze({ rank: 4, title: 'Sergeant', minPoints: 2_500 }),
    Object.freeze({ rank: 5, title: 'Master Sergeant', minPoints: 5_000 }),
    Object.freeze({ rank: 6, title: 'Sergeant Major', minPoints: 8_000 }),
    Object.freeze({ rank: 7, title: 'Lieutenant', minPoints: 11_000 }),
    Object.freeze({ rank: 8, title: 'Captain', minPoints: 14_500 }),
    Object.freeze({ rank: 9, title: 'Major', minPoints: 18_000 }),
    Object.freeze({ rank: 10, title: 'Colonel', minPoints: 21_500 }),
    Object.freeze({ rank: 11, title: 'General', minPoints: 25_000 }),
  ]),
});

export const FACTION_PERK_STANDING_TIERS = Object.freeze([
  Object.freeze({ tier: 'unproven', label: 'Unproven', minStanding: 0, maxDiscountBps: 0 }),
  Object.freeze({ tier: 'ally', label: 'Ally', minStanding: 500, maxDiscountBps: 500 }),
  Object.freeze({ tier: 'honored', label: 'Honored', minStanding: 2_000, maxDiscountBps: 1_000 }),
  Object.freeze({ tier: 'decorated', label: 'Decorated', minStanding: 5_000, maxDiscountBps: 1_500 }),
  Object.freeze({ tier: 'heroic', label: 'Heroic', minStanding: 10_000, maxDiscountBps: 2_500 }),
]);

const RAW_CATALOG = [
  // --- Rebel Perks ---
  { id: 'reb_uniform_field', name: 'Alliance Field Uniform', faction: 'rebel', category: 'uniform', minRank: 0, baseCost: 120, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_uniform_officer', name: 'Alliance Officer Dress Coat', faction: 'rebel', category: 'uniform', minRank: 5, baseCost: 480, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_armor_marine', name: 'Rebel Marine Armor Set', faction: 'rebel', category: 'armor_set', minRank: 3, baseCost: 1_400, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_armor_assault', name: 'Rebel Assault Armor Set', faction: 'rebel', category: 'armor_set', minRank: 6, baseCost: 2_600, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_weapon_dh17_carbine', name: 'Alliance Spec-Ops Carbine', faction: 'rebel', category: 'weapon', minRank: 2, baseCost: 900, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_weapon_a280_rifle', name: 'Alliance Heavy Blaster Rifle', faction: 'rebel', category: 'weapon', minRank: 5, baseCost: 1_850, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_base_outpost', name: 'Rebel Forward Outpost Deed', faction: 'rebel', category: 'field_base', minRank: 4, baseCost: 3_200, quotaKind: 'base', quotaSlots: 1 },
  { id: 'reb_base_tactical', name: 'Rebel Tactical HQ Deed', faction: 'rebel', category: 'field_base', minRank: 8, baseCost: 6_500, quotaKind: 'base', quotaSlots: 2 },
  { id: 'reb_turret_light', name: 'Rebel Light Dish Turret', faction: 'rebel', category: 'turret', minRank: 2, baseCost: 450, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_turret_heavy', name: 'Rebel Heavy Anti-Armor Turret', faction: 'rebel', category: 'turret', minRank: 6, baseCost: 1_100, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_mine_xg', name: 'Alliance Proximity Mine Pack', faction: 'rebel', category: 'mine', minRank: 1, baseCost: 250, quotaKind: null, quotaSlots: 0 },
  { id: 'reb_pet_commando', name: 'Rebel Commando NPC Contract', faction: 'rebel', category: 'combat_pet', minRank: 3, baseCost: 800, quotaKind: 'pet', quotaSlots: 1 },
  { id: 'reb_pet_heavy_trooper', name: 'Rebel Heavy Trooper Squadmate', faction: 'rebel', category: 'combat_pet', minRank: 6, baseCost: 1_600, quotaKind: 'pet', quotaSlots: 2 },
  { id: 'reb_banner_alliance', name: 'Starbird Rally Banner', faction: 'rebel', category: 'banner', minRank: 1, baseCost: 300, quotaKind: null, quotaSlots: 0 },

  // --- Imperial Perks ---
  { id: 'imp_uniform_trooper', name: 'Imperial Garrison Uniform', faction: 'imperial', category: 'uniform', minRank: 0, baseCost: 120, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_uniform_officer', name: 'Imperial Officer Tunic', faction: 'imperial', category: 'uniform', minRank: 5, baseCost: 480, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_armor_scout', name: 'Scout Trooper Armor Set', faction: 'imperial', category: 'armor_set', minRank: 3, baseCost: 1_400, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_armor_storm', name: 'Stormtrooper Armor Set', faction: 'imperial', category: 'armor_set', minRank: 6, baseCost: 2_600, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_weapon_e11_carbine', name: 'Imperial Issue E-11 Carbine', faction: 'imperial', category: 'weapon', minRank: 2, baseCost: 900, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_weapon_dlt20a', name: 'Imperial Marksman Rifle', faction: 'imperial', category: 'weapon', minRank: 5, baseCost: 1_850, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_base_detachment', name: 'Imperial Detachment Base Deed', faction: 'imperial', category: 'field_base', minRank: 4, baseCost: 3_200, quotaKind: 'base', quotaSlots: 1 },
  { id: 'imp_base_command', name: 'Imperial Command HQ Deed', faction: 'imperial', category: 'field_base', minRank: 8, baseCost: 6_500, quotaKind: 'base', quotaSlots: 2 },
  { id: 'imp_turret_light', name: 'Imperial Light Repeater Turret', faction: 'imperial', category: 'turret', minRank: 2, baseCost: 450, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_turret_heavy', name: 'Imperial Heavy Blockhouse Turret', faction: 'imperial', category: 'turret', minRank: 6, baseCost: 1_100, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_mine_df', name: 'Imperial Perimeter Mine Pack', faction: 'imperial', category: 'mine', minRank: 1, baseCost: 250, quotaKind: null, quotaSlots: 0 },
  { id: 'imp_pet_stormtrooper', name: 'Stormtrooper Escort Contract', faction: 'imperial', category: 'combat_pet', minRank: 3, baseCost: 800, quotaKind: 'pet', quotaSlots: 1 },
  { id: 'imp_pet_at_st', name: 'AT-ST Walker Requisition', faction: 'imperial', category: 'combat_pet', minRank: 7, baseCost: 2_200, quotaKind: 'pet', quotaSlots: 2 },
  { id: 'imp_banner_empire', name: 'Imperial Crest Rally Banner', faction: 'imperial', category: 'banner', minRank: 1, baseCost: 300, quotaKind: null, quotaSlots: 0 },
];

export const FACTION_PERK_CATALOG = Object.freeze(
  RAW_CATALOG.map((item) => Object.freeze({ ...item })),
);

const CATALOG_BY_ID = new Map();
for (let i = 0; i < FACTION_PERK_CATALOG.length; i += 1) {
  CATALOG_BY_ID.set(FACTION_PERK_CATALOG[i].id, FACTION_PERK_CATALOG[i]);
}

const FACTION_NAME_TO_CRC = Object.freeze({
  neutral: PVP_FACTIONS.Neutral,
  rebel: PVP_FACTIONS.Rebel,
  imperial: PVP_FACTIONS.Imperial,
});

const FACTION_CRC_TO_NAME = new Map([
  [PVP_FACTIONS.Neutral, 'neutral'],
  [PVP_FACTIONS.Rebel, 'rebel'],
  [PVP_FACTIONS.Imperial, 'imperial'],
]);

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function normalizeKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizeLabel(input, maxLength = FACTION_PERK_LIMITS.maxTextLength, fallback = '') {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return fallback;
  }
  const cleaned = sanitizeMacroText(
    String(input).toWellFormed().replace(CONTROL_AND_BIDI_RE, ' '),
    maxLength,
  );
  return cleaned || fallback;
}

function parseExactInt(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (!Number.isSafeInteger(value) || value < min || value > max) return null;
  return value;
}

function clampConfigInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return fallback;
  }
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function resolveFaction(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) return null;
    const name = FACTION_CRC_TO_NAME.get(raw);
    if (!name) return null;
    return { name, crc: raw };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || isForbiddenKey(trimmed)) return null;
    const lower = trimmed.toLowerCase();
    if (!Object.hasOwn(FACTION_NAME_TO_CRC, lower)) return null;
    return { name: lower, crc: FACTION_NAME_TO_CRC[lower] };
  }
  return null;
}

function resolveRankEntry(factionName, rank) {
  const table = FACTION_PERK_RANKS[factionName] ?? FACTION_PERK_RANKS.neutral;
  const target = Math.max(0, Math.min(table.length - 1, rank));
  return table[target];
}

function resolveStandingTier(standing) {
  let matched = FACTION_PERK_STANDING_TIERS[0];
  for (let i = 0; i < FACTION_PERK_STANDING_TIERS.length; i += 1) {
    const tier = FACTION_PERK_STANDING_TIERS[i];
    if (standing >= tier.minStanding) {
      matched = tier;
    }
  }
  return matched;
}

function computeRankFromPoints(factionName, points, currentRank) {
  const table = FACTION_PERK_RANKS[factionName] ?? FACTION_PERK_RANKS.neutral;
  let eligibleRank = 0;
  for (let i = 0; i < table.length; i += 1) {
    if (points >= table[i].minPoints) {
      eligibleRank = table[i].rank;
    }
  }
  return Math.min(currentRank, eligibleRank);
}

export function computeDiscountedCost(baseCost, discountBps = 0) {
  const cost = parseExactInt(baseCost, 0, Number.MAX_SAFE_INTEGER);
  const bps = parseExactInt(discountBps, 0, FACTION_PERK_LIMITS.maxDiscountBps);
  if (cost === null || bps === null) {
    return Object.freeze({ ok: false, code: 'invalid_cost_input', error: 'Base cost and discount bps must be valid non-negative safe integers' });
  }
  const finalBig = (BigInt(cost) * BigInt(BPS_DENOMINATOR - bps)) / BPS_DENOMINATOR_BIG;
  const finalCost = Number(finalBig);
  return Object.freeze({
    ok: true,
    baseCost: cost,
    discountBps: bps,
    finalCost,
    discountSaved: cost - finalCost,
  });
}

function pushBounded(list, entry, cap) {
  list.unshift(entry);
  if (list.length > cap) {
    list.length = cap;
  }
}

export function createFactionPerkRequisitionsRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;

  const config = Object.freeze({
    initialNowMs: clampConfigInt(options.initialNowMs, 0, 0, Number.MAX_SAFE_INTEGER),
    maxPoints: clampConfigInt(
      options.maxPoints,
      FACTION_PERK_LIMITS.maxPoints,
      1,
      FACTION_PERK_LIMITS.maxPointsCap,
    ),
    maxPetQuota: clampConfigInt(
      options.maxPetQuota,
      FACTION_PERK_LIMITS.maxPetQuota,
      0,
      FACTION_PERK_LIMITS.maxPetQuotaCap,
    ),
    maxBaseQuota: clampConfigInt(
      options.maxBaseQuota,
      FACTION_PERK_LIMITS.maxBaseQuota,
      0,
      FACTION_PERK_LIMITS.maxBaseQuotaCap,
    ),
    maxLedgerEntries: clampConfigInt(
      options.maxLedgerEntries,
      FACTION_PERK_LIMITS.maxLedgerEntries,
      1,
      FACTION_PERK_LIMITS.maxLedgerEntriesCap,
    ),
    maxRequisitions: clampConfigInt(
      options.maxRequisitions,
      FACTION_PERK_LIMITS.maxRequisitions,
      1,
      FACTION_PERK_LIMITS.maxRequisitionsCap,
    ),
    maxSubscribers: clampConfigInt(
      options.maxSubscribers,
      FACTION_PERK_LIMITS.maxSubscribers,
      1,
      256,
    ),
    decayEnabled: options.decayEnabled !== false,
    decayIntervalMs: clampConfigInt(
      options.decayIntervalMs,
      FACTION_PERK_LIMITS.defaultDecayIntervalMs,
      FACTION_PERK_LIMITS.minDecayIntervalMs,
      FACTION_PERK_LIMITS.maxDecayIntervalMs,
    ),
    decayAmount: clampConfigInt(
      options.decayAmount,
      FACTION_PERK_LIMITS.defaultDecayAmount,
      0,
      FACTION_PERK_LIMITS.maxDecayAmount,
    ),
    initialFaction: resolveFaction(options.initialFaction)?.name ?? 'neutral',
    initialPoints: clampConfigInt(
      options.initialPoints,
      0,
      0,
      clampConfigInt(
        options.maxPoints,
        FACTION_PERK_LIMITS.maxPoints,
        1,
        FACTION_PERK_LIMITS.maxPointsCap,
      ),
    ),
    initialRank: clampConfigInt(
      options.initialRank,
      0,
      FACTION_PERK_LIMITS.minRank,
      FACTION_PERK_LIMITS.maxRank,
    ),
    initialStanding: clampConfigInt(
      options.initialStanding,
      0,
      0,
      FACTION_PERK_LIMITS.maxStanding,
    ),
  });

  const subscribers = new Set();

  let nowMs = 0;
  let faction = 'neutral';
  let factionCrc = PVP_FACTIONS.Neutral;
  let rank = 0;
  let points = 0;
  let standing = 0;
  let standingTier = FACTION_PERK_STANDING_TIERS[0];
  let discountBps = 0;
  let lastDecayMs = 0;
  let totalDecayTicks = 0;
  let seqCounter = 0;
  let reqCounter = 0;
  let quotaCounter = 0;

  let openingPoints = 0;
  let totalEarned = 0;
  let totalSpent = 0;
  let totalDecayed = 0;
  let totalClamped = 0;

  let ledger = [];
  let requisitions = [];
  let quotaEntries = new Map();

  function readClock(explicitNowMs) {
    let candidate;
    if (explicitNowMs !== undefined) {
      candidate = explicitNowMs;
    } else if (clockFn) {
      try {
        candidate = clockFn();
      } catch {
        return nowMs;
      }
    } else {
      return nowMs;
    }
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      return nowMs;
    }
    const truncated = Math.trunc(candidate);
    if (!Number.isSafeInteger(truncated) || truncated < nowMs) {
      return nowMs;
    }
    nowMs = truncated;
    return nowMs;
  }

  function nextSeq() {
    seqCounter += 1;
    return seqCounter;
  }

  function recordLedger(entry) {
    pushBounded(
      ledger,
      Object.freeze({
        seq: nextSeq(),
        atMs: nowMs,
        ...entry,
      }),
      config.maxLedgerEntries,
    );
  }

  function getQuotaUsage() {
    let petUsed = 0;
    let petDeployed = 0;
    let baseUsed = 0;
    let baseDeployed = 0;
    for (const item of quotaEntries.values()) {
      if (item.kind === 'pet') {
        petUsed += item.slots;
        if (item.deployed) petDeployed += item.slots;
      } else if (item.kind === 'base') {
        baseUsed += item.slots;
        if (item.deployed) baseDeployed += item.slots;
      }
    }
    return {
      petUsed,
      petDeployed,
      petMax: config.maxPetQuota,
      baseUsed,
      baseDeployed,
      baseMax: config.maxBaseQuota,
    };
  }

  function getSnapshotInternal() {
    const rankInfo = resolveRankEntry(faction, rank);
    const aligned = isAlignedFaction(factionCrc);
    const usage = getQuotaUsage();

    const entriesList = [...quotaEntries.values()]
      .sort((a, b) => a.seq - b.seq)
      .map((entry) => Object.freeze({ ...entry }));

    const catalogView = FACTION_PERK_CATALOG.map((item) => {
      const factionMatches = aligned && item.faction === faction;
      const rankMet = rank >= item.minRank;
      const costInfo = computeDiscountedCost(item.baseCost, discountBps);
      const unitFinalCost = costInfo.ok ? costInfo.finalCost : item.baseCost;
      const unitDiscountSaved = costInfo.ok ? costInfo.discountSaved : 0;
      let quotaAvailable = true;
      if (item.quotaKind === 'pet') {
        quotaAvailable = usage.petUsed + item.quotaSlots <= usage.petMax;
      } else if (item.quotaKind === 'base') {
        quotaAvailable = usage.baseUsed + item.quotaSlots <= usage.baseMax;
      }
      const canAfford = points >= unitFinalCost;
      return Object.freeze({
        ...item,
        factionMatches,
        rankMet,
        quotaAvailable,
        unitBaseCost: item.baseCost,
        unitDiscountSaved,
        unitFinalCost,
        canAfford,
        eligible: factionMatches && rankMet && quotaAvailable && canAfford,
      });
    });

    const netDelta = totalEarned - totalSpent - totalDecayed;
    const balanced = openingPoints + netDelta === points;

    return deepFreeze({
      faction,
      factionCrc,
      aligned,
      rank,
      rankTitle: rankInfo.title,
      minRank: FACTION_PERK_LIMITS.minRank,
      maxRank: aligned ? FACTION_PERK_LIMITS.maxRank : 0,
      points,
      maxPoints: config.maxPoints,
      standing,
      standingTier: standingTier.tier,
      standingTierLabel: standingTier.label,
      discountBps,
      discountMaxBps: standingTier.maxDiscountBps,
      nowMs,
      ledgerTotals: {
        opening: openingPoints,
        earned: totalEarned,
        spent: totalSpent,
        decayed: totalDecayed,
        clamped: totalClamped,
        netDelta,
        balanced,
      },
      decay: {
        enabled: config.decayEnabled,
        intervalMs: config.decayIntervalMs,
        amount: config.decayAmount,
        lastDecayMs,
        nextDecayMs: config.decayEnabled ? lastDecayMs + config.decayIntervalMs : null,
        totalDecayTicks,
      },
      quota: {
        petUsed: usage.petUsed,
        petDeployed: usage.petDeployed,
        petMax: usage.petMax,
        baseUsed: usage.baseUsed,
        baseDeployed: usage.baseDeployed,
        baseMax: usage.baseMax,
        entries: entriesList,
      },
      catalog: catalogView,
      requisitions: requisitions.slice(),
      ledger: ledger.slice(),
      parity: FACTION_PERK_PARITY_WIRED,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshotInternal();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
  }

  function releaseAllQuotasInternal(reason) {
    const count = quotaEntries.size;
    if (count === 0) return 0;
    quotaEntries.clear();
    recordLedger({
      type: 'quota_release',
      delta: 0,
      balanceBefore: points,
      balanceAfter: points,
      reason,
      releasedCount: count,
    });
    return count;
  }

  function initializeState(overrides = null) {
    const src = isPlainObject(overrides) && !hasForbiddenOwnKey(overrides) ? overrides : {};
    const startNow = clampConfigInt(
      src.initialNowMs,
      config.initialNowMs,
      0,
      Number.MAX_SAFE_INTEGER,
    );
    const resolvedFaction = resolveFaction(src.initialFaction) ?? resolveFaction(config.initialFaction);
    const startPoints = clampConfigInt(src.initialPoints, config.initialPoints, 0, config.maxPoints);
    const startStanding = clampConfigInt(src.initialStanding, config.initialStanding, 0, FACTION_PERK_LIMITS.maxStanding);
    const startTier = resolveStandingTier(startStanding);

    const hasExplicitNow =
      Object.hasOwn(src, 'initialNowMs') ||
      (overrides === null && Object.hasOwn(options, 'initialNowMs'));
    nowMs = startNow;
    if (clockFn && !hasExplicitNow) {
      try {
        const polled = clockFn();
        if (typeof polled === 'number' && Number.isFinite(polled)) {
          const trunc = Math.trunc(polled);
          if (Number.isSafeInteger(trunc) && trunc >= nowMs) {
            nowMs = trunc;
          }
        }
      } catch {
        // Keep configured startNow if clock throws during initialization.
      }
    }
    faction = resolvedFaction.name;
    factionCrc = resolvedFaction.crc;
    rank = isAlignedFaction(factionCrc)
      ? clampConfigInt(src.initialRank, config.initialRank, FACTION_PERK_LIMITS.minRank, FACTION_PERK_LIMITS.maxRank)
      : 0;
    points = startPoints;
    openingPoints = startPoints;
    standing = isAlignedFaction(factionCrc) ? startStanding : 0;
    standingTier = resolveStandingTier(standing);
    discountBps = isAlignedFaction(factionCrc) ? Math.min(startTier.maxDiscountBps, FACTION_PERK_LIMITS.maxDiscountBps) : 0;
    lastDecayMs = nowMs;
    totalDecayTicks = 0;
    seqCounter = 0;
    reqCounter = 0;
    quotaCounter = 0;
    totalEarned = 0;
    totalSpent = 0;
    totalDecayed = 0;
    totalClamped = 0;
    ledger = [];
    requisitions = [];
    quotaEntries = new Map();
  }

  function applyDecayInternal(steps, source, advanceLastDecayTo) {
    if (!isAlignedFaction(factionCrc)) {
      return ok({ decayed: 0, steps: 0, rankBefore: rank, rankAfter: rank, skipped: true, reason: 'neutral_faction' });
    }
    const clampedSteps = Math.max(1, Math.min(FACTION_PERK_LIMITS.maxDecayStepsPerTick, steps));
    const requestedLossBig = BigInt(clampedSteps) * BigInt(config.decayAmount);
    const balanceBefore = points;
    const actualLossBig = requestedLossBig > BigInt(balanceBefore) ? BigInt(balanceBefore) : requestedLossBig;
    const actualLoss = Number(actualLossBig);
    const rankBefore = rank;

    points = balanceBefore - actualLoss;
    totalDecayed += actualLoss;
    totalDecayTicks += clampedSteps;

    const newRank = computeRankFromPoints(faction, points, rankBefore);
    rank = newRank;
    lastDecayMs = advanceLastDecayTo;

    recordLedger({
      type: 'decay',
      source,
      steps: clampedSteps,
      delta: -actualLoss,
      requestedDelta: -Number(requestedLossBig > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : requestedLossBig),
      balanceBefore,
      balanceAfter: points,
      rankBefore,
      rankAfter: rank,
      reason: `Rank decay (${clampedSteps} tick${clampedSteps === 1 ? '' : 's'})`,
    });

    return ok({
      decayed: actualLoss,
      steps: clampedSteps,
      balanceBefore,
      balanceAfter: points,
      rankBefore,
      rankAfter: rank,
      skipped: false,
    });
  }

  // --- Public API ---

  function setFaction(nextFaction) {
    if (nextFaction && typeof nextFaction === 'object') {
      return fail('invalid_faction', 'Faction must be a faction name or CRC');
    }
    const resolved = resolveFaction(nextFaction);
    if (!resolved) {
      return fail('invalid_faction', 'Unknown faction; expected neutral, rebel, imperial, or PVP_FACTIONS CRC');
    }
    readClock();
    const previousFaction = faction;
    if (previousFaction === resolved.name) {
      return ok({ faction, factionCrc, changed: false, releasedQuotas: 0 });
    }

    const releasedQuotas = releaseAllQuotasInternal(`Faction switched from ${previousFaction} to ${resolved.name}`);
    faction = resolved.name;
    factionCrc = resolved.crc;
    rank = 0;
    if (!isAlignedFaction(factionCrc)) {
      standing = 0;
      standingTier = FACTION_PERK_STANDING_TIERS[0];
      discountBps = 0;
    }
    lastDecayMs = nowMs;

    recordLedger({
      type: 'faction_change',
      delta: 0,
      balanceBefore: points,
      balanceAfter: points,
      previousFaction,
      faction,
      reason: `Faction set to ${faction}`,
    });

    notify();
    return ok({ faction, factionCrc, previousFaction, changed: true, releasedQuotas });
  }

  function adjustPoints(delta, reason = 'Manual adjustment') {
    if (typeof delta !== 'number' || !Number.isFinite(delta) || !Number.isInteger(delta) || !Number.isSafeInteger(delta)) {
      return fail('invalid_delta', 'FP delta must be a finite safe integer');
    }
    if (typeof reason === 'object' && reason !== null) {
      return fail('invalid_reason', 'Reason must be a string');
    }
    if (typeof reason === 'string' && isForbiddenKey(reason.trim())) {
      return fail('forbidden_key', 'Prototype-related keys are not allowed');
    }
    readClock();

    const safeReason = sanitizeLabel(reason, FACTION_PERK_LIMITS.maxTextLength, 'FP adjustment');
    const balanceBefore = points;
    const rawTarget = BigInt(balanceBefore) + BigInt(delta);
    const maxBig = BigInt(config.maxPoints);
    const clampedTarget = rawTarget < 0n ? 0n : rawTarget > maxBig ? maxBig : rawTarget;
    const balanceAfter = Number(clampedTarget);
    const appliedDelta = balanceAfter - balanceBefore;
    const clampedAmount = Math.abs(Number(rawTarget - clampedTarget));

    points = balanceAfter;
    if (appliedDelta > 0) {
      totalEarned += appliedDelta;
    } else if (appliedDelta < 0) {
      totalSpent += -appliedDelta;
    }
    if (clampedAmount > 0) {
      totalClamped += clampedAmount;
    }

    recordLedger({
      type: appliedDelta >= 0 ? 'adjust_credit' : 'adjust_debit',
      delta: appliedDelta,
      requestedDelta: delta,
      clampedAmount,
      balanceBefore,
      balanceAfter,
      reason: safeReason,
    });

    notify();
    return ok({
      balanceBefore,
      balanceAfter,
      appliedDelta,
      clampedAmount,
      points,
      maxPoints: config.maxPoints,
    });
  }

  function setRank(nextRank) {
    if (nextRank && typeof nextRank === 'object') {
      return fail('invalid_rank', 'Rank must be an exact integer');
    }
    const parsed = parseExactInt(nextRank, FACTION_PERK_LIMITS.minRank, FACTION_PERK_LIMITS.maxRank);
    if (parsed === null) {
      return fail('invalid_rank', `Rank must be an integer between ${FACTION_PERK_LIMITS.minRank} and ${FACTION_PERK_LIMITS.maxRank}`);
    }
    if (!isAlignedFaction(factionCrc) && parsed > 0) {
      return fail('neutral_faction', 'Aligned faction is required for ranks above 0');
    }
    readClock();
    const rankBefore = rank;
    rank = parsed;
    const rankInfo = resolveRankEntry(faction, rank);

    recordLedger({
      type: 'rank_change',
      delta: 0,
      balanceBefore: points,
      balanceAfter: points,
      rankBefore,
      rankAfter: rank,
      reason: `Rank set to ${rank} (${rankInfo.title})`,
    });

    notify();
    return ok({ rank, rankTitle: rankInfo.title, rankBefore });
  }

  function setStandingDiscount(input) {
    if (input !== null && typeof input === 'object') {
      if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
        return fail('forbidden_key', 'Standing discount options must be a plain object without forbidden keys');
      }
    }
    if (!isAlignedFaction(factionCrc)) {
      return fail('neutral_faction', 'Aligned faction is required for standing discounts');
    }
    readClock();

    let nextStanding = standing;
    let requestedBps;

    if (typeof input === 'number') {
      const parsed = parseExactInt(input, 0, FACTION_PERK_LIMITS.maxStanding);
      if (parsed === null) {
        return fail('invalid_standing', 'Standing must be a non-negative safe integer');
      }
      nextStanding = parsed;
    } else if (isPlainObject(input)) {
      if (Object.hasOwn(input, 'standing')) {
        const parsedStanding = parseExactInt(input.standing, 0, FACTION_PERK_LIMITS.maxStanding);
        if (parsedStanding === null) {
          return fail('invalid_standing', 'Standing must be a non-negative safe integer');
        }
        nextStanding = parsedStanding;
      }
      if (Object.hasOwn(input, 'discountBps')) {
        const parsedBps = parseExactInt(input.discountBps, 0, FACTION_PERK_LIMITS.maxDiscountBps);
        if (parsedBps === null) {
          return fail('invalid_discount', `discountBps must be an integer between 0 and ${FACTION_PERK_LIMITS.maxDiscountBps}`);
        }
        requestedBps = parsedBps;
      }
    } else {
      return fail('invalid_standing', 'Expected standing integer or options object');
    }

    const tier = resolveStandingTier(nextStanding);
    if (requestedBps !== undefined && requestedBps > tier.maxDiscountBps) {
      return fail(
        'discount_exceeds_standing_gate',
        `Requested ${requestedBps} bps exceeds ${tier.label} tier limit of ${tier.maxDiscountBps} bps`,
      );
    }

    standing = nextStanding;
    standingTier = tier;
    discountBps = requestedBps !== undefined ? requestedBps : tier.maxDiscountBps;

    recordLedger({
      type: 'standing_discount',
      delta: 0,
      balanceBefore: points,
      balanceAfter: points,
      standing,
      tier: tier.tier,
      discountBps,
      reason: `Standing ${standing} (${tier.label}): ${discountBps} bps discount`,
    });

    notify();
    return ok({
      standing,
      tier: tier.tier,
      tierLabel: tier.label,
      discountBps,
      maxDiscountBps: tier.maxDiscountBps,
    });
  }

  function requisitionItem(itemIdOrOpts, maybeOpts = {}) {
    let rawId;
    let rawQty = 1;

    if (typeof itemIdOrOpts === 'string') {
      rawId = itemIdOrOpts;
      if (maybeOpts !== undefined && maybeOpts !== null) {
        if (!isPlainObject(maybeOpts) || hasForbiddenOwnKey(maybeOpts)) {
          return fail('forbidden_key', 'Options must be a plain object without forbidden keys');
        }
        if (Object.hasOwn(maybeOpts, 'quantity')) {
          rawQty = maybeOpts.quantity;
        }
      }
    } else if (isPlainObject(itemIdOrOpts)) {
      if (hasForbiddenOwnKey(itemIdOrOpts)) {
        return fail('forbidden_key', 'Prototype-related keys are not allowed');
      }
      rawId = itemIdOrOpts.itemId;
      if (Object.hasOwn(itemIdOrOpts, 'quantity')) {
        rawQty = itemIdOrOpts.quantity;
      }
    } else {
      return fail('invalid_item_id', 'Item id is required');
    }

    if (typeof rawId === 'string' && isForbiddenKey(rawId.trim())) {
      return fail('forbidden_key', 'Prototype-related keys are not allowed');
    }
    const itemId = normalizeKey(rawId);
    if (!itemId) {
      return fail('invalid_item_id', 'Invalid item id');
    }

    const quantity = parseExactInt(rawQty, 1, FACTION_PERK_LIMITS.maxQuantityPerReq);
    if (quantity === null) {
      return fail('invalid_quantity', `Quantity must be an integer between 1 and ${FACTION_PERK_LIMITS.maxQuantityPerReq}`);
    }

    const item = CATALOG_BY_ID.get(itemId);
    if (!item) {
      return fail('unknown_item', `Unknown perk item: ${itemId}`);
    }

    if (!isAlignedFaction(factionCrc)) {
      return fail('neutral_faction', 'Must be aligned with Rebel or Imperial faction to requisition perks');
    }
    if (item.faction !== faction) {
      return fail('wrong_faction', `${item.name} requires ${item.faction} faction`);
    }
    if (rank < item.minRank) {
      return fail('insufficient_rank', `${item.name} requires rank ${item.minRank} (current: ${rank})`);
    }

    readClock();

    const usage = getQuotaUsage();
    const totalSlots = item.quotaSlots * quantity;
    if (item.quotaKind === 'pet' && usage.petUsed + totalSlots > usage.petMax) {
      return fail('pet_quota_exceeded', `Pet quota exceeded (${usage.petUsed + totalSlots}/${usage.petMax})`);
    }
    if (item.quotaKind === 'base' && usage.baseUsed + totalSlots > usage.baseMax) {
      return fail('base_quota_exceeded', `Base quota exceeded (${usage.baseUsed + totalSlots}/${usage.baseMax})`);
    }

    const unitCostInfo = computeDiscountedCost(item.baseCost, discountBps);
    if (!unitCostInfo.ok) {
      return unitCostInfo;
    }
    const totalBaseCost = item.baseCost * quantity;
    const totalCost = unitCostInfo.finalCost * quantity;
    const totalSaved = totalBaseCost - totalCost;

    if (points < totalCost) {
      return fail('insufficient_points', `Need ${totalCost} FP, have ${points} FP`);
    }

    const balanceBefore = points;
    points = balanceBefore - totalCost;
    totalSpent += totalCost;

    const createdQuotaIds = [];
    if (item.quotaKind === 'pet' || item.quotaKind === 'base') {
      for (let i = 0; i < quantity; i += 1) {
        quotaCounter += 1;
        const qId = `${item.quotaKind}_${quotaCounter}`;
        quotaEntries.set(qId, {
          id: qId,
          seq: quotaCounter,
          itemId: item.id,
          name: item.name,
          kind: item.quotaKind,
          slots: item.quotaSlots,
          deployed: false,
          requisitionedAtMs: nowMs,
          deployedAtMs: null,
        });
        createdQuotaIds.push(qId);
      }
    }

    reqCounter += 1;
    const reqRecord = deepFreeze({
      id: `req_${reqCounter}`,
      atMs: nowMs,
      faction,
      itemId: item.id,
      name: item.name,
      category: item.category,
      quantity,
      baseCost: totalBaseCost,
      discountBps,
      discountSaved: totalSaved,
      finalCost: totalCost,
      quotaKind: item.quotaKind,
      quotaSlots: totalSlots,
      quotaIds: createdQuotaIds,
    });
    pushBounded(requisitions, reqRecord, config.maxRequisitions);

    recordLedger({
      type: 'requisition',
      delta: -totalCost,
      baseCost: totalBaseCost,
      discountBps,
      discountSaved: totalSaved,
      balanceBefore,
      balanceAfter: points,
      itemId: item.id,
      quantity,
      reason: `Requisitioned ${quantity}x ${item.name}`,
    });

    notify();
    const updatedUsage = getQuotaUsage();
    return ok({
      requisition: reqRecord,
      points,
      quota: Object.freeze(updatedUsage),
    });
  }

  function deployPetQuota(input) {
    if (!isAlignedFaction(factionCrc)) {
      return fail('neutral_faction', 'Aligned faction is required to deploy quota');
    }
    readClock();

    if (typeof input === 'string') {
      if (isForbiddenKey(input.trim())) {
        return fail('forbidden_key', 'Prototype-related keys are not allowed');
      }
      const key = normalizeKey(input);
      if (!key) {
        return fail('invalid_quota_id', 'Invalid quota entry id');
      }
      const existing = quotaEntries.get(key);
      if (!existing) {
        return fail('quota_not_found', `Quota entry not found: ${key}`);
      }
      if (existing.deployed) {
        return fail('already_deployed', `Quota entry ${key} is already deployed`);
      }
      existing.deployed = true;
      existing.deployedAtMs = nowMs;
      recordLedger({
        type: 'quota_deploy',
        delta: 0,
        balanceBefore: points,
        balanceAfter: points,
        quotaId: key,
        kind: existing.kind,
        slots: existing.slots,
        reason: `Deployed ${existing.name}`,
      });
      notify();
      return ok({ entry: Object.freeze({ ...existing }), quota: Object.freeze(getQuotaUsage()) });
    }

    if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
      return fail('forbidden_key', 'Quota deployment payload must be a plain object without forbidden keys');
    }

    if (Object.hasOwn(input, 'id') && !Object.hasOwn(input, 'kind') && quotaEntries.has(normalizeKey(input.id))) {
      return deployPetQuota(input.id);
    }

    const kind = input.kind === 'base' ? 'base' : input.kind === undefined || input.kind === 'pet' ? 'pet' : null;
    if (!kind) {
      return fail('invalid_quota_kind', 'Quota kind must be pet or base');
    }
    const slots = Object.hasOwn(input, 'slots') ? parseExactInt(input.slots, 1, 12) : 1;
    if (slots === null) {
      return fail('invalid_slots', 'Quota slots must be a positive safe integer');
    }
    const label = sanitizeLabel(
      input.label ?? (kind === 'pet' ? 'Combat Pet' : 'Field Base'),
      FACTION_PERK_LIMITS.maxTextLength,
      kind === 'pet' ? 'Combat Pet' : 'Field Base',
    );
    const customId = Object.hasOwn(input, 'id') ? normalizeKey(input.id) : null;
    if (Object.hasOwn(input, 'id') && !customId) {
      return fail('invalid_quota_id', 'Invalid quota entry id');
    }
    if (customId && quotaEntries.has(customId)) {
      return fail('duplicate_quota_id', `Quota id already active: ${customId}`);
    }

    const usage = getQuotaUsage();
    if (kind === 'pet' && usage.petUsed + slots > usage.petMax) {
      return fail('pet_quota_exceeded', `Pet quota exceeded (${usage.petUsed + slots}/${usage.petMax})`);
    }
    if (kind === 'base' && usage.baseUsed + slots > usage.baseMax) {
      return fail('base_quota_exceeded', `Base quota exceeded (${usage.baseUsed + slots}/${usage.baseMax})`);
    }

    quotaCounter += 1;
    const entryId = customId ?? `${kind}_${quotaCounter}`;
    const record = {
      id: entryId,
      seq: quotaCounter,
      itemId: normalizeKey(input.itemId ?? '') ?? `${faction}_${kind}_direct`,
      name: label,
      kind,
      slots,
      deployed: true,
      requisitionedAtMs: nowMs,
      deployedAtMs: nowMs,
    };
    quotaEntries.set(entryId, record);

    recordLedger({
      type: 'quota_deploy',
      delta: 0,
      balanceBefore: points,
      balanceAfter: points,
      quotaId: entryId,
      kind,
      slots,
      reason: `Deployed ${label} (${slots} ${kind} slot${slots === 1 ? '' : 's'})`,
    });

    notify();
    return ok({ entry: Object.freeze({ ...record }), quota: Object.freeze(getQuotaUsage()) });
  }

  function releasePetQuota(idOrOpts) {
    let rawId = idOrOpts;
    if (isPlainObject(idOrOpts)) {
      if (hasForbiddenOwnKey(idOrOpts)) {
        return fail('forbidden_key', 'Prototype-related keys are not allowed');
      }
      rawId = idOrOpts.id;
    }
    if (typeof rawId === 'string' && isForbiddenKey(rawId.trim())) {
      return fail('forbidden_key', 'Prototype-related keys are not allowed');
    }
    const key = normalizeKey(rawId);
    if (!key) {
      return fail('invalid_quota_id', 'Invalid quota entry id');
    }
    const existing = quotaEntries.get(key);
    if (!existing) {
      return fail('quota_not_found', `Quota entry not found: ${key}`);
    }
    readClock();
    quotaEntries.delete(key);

    recordLedger({
      type: 'quota_release',
      delta: 0,
      balanceBefore: points,
      balanceAfter: points,
      quotaId: key,
      kind: existing.kind,
      slots: existing.slots,
      reason: `Released ${existing.name}`,
    });

    notify();
    return ok({ released: Object.freeze({ ...existing }), quota: Object.freeze(getQuotaUsage()) });
  }

  function applyDecayTick(input) {
    let steps = 1;
    if (input !== undefined && input !== null) {
      if (isPlainObject(input)) {
        if (hasForbiddenOwnKey(input)) {
          return fail('forbidden_key', 'Prototype-related keys are not allowed');
        }
        if (Object.hasOwn(input, 'steps')) {
          const parsed = parseExactInt(input.steps, 1, FACTION_PERK_LIMITS.maxDecayStepsPerTick);
          if (parsed === null) {
            return fail('invalid_steps', `steps must be an integer between 1 and ${FACTION_PERK_LIMITS.maxDecayStepsPerTick}`);
          }
          steps = parsed;
        }
      } else {
        const parsed = parseExactInt(input, 1, FACTION_PERK_LIMITS.maxDecayStepsPerTick);
        if (parsed === null) {
          return fail('invalid_steps', `steps must be an integer between 1 and ${FACTION_PERK_LIMITS.maxDecayStepsPerTick}`);
        }
        steps = parsed;
      }
    }

    readClock();
    const res = applyDecayInternal(steps, 'manual', nowMs);
    if (!res.skipped) {
      notify();
    }
    return res;
  }

  function tick(explicitNowMs) {
    const prevNow = nowMs;
    const currentNow = readClock(explicitNowMs);

    if (!config.decayEnabled || !isAlignedFaction(factionCrc)) {
      return ok({
        nowMs: currentNow,
        advancedMs: currentNow - prevNow,
        decayStepsApplied: 0,
        decayed: 0,
      });
    }

    const elapsed = currentNow - lastDecayMs;
    if (elapsed < config.decayIntervalMs) {
      return ok({
        nowMs: currentNow,
        advancedMs: currentNow - prevNow,
        decayStepsApplied: 0,
        decayed: 0,
      });
    }

    const rawSteps = Math.floor(elapsed / config.decayIntervalMs);
    const stepsToApply = Math.min(rawSteps, FACTION_PERK_LIMITS.maxDecayStepsPerTick);
    const nextLastDecayMs = lastDecayMs + rawSteps * config.decayIntervalMs;
    const decayResult = applyDecayInternal(stepsToApply, 'tick', nextLastDecayMs);
    notify();

    return ok({
      nowMs: currentNow,
      advancedMs: currentNow - prevNow,
      decayStepsApplied: decayResult.steps,
      decayed: decayResult.decayed,
      rankBefore: decayResult.rankBefore,
      rankAfter: decayResult.rankAfter,
    });
  }

  function getSnapshot() {
    return getSnapshotInternal();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= config.maxSubscribers && !subscribers.has(listener)) {
      return () => {};
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset(nextOpts) {
    initializeState(nextOpts);
    const snap = getSnapshotInternal();
    notify();
    return snap;
  }

  initializeState();

  return Object.freeze({
    setFaction,
    adjustPoints,
    setRank,
    setStandingDiscount,
    requisitionItem,
    deployPetQuota,
    releasePetQuota,
    applyDecayTick,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

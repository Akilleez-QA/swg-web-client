// Live GCW Factional Perk Vendor, Uniforms & Contraband Rank Hitter runtime.
// Pure, zero-host-path, browser/Node-safe ESM (no node:* imports, no Node-only globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/index.js              (getParityCoverageSummary, PARITY_OBJECT_TAGS)
//   - lib/parity/combat-state-rules.js (PVP_FACTIONS, isAlignedFaction)
//   - lib/parity/ui-mediators.js       (SAFE_KEY_RE)

import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';
import { PVP_FACTIONS, isAlignedFaction } from './combat-state-rules.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export { PVP_FACTIONS, SAFE_KEY_RE, isAlignedFaction };

export const PERK_CATEGORIES = Object.freeze([
  'uniforms',
  'armor',
  'weapons',
  'base_deeds',
  'vehicle_deeds',
  'pets_npcs',
  'contraband',
]);

export const CATEGORY_LABELS = Object.freeze({
  all: 'All Categories',
  uniforms: 'Uniforms',
  armor: 'Armor',
  weapons: 'Weapons',
  base_deeds: 'Base Deeds',
  vehicle_deeds: 'Vehicle Deeds',
  pets_npcs: 'Faction Pets & NPCs',
  contraband: 'Contraband',
});

export const DUTY_STATUSES = Object.freeze([
  'on_leave',
  'combatant',
  'special_forces',
]);

export const PERK_VENDOR_LIMITS = Object.freeze({
  minStanding: 0,
  maxStanding: 25_000,
  minRank: 0,
  maxRank: 11,
  maxStandingCost: 25_000,
  maxCatalogItems: 128,
  maxLedgerEntries: 200,
  maxSubscribers: 64,
  maxTextLength: 96,
});

export const IMPERIAL_PERK_RANKS = Object.freeze([
  Object.freeze({ rank: 0, title: 'Civilian', minStanding: 0 }),
  Object.freeze({ rank: 1, title: 'Private', minStanding: 200 }),
  Object.freeze({ rank: 2, title: 'Lance Corporal', minStanding: 600 }),
  Object.freeze({ rank: 3, title: 'Corporal', minStanding: 1_200 }),
  Object.freeze({ rank: 4, title: 'Sergeant', minStanding: 2_500 }),
  Object.freeze({ rank: 5, title: 'Master Sergeant', minStanding: 5_000 }),
  Object.freeze({ rank: 6, title: 'Sergeant Major', minStanding: 8_000 }),
  Object.freeze({ rank: 7, title: 'Lieutenant', minStanding: 11_000 }),
  Object.freeze({ rank: 8, title: 'Captain', minStanding: 14_500 }),
  Object.freeze({ rank: 9, title: 'Major', minStanding: 18_000 }),
  Object.freeze({ rank: 10, title: 'Colonel', minStanding: 21_500 }),
  Object.freeze({ rank: 11, title: 'General', minStanding: 25_000 }),
]);

export const REBEL_PERK_RANKS = Object.freeze([
  Object.freeze({ rank: 0, title: 'Civilian', minStanding: 0 }),
  Object.freeze({ rank: 1, title: 'Private', minStanding: 200 }),
  Object.freeze({ rank: 2, title: 'Trooper', minStanding: 600 }),
  Object.freeze({ rank: 3, title: 'High Trooper', minStanding: 1_200 }),
  Object.freeze({ rank: 4, title: 'Sergeant', minStanding: 2_500 }),
  Object.freeze({ rank: 5, title: 'Senior Sergeant', minStanding: 5_000 }),
  Object.freeze({ rank: 6, title: 'Sergeant Major', minStanding: 8_000 }),
  Object.freeze({ rank: 7, title: 'Lieutenant', minStanding: 11_000 }),
  Object.freeze({ rank: 8, title: 'Captain', minStanding: 14_500 }),
  Object.freeze({ rank: 9, title: 'Major', minStanding: 18_000 }),
  Object.freeze({ rank: 10, title: 'Commander', minStanding: 21_500 }),
  Object.freeze({ rank: 11, title: 'General', minStanding: 25_000 }),
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CATEGORY_SET = new Set(PERK_CATEGORIES);
const DUTY_STATUS_SET = new Set(DUTY_STATUSES);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const RAW_DEFAULT_CATALOG = [
  // --- Imperial Uniforms ---
  {
    id: 'imp_uniform_trooper',
    name: 'Stormtrooper Dress Uniform',
    faction: 'imperial',
    category: 'uniforms',
    minRank: 0,
    standingCost: 150,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'Standard-issue Imperial garrison dress tunic and trousers.',
  },
  {
    id: 'imp_uniform_officer',
    name: 'Imperial Officer Tunic',
    faction: 'imperial',
    category: 'uniforms',
    minRank: 3,
    standingCost: 400,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'Pressed olive-grey tunic with Corporal-grade rank plaque.',
  },
  {
    id: 'imp_uniform_general',
    name: 'High Command Dress Jacket',
    faction: 'imperial',
    category: 'uniforms',
    minRank: 9,
    standingCost: 1_500,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'Ceremonial jacket reserved for senior Imperial command officers.',
  },
  // --- Imperial Armor ---
  {
    id: 'imp_armor_stormtrooper',
    name: 'Stormtrooper Armor Set',
    faction: 'imperial',
    category: 'armor',
    minRank: 2,
    standingCost: 600,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Complete white plastoid composite armor kit for active troopers.',
  },
  {
    id: 'imp_armor_scout',
    name: 'Scout Trooper Armor Set',
    faction: 'imperial',
    category: 'armor',
    minRank: 4,
    standingCost: 900,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Lightweight recon armor tailored for speeder patrols.',
  },
  {
    id: 'imp_armor_shock',
    name: 'Shock Trooper Elite Plate',
    faction: 'imperial',
    category: 'armor',
    minRank: 7,
    standingCost: 1_800,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Reinforced heavy assault plating issued to Special Forces.',
  },
  // --- Imperial Weapons ---
  {
    id: 'imp_weapon_e11',
    name: 'E-11 Service Carbine',
    faction: 'imperial',
    category: 'weapons',
    minRank: 1,
    standingCost: 300,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Reliable BlasTech carbine requisitioned from quartermaster stock.',
  },
  {
    id: 'imp_weapon_dlt20a',
    name: 'DLT-20A Longblaster Rifle',
    faction: 'imperial',
    category: 'weapons',
    minRank: 5,
    standingCost: 1_100,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Long-range precision marksman rifle for Special Forces squads.',
  },
  // --- Imperial Base Deeds ---
  {
    id: 'imp_base_detachment',
    name: 'Imperial Forward Outpost Deed',
    faction: 'imperial',
    category: 'base_deeds',
    minRank: 4,
    standingCost: 2_500,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Deed to deploy a fortified Imperial detachment base.',
  },
  {
    id: 'imp_base_tactical',
    name: 'Imperial Tactical Base Deed',
    faction: 'imperial',
    category: 'base_deeds',
    minRank: 7,
    standingCost: 5_000,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Deed for a full tactical installation with command bunker.',
  },
  // --- Imperial Vehicle Deeds ---
  {
    id: 'imp_vehicle_speeder_74z',
    name: '74-Z Military Speeder Bike Deed',
    faction: 'imperial',
    category: 'vehicle_deeds',
    minRank: 2,
    standingCost: 800,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'High-speed recon repulsor bike from the sector motor pool.',
  },
  {
    id: 'imp_vehicle_barc',
    name: 'Imperial Patrol BARC Deed',
    faction: 'imperial',
    category: 'vehicle_deeds',
    minRank: 6,
    standingCost: 2_000,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Armored patrol speeder assigned to Special Forces units.',
  },
  // --- Imperial Pets / NPCs ---
  {
    id: 'imp_pet_trooper_escort',
    name: 'Stormtrooper Escort Requisition',
    faction: 'imperial',
    category: 'pets_npcs',
    minRank: 3,
    standingCost: 500,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Temporary authorization for a loyal stormtrooper escort.',
  },
  {
    id: 'imp_pet_atst',
    name: 'AT-ST Walker Requisition',
    faction: 'imperial',
    category: 'pets_npcs',
    minRank: 6,
    standingCost: 2_200,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Field requisition beacon for an All Terrain Scout Transport.',
  },
  // --- Imperial Contraband ---
  {
    id: 'imp_contra_slicer_kit',
    name: 'Black-Market Slicer Toolkit',
    faction: 'imperial',
    category: 'contraband',
    minRank: 3,
    standingCost: 750,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: true,
    description: 'Confiscated intrusion tools moved through intelligence channels.',
  },
  {
    id: 'imp_contra_spice_crate',
    name: 'Seized Ryll Spice Crate',
    faction: 'imperial',
    category: 'contraband',
    minRank: 5,
    standingCost: 1_400,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: true,
    description: 'Quarantined contraband lot cleared for covert field operatives.',
  },
  {
    id: 'imp_contra_cipher',
    name: 'Imperial HoloNet Cipher Key',
    faction: 'imperial',
    category: 'contraband',
    minRank: 8,
    standingCost: 3_000,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: true,
    description: 'Restricted rank-gated encryption module for deep cover ops.',
  },

  // --- Rebel Uniforms ---
  {
    id: 'reb_uniform_fatigue',
    name: 'Rebel Alliance Field Fatigues',
    faction: 'rebel',
    category: 'uniforms',
    minRank: 0,
    standingCost: 150,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'Durable Alliance field vest and utility trousers.',
  },
  {
    id: 'reb_uniform_pilot',
    name: 'Alliance Starfighter Flightsuit',
    faction: 'rebel',
    category: 'uniforms',
    minRank: 3,
    standingCost: 400,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'High-visibility flightsuit worn by Alliance squadron pilots.',
  },
  {
    id: 'reb_uniform_commander',
    name: 'Alliance Command Trenchcoat',
    faction: 'rebel',
    category: 'uniforms',
    minRank: 9,
    standingCost: 1_500,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'Weathered dress coat issued to senior Alliance strategists.',
  },
  // --- Rebel Armor ---
  {
    id: 'reb_armor_specforce',
    name: 'SpecForce Marine Armor Set',
    faction: 'rebel',
    category: 'armor',
    minRank: 2,
    standingCost: 600,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Modular boarding armor issued to active Alliance marines.',
  },
  {
    id: 'reb_armor_assault',
    name: 'Rebel Assault Armor Set',
    faction: 'rebel',
    category: 'armor',
    minRank: 5,
    standingCost: 1_100,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Heavy battle armor suited for sustained planetary raids.',
  },
  {
    id: 'reb_armor_infiltrator',
    name: 'Infiltrator Recon Plate',
    faction: 'rebel',
    category: 'armor',
    minRank: 7,
    standingCost: 1_800,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Low-signature armor reserved for Special Forces infiltrators.',
  },
  // --- Rebel Weapons ---
  {
    id: 'reb_weapon_a280',
    name: 'A280 Alliance Blaster Rifle',
    faction: 'rebel',
    category: 'weapons',
    minRank: 1,
    standingCost: 300,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Hard-hitting Alliance infantry rifle built for rugged terrain.',
  },
  {
    id: 'reb_weapon_dh17',
    name: 'DH-17 Fleet Officer Carbine',
    faction: 'rebel',
    category: 'weapons',
    minRank: 5,
    standingCost: 1_100,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Rapid-fire close-quarters carbine for Special Forces teams.',
  },
  // --- Rebel Base Deeds ---
  {
    id: 'reb_base_detachment',
    name: 'Rebel Forward Outpost Deed',
    faction: 'rebel',
    category: 'base_deeds',
    minRank: 4,
    standingCost: 2_500,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Deed to establish a hidden Alliance forward detachment base.',
  },
  {
    id: 'reb_base_tactical',
    name: 'Rebel Tactical Headquarters Deed',
    faction: 'rebel',
    category: 'base_deeds',
    minRank: 7,
    standingCost: 5_000,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Deed for a fortified Alliance tactical command installation.',
  },
  // --- Rebel Vehicle Deeds ---
  {
    id: 'reb_vehicle_swoop',
    name: 'Alliance Recon Swoop Deed',
    faction: 'rebel',
    category: 'vehicle_deeds',
    minRank: 2,
    standingCost: 800,
    requiresSpecialForces: false,
    onLeaveAllowed: true,
    contraband: false,
    description: 'Stripped-down scout swoop for rapid sector travel.',
  },
  {
    id: 'reb_vehicle_flash',
    name: 'Flash Speeder Courier Deed',
    faction: 'rebel',
    category: 'vehicle_deeds',
    minRank: 6,
    standingCost: 2_000,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Shielded courier speeder cleared for Special Forces runners.',
  },
  // --- Rebel Pets / NPCs ---
  {
    id: 'reb_pet_commando_escort',
    name: 'Rebel Commando Escort',
    faction: 'rebel',
    category: 'pets_npcs',
    minRank: 3,
    standingCost: 500,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Contract token to summon an Alliance commando fire-team escort.',
  },
  {
    id: 'reb_pet_heavy_sentry',
    name: 'Reprogrammed Heavy Sentry',
    faction: 'rebel',
    category: 'pets_npcs',
    minRank: 6,
    standingCost: 2_200,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: false,
    description: 'Sliced combat droid unit deployed by Special Forces handlers.',
  },
  // --- Rebel Contraband ---
  {
    id: 'reb_contra_transponder',
    name: 'Spoofed Sector Transponder',
    faction: 'rebel',
    category: 'contraband',
    minRank: 3,
    standingCost: 750,
    requiresSpecialForces: false,
    onLeaveAllowed: false,
    contraband: true,
    description: 'Unregistered IFF emitter for slipping past orbital checkpoints.',
  },
  {
    id: 'reb_contra_med_stims',
    name: 'Unlicensed Combat Med-Stims',
    faction: 'rebel',
    category: 'contraband',
    minRank: 5,
    standingCost: 1_400,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: true,
    description: 'Restricted field stims reserved for Special Forces strike cells.',
  },
  {
    id: 'reb_contra_override',
    name: 'Garrison Override Data-Spike',
    faction: 'rebel',
    category: 'contraband',
    minRank: 8,
    standingCost: 3_000,
    requiresSpecialForces: true,
    onLeaveAllowed: false,
    contraband: true,
    description: 'Black-ops security spike for cracking high-rank terminals.',
  },
];

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(key.toLowerCase());
}

function isSafeId(key) {
  return typeof key === 'string' && SAFE_KEY_RE.test(key) && !isForbiddenKey(key);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function sanitizeText(input, maxLength = PERK_VENDOR_LIMITS.maxTextLength, fallback = '') {
  if (input === null || input === undefined) return fallback;
  let raw = '';
  if (typeof input === 'string') raw = input;
  else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  } else {
    return fallback;
  }
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function factionNameToCrc(name) {
  if (name === 'imperial') return PVP_FACTIONS.Imperial;
  if (name === 'rebel') return PVP_FACTIONS.Rebel;
  return PVP_FACTIONS.Neutral;
}

function normalizeFaction(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isInteger(input)) return null;
    const u32 = input >>> 0;
    if (u32 === PVP_FACTIONS.Imperial) return 'imperial';
    if (u32 === PVP_FACTIONS.Rebel) return 'rebel';
    if (u32 === PVP_FACTIONS.Neutral) return 'neutral';
    return null;
  }
  if (typeof input === 'string') {
    const clean = input.trim().toLowerCase();
    if (isForbiddenKey(clean)) return null;
    if (clean === 'imperial' || clean === 'rebel' || clean === 'neutral') return clean;
  }
  return null;
}

function getRankTable(faction) {
  if (faction === 'imperial') return IMPERIAL_PERK_RANKS;
  if (faction === 'rebel') return REBEL_PERK_RANKS;
  return null;
}

export function computePerkRank(faction, standing) {
  const table = getRankTable(faction);
  if (!table || typeof standing !== 'number' || !Number.isFinite(standing) || standing <= 0) {
    return Object.freeze({ rank: 0, title: 'Civilian', minStanding: 0 });
  }
  let matched = table[0];
  for (const row of table) {
    if (standing >= row.minStanding) matched = row;
    else break;
  }
  return matched;
}

function getRankEntry(faction, rank) {
  const table = getRankTable(faction);
  const safeRank = Number.isInteger(rank)
    ? Math.max(PERK_VENDOR_LIMITS.minRank, Math.min(PERK_VENDOR_LIMITS.maxRank, rank))
    : 0;
  if (!table) return Object.freeze({ rank: 0, title: 'Civilian', minStanding: 0 });
  return table[safeRank] ?? table[0];
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  if (!Object.isFrozen(value)) Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

function normalizePerkEntry(raw) {
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) return null;
  if (!isSafeId(raw.id)) return null;
  const faction = normalizeFaction(raw.faction);
  if (!faction || !isAlignedFaction(factionNameToCrc(faction))) return null;
  if (typeof raw.category !== 'string' || isForbiddenKey(raw.category) || !CATEGORY_SET.has(raw.category)) {
    return null;
  }
  if (typeof raw.minRank !== 'number' || !Number.isFinite(raw.minRank)) return null;
  if (typeof raw.standingCost !== 'number' || !Number.isFinite(raw.standingCost)) return null;
  const minRank = Math.max(PERK_VENDOR_LIMITS.minRank, Math.min(PERK_VENDOR_LIMITS.maxRank, Math.trunc(raw.minRank)));
  const standingCost = Math.max(0, Math.min(PERK_VENDOR_LIMITS.maxStandingCost, Math.trunc(raw.standingCost)));
  const name = sanitizeText(raw.name, 64, '');
  if (!name) return null;
  const requiresSpecialForces = Boolean(raw.requiresSpecialForces);
  const onLeaveAllowed = raw.onLeaveAllowed === undefined
    ? !requiresSpecialForces
    : (requiresSpecialForces ? false : Boolean(raw.onLeaveAllowed));
  return deepFreeze({
    id: raw.id,
    name,
    faction,
    factionCrc: factionNameToCrc(faction),
    category: raw.category,
    minRank,
    standingCost,
    requiresSpecialForces,
    onLeaveAllowed,
    contraband: Boolean(raw.contraband),
    refundable: raw.refundable === undefined ? true : Boolean(raw.refundable),
    description: sanitizeText(raw.description, 160, ''),
  });
}

export const DEFAULT_PERK_CATALOG = deepFreeze(
  RAW_DEFAULT_CATALOG.map((entry) => normalizePerkEntry(entry)).filter(Boolean),
);

function buildCatalogMap(rawCatalog, maxCatalogItems) {
  const source = Array.isArray(rawCatalog) ? rawCatalog : DEFAULT_PERK_CATALOG;
  const map = new Map();
  for (const item of source) {
    if (map.size >= maxCatalogItems) break;
    const normalized = normalizePerkEntry(item);
    if (!normalized) continue;
    if (!map.has(normalized.id)) map.set(normalized.id, normalized);
  }
  return map;
}

function defaultClock() {
  return Date.now();
}

function safeTimestamp(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  return fallback;
}

function createDefaultProfile(defaultMinReserve) {
  return {
    characterId: 'player',
    characterName: 'Operative',
    faction: 'neutral',
    factionCrc: PVP_FACTIONS.Neutral,
    standing: 0,
    minStandingReserve: defaultMinReserve,
    rankOverride: null,
    dutyStatus: 'on_leave',
  };
}

function evaluateEligibility(perk, profile) {
  const factionCrc = factionNameToCrc(profile.faction);
  if (!isAlignedFaction(factionCrc)) {
    return { eligible: false, reason: 'neutral_faction' };
  }
  if (profile.faction !== perk.faction) {
    return { eligible: false, reason: 'wrong_faction' };
  }
  if (perk.requiresSpecialForces && profile.dutyStatus !== 'special_forces') {
    return { eligible: false, reason: 'requires_special_forces' };
  }
  if (!perk.onLeaveAllowed && profile.dutyStatus === 'on_leave') {
    return { eligible: false, reason: 'on_leave_restricted' };
  }
  const rankEntry = profile.rankOverride !== null
    ? getRankEntry(profile.faction, profile.rankOverride)
    : computePerkRank(profile.faction, profile.standing);
  if (rankEntry.rank < perk.minRank) {
    return { eligible: false, reason: 'insufficient_rank' };
  }
  if (profile.standing < perk.standingCost) {
    return { eligible: false, reason: 'insufficient_standing' };
  }
  if (profile.standing - perk.standingCost < profile.minStandingReserve) {
    return { eligible: false, reason: 'below_standing_reserve' };
  }
  return { eligible: true, reason: null };
}

function formatProfileView(profile) {
  const rankEntry = profile.rankOverride !== null
    ? getRankEntry(profile.faction, profile.rankOverride)
    : computePerkRank(profile.faction, profile.standing);
  return {
    characterId: profile.characterId,
    characterName: profile.characterName,
    faction: profile.faction,
    factionCrc: profile.factionCrc,
    standing: profile.standing,
    minStandingReserve: profile.minStandingReserve,
    spendableStanding: Math.max(0, profile.standing - profile.minStandingReserve),
    rank: rankEntry.rank,
    rankTitle: rankEntry.title,
    rankIsOverride: profile.rankOverride !== null,
    dutyStatus: profile.dutyStatus,
    specialForces: profile.dutyStatus === 'special_forces',
  };
}

export function createGcwPerkVendorRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const maxStanding =
    typeof options.maxStanding === 'number' && Number.isFinite(options.maxStanding) && options.maxStanding >= 0
      ? Math.min(PERK_VENDOR_LIMITS.maxStanding, Math.trunc(options.maxStanding))
      : PERK_VENDOR_LIMITS.maxStanding;
  const maxLedgerEntries =
    typeof options.maxLedgerEntries === 'number' && Number.isFinite(options.maxLedgerEntries) && options.maxLedgerEntries >= 1
      ? Math.min(PERK_VENDOR_LIMITS.maxLedgerEntries, Math.trunc(options.maxLedgerEntries))
      : PERK_VENDOR_LIMITS.maxLedgerEntries;
  const maxCatalogItems =
    typeof options.maxCatalogItems === 'number' && Number.isFinite(options.maxCatalogItems) && options.maxCatalogItems >= 1
      ? Math.min(PERK_VENDOR_LIMITS.maxCatalogItems, Math.trunc(options.maxCatalogItems))
      : PERK_VENDOR_LIMITS.maxCatalogItems;
  const maxSubscribers =
    typeof options.maxSubscribers === 'number' && Number.isFinite(options.maxSubscribers) && options.maxSubscribers >= 1
      ? Math.min(PERK_VENDOR_LIMITS.maxSubscribers, Math.trunc(options.maxSubscribers))
      : PERK_VENDOR_LIMITS.maxSubscribers;
  const defaultMinReserve =
    typeof options.minStandingReserve === 'number' && Number.isFinite(options.minStandingReserve) && options.minStandingReserve >= 0
      ? Math.min(maxStanding, Math.trunc(options.minStandingReserve))
      : 0;
  const clock = typeof options.clock === 'function' ? options.clock : defaultClock;
  const catalogMap = buildCatalogMap(options.catalog, maxCatalogItems);
  const frozenBaseCatalog = deepFreeze([...catalogMap.values()]);
  const parityCoverage = getParityCoverageSummary();

  const subscribers = new Set();
  const ledgerMap = new Map();
  let nextTxSeq = 1;
  let profile = createDefaultProfile(defaultMinReserve);
  let categoryFilter = 'all';
  let lastAction = { ok: true, type: 'init', code: 'ready', message: 'Vendor ready.' };
  let stats = {
    purchasesCompleted: 0,
    purchasesRejected: 0,
    refundsCompleted: 0,
    refundsRejected: 0,
    ledgerEvicted: 0,
    standingSpent: 0,
    standingRefunded: 0,
  };

  function now(explicit) {
    if (explicit !== undefined) return safeTimestamp(explicit, 0);
    return safeTimestamp(clock(), 0);
  }

  function buildSnapshot() {
    const profileView = formatProfileView(profile);
    const catalog = [...catalogMap.values()].map((perk) => {
      const check = evaluateEligibility(perk, profile);
      return {
        ...perk,
        eligible: check.eligible,
        ineligibleReason: check.reason,
      };
    });
    const filteredCatalog = categoryFilter === 'all'
      ? catalog
      : catalog.filter((entry) => entry.category === categoryFilter);
    const purchases = [...ledgerMap.values()].reverse().map((entry) => ({ ...entry }));
    return deepFreeze({
      profile: profileView,
      categoryFilter,
      categories: ['all', ...PERK_CATEGORIES],
      categoryLabels: { ...CATEGORY_LABELS },
      catalog,
      filteredCatalog,
      purchases,
      stats: {
        ...stats,
        catalogSize: catalogMap.size,
        ledgerSize: ledgerMap.size,
        maxLedgerEntries,
        eligibleCount: catalog.filter((c) => c.eligible).length,
      },
      lastAction: { ...lastAction },
      parityMeta: {
        objectTagCount: PARITY_OBJECT_TAGS.length,
        wireMessages: parityCoverage.wireMessages,
        controllerCodecs: parityCoverage.controllerCodecs,
      },
    });
  }

  function emit() {
    const snap = buildSnapshot();
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber exceptions.
      }
    }
    return snap;
  }

  function failAction(type, code, message, extra = {}) {
    lastAction = { ok: false, type, code, message };
    return deepFreeze({ ok: false, reason: code, message, ...extra });
  }

  function setFactionProfile(nextProfile) {
    if (!isPlainObject(nextProfile) || hasForbiddenOwnKey(nextProfile)) {
      return failAction('profile', 'invalid_profile', 'Faction profile must be a plain object.');
    }

    let faction = profile.faction;
    if (Object.hasOwn(nextProfile, 'faction')) {
      const normalized = normalizeFaction(nextProfile.faction);
      if (!normalized) {
        return failAction('profile', 'invalid_faction', 'Invalid faction specified.');
      }
      faction = normalized;
    }

    let standing = profile.standing;
    if (Object.hasOwn(nextProfile, 'standing')) {
      if (typeof nextProfile.standing !== 'number' || !Number.isFinite(nextProfile.standing) || nextProfile.standing < 0) {
        return failAction('profile', 'invalid_standing', 'Standing must be a finite non-negative number.');
      }
      standing = Math.min(maxStanding, Math.trunc(nextProfile.standing));
    }

    let minStandingReserve = profile.minStandingReserve;
    if (Object.hasOwn(nextProfile, 'minStandingReserve')) {
      if (
        typeof nextProfile.minStandingReserve !== 'number' ||
        !Number.isFinite(nextProfile.minStandingReserve) ||
        nextProfile.minStandingReserve < 0
      ) {
        return failAction('profile', 'invalid_reserve', 'Minimum standing reserve must be a finite non-negative number.');
      }
      minStandingReserve = Math.min(maxStanding, Math.trunc(nextProfile.minStandingReserve));
    }

    let rankOverride = profile.rankOverride;
    if (Object.hasOwn(nextProfile, 'rank')) {
      if (nextProfile.rank === null) {
        rankOverride = null;
      } else if (
        typeof nextProfile.rank !== 'number' ||
        !Number.isFinite(nextProfile.rank) ||
        !Number.isInteger(nextProfile.rank) ||
        nextProfile.rank < PERK_VENDOR_LIMITS.minRank ||
        nextProfile.rank > PERK_VENDOR_LIMITS.maxRank
      ) {
        return failAction('profile', 'invalid_rank', 'Rank must be an integer between 0 and 11.');
      } else {
        rankOverride = nextProfile.rank;
      }
    } else if (faction === 'neutral') {
      rankOverride = null;
    }

    let dutyStatus = profile.dutyStatus;
    if (Object.hasOwn(nextProfile, 'dutyStatus')) {
      if (
        typeof nextProfile.dutyStatus !== 'string' ||
        isForbiddenKey(nextProfile.dutyStatus) ||
        !DUTY_STATUS_SET.has(nextProfile.dutyStatus)
      ) {
        return failAction('profile', 'invalid_duty_status', 'Invalid duty status.');
      }
      dutyStatus = nextProfile.dutyStatus;
    } else if (Object.hasOwn(nextProfile, 'specialForces')) {
      if (typeof nextProfile.specialForces !== 'boolean') {
        return failAction('profile', 'invalid_special_forces', 'specialForces must be a boolean.');
      }
      dutyStatus = nextProfile.specialForces ? 'special_forces' : 'on_leave';
    }

    if (Object.hasOwn(nextProfile, 'specialForces') && Object.hasOwn(nextProfile, 'dutyStatus')) {
      if (typeof nextProfile.specialForces !== 'boolean') {
        return failAction('profile', 'invalid_special_forces', 'specialForces must be a boolean.');
      }
      if (nextProfile.specialForces) {
        dutyStatus = 'special_forces';
      } else if (dutyStatus === 'special_forces') {
        dutyStatus = 'combatant';
      }
    }

    let characterId = profile.characterId;
    if (Object.hasOwn(nextProfile, 'characterId')) {
      if (!isSafeId(nextProfile.characterId)) {
        return failAction('profile', 'invalid_character_id', 'Invalid characterId.');
      }
      characterId = nextProfile.characterId;
    }

    let characterName = profile.characterName;
    if (Object.hasOwn(nextProfile, 'characterName')) {
      characterName = sanitizeText(nextProfile.characterName, 64, profile.characterName);
    }

    profile = {
      characterId,
      characterName,
      faction,
      factionCrc: factionNameToCrc(faction),
      standing,
      minStandingReserve,
      rankOverride,
      dutyStatus,
    };

    const view = formatProfileView(profile);
    lastAction = {
      ok: true,
      type: 'profile',
      code: 'profile_updated',
      message: `Profile updated: ${view.faction} ${view.rankTitle} (${view.standing} standing).`,
    };
    emit();
    return deepFreeze({ ok: true, profile: view });
  }

  function setCategoryFilter(cat) {
    if (typeof cat !== 'string' || isForbiddenKey(cat)) {
      return failAction('filter', 'invalid_category', 'Invalid category filter.', { categoryFilter });
    }
    const clean = cat.trim().toLowerCase();
    if (clean !== 'all' && !CATEGORY_SET.has(clean)) {
      return failAction('filter', 'invalid_category', `Unknown category: ${sanitizeText(clean, 32)}.`, {
        categoryFilter,
      });
    }
    categoryFilter = clean;
    lastAction = {
      ok: true,
      type: 'filter',
      code: 'filter_updated',
      message: `Showing ${CATEGORY_LABELS[clean] ?? clean}.`,
    };
    emit();
    return deepFreeze({ ok: true, categoryFilter });
  }

  function purchasePerk(perkId) {
    if (!isSafeId(perkId)) {
      stats.purchasesRejected += 1;
      const res = failAction('purchase', 'invalid_perk_id', 'Invalid perk identifier.');
      emit();
      return res;
    }
    const perk = catalogMap.get(perkId);
    if (!perk) {
      stats.purchasesRejected += 1;
      const res = failAction('purchase', 'unknown_perk', 'Perk not found in vendor catalog.');
      emit();
      return res;
    }
    const check = evaluateEligibility(perk, profile);
    if (!check.eligible) {
      stats.purchasesRejected += 1;
      const res = failAction('purchase', check.reason, `Cannot purchase ${perk.name}: ${check.reason}.`, {
        perkId: perk.id,
      });
      emit();
      return res;
    }

    const standingBefore = profile.standing;
    const standingAfter = standingBefore - perk.standingCost;
    const rankBefore = formatProfileView(profile).rank;
    profile = {
      ...profile,
      standing: standingAfter,
    };

    const purchaseId = `tx_${nextTxSeq}`;
    nextTxSeq += 1;

    if (ledgerMap.size >= maxLedgerEntries) {
      const oldestKey = ledgerMap.keys().next().value;
      if (oldestKey !== undefined) {
        ledgerMap.delete(oldestKey);
        stats.ledgerEvicted += 1;
      }
    }

    const entry = deepFreeze({
      purchaseId,
      perkId: perk.id,
      name: perk.name,
      category: perk.category,
      faction: perk.faction,
      factionCrc: perk.factionCrc,
      standingCost: perk.standingCost,
      rankAtPurchase: rankBefore,
      dutyStatusAtPurchase: profile.dutyStatus,
      contraband: perk.contraband,
      refundable: perk.refundable,
      refunded: false,
      refundAmount: 0,
      refundedAtMs: null,
      purchasedAtMs: now(),
      characterName: profile.characterName,
      standingBefore,
      standingAfter,
    });
    ledgerMap.set(purchaseId, entry);

    stats.purchasesCompleted += 1;
    stats.standingSpent += perk.standingCost;
    lastAction = {
      ok: true,
      type: 'purchase',
      code: 'purchased',
      message: `Purchased ${perk.name} for ${perk.standingCost} standing.`,
    };
    emit();
    return deepFreeze({
      ok: true,
      purchase: entry,
      standingAfter,
      profile: formatProfileView(profile),
    });
  }

  function recordPurchaseRefund(purchaseId) {
    if (!isSafeId(purchaseId)) {
      stats.refundsRejected += 1;
      const res = failAction('refund', 'invalid_purchase_id', 'Invalid purchase identifier.');
      emit();
      return res;
    }
    const existing = ledgerMap.get(purchaseId);
    if (!existing) {
      stats.refundsRejected += 1;
      const res = failAction('refund', 'unknown_purchase', 'Purchase record not found.');
      emit();
      return res;
    }
    if (existing.refunded) {
      stats.refundsRejected += 1;
      const res = failAction('refund', 'already_refunded', 'Purchase has already been refunded.', {
        purchaseId,
      });
      emit();
      return res;
    }
    if (!existing.refundable) {
      stats.refundsRejected += 1;
      const res = failAction('refund', 'not_refundable', 'Purchase is not refundable.', {
        purchaseId,
      });
      emit();
      return res;
    }
    if (profile.faction !== existing.faction) {
      stats.refundsRejected += 1;
      const res = failAction(
        'refund',
        'wrong_faction',
        'Cannot refund purchase while aligned with a different faction.',
        { purchaseId },
      );
      emit();
      return res;
    }

    const standingBefore = profile.standing;
    const standingAfter = Math.min(maxStanding, standingBefore + existing.standingCost);
    const refundAmount = standingAfter - standingBefore;
    profile = {
      ...profile,
      standing: standingAfter,
    };

    const updated = deepFreeze({
      ...existing,
      refunded: true,
      refundAmount,
      refundedAtMs: now(),
    });
    ledgerMap.set(purchaseId, updated);

    stats.refundsCompleted += 1;
    stats.standingRefunded += refundAmount;
    lastAction = {
      ok: true,
      type: 'refund',
      code: 'refunded',
      message: `Refunded ${existing.name} (+${refundAmount} standing).`,
    };
    emit();
    return deepFreeze({
      ok: true,
      purchase: updated,
      refundAmount,
      standingAfter,
      profile: formatProfileView(profile),
    });
  }

  function getCatalog() {
    return frozenBaseCatalog;
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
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
    ledgerMap.clear();
    nextTxSeq = 1;
    profile = createDefaultProfile(defaultMinReserve);
    categoryFilter = 'all';
    stats = {
      purchasesCompleted: 0,
      purchasesRejected: 0,
      refundsCompleted: 0,
      refundsRejected: 0,
      ledgerEvicted: 0,
      standingSpent: 0,
      standingRefunded: 0,
    };
    lastAction = { ok: true, type: 'reset', code: 'reset', message: 'Vendor state reset.' };
    if (isPlainObject(options.initialProfile) && !hasForbiddenOwnKey(options.initialProfile)) {
      setFactionProfile(options.initialProfile);
    } else {
      emit();
    }
    return buildSnapshot();
  }

  if (isPlainObject(options.initialProfile) && !hasForbiddenOwnKey(options.initialProfile)) {
    setFactionProfile(options.initialProfile);
  }

  return Object.freeze({
    setFactionProfile,
    setCategoryFilter,
    purchasePerk,
    recordPurchaseRefund,
    getCatalog,
    getSnapshot,
    subscribe,
    reset,
  });
}

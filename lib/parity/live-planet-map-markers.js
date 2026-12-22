// Live classic SWG Source Planetary Map Markers, Category Filters & Nearest-Service Finder.
// Wires existing parity modules:
//   - object-baselines.js (OBJECT_TAGS.WAYP, WIRE_TAG_TO_NAME)
//   - ui-mediators.js     (SAFE_KEY_RE, SWG_RADAR_LIMITS, sanitizeMacroText)
//   - index.js            (PARITY_OBJECT_TAGS, UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)
//
// Pure, zero-host-path, browser-safe ESM: zero node:* imports, zero Math.random, zero Date.now.

import { OBJECT_TAGS, WIRE_TAG_TO_NAME } from './object-baselines.js';
import { SAFE_KEY_RE, SWG_RADAR_LIMITS, sanitizeMacroText } from './ui-mediators.js';
import {
  PARITY_OBJECT_TAGS,
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
} from './index.js';

export const PLANET_MAP_WAYPOINT_TAG = OBJECT_TAGS.WAYP;

export const CLASSIC_SWG_PLANETS = Object.freeze([
  'tatooine',
  'naboo',
  'corellia',
  'talus',
  'rori',
  'lok',
  'dantooine',
  'dathomir',
  'yavin4',
  'endor',
]);

export const PLANET_DISPLAY_NAMES = Object.freeze({
  tatooine: 'Tatooine',
  naboo: 'Naboo',
  corellia: 'Corellia',
  talus: 'Talus',
  rori: 'Rori',
  lok: 'Lok',
  dantooine: 'Dantooine',
  dathomir: 'Dathomir',
  yavin4: 'Yavin 4',
  endor: 'Endor',
});

export const PLANET_MAP_CATEGORIES = Object.freeze([
  'starport',
  'shuttleport',
  'cloning',
  'bank',
  'bazaar',
  'cantina',
  'hospital',
  'garage',
  'mission_terminal',
  'poi',
  'city',
  'custom',
]);

export const CATEGORY_LABELS = Object.freeze({
  starport: 'Starport',
  shuttleport: 'Shuttleport',
  cloning: 'Cloning Facility',
  bank: 'Bank',
  bazaar: 'Bazaar',
  cantina: 'Cantina',
  hospital: 'Hospital / Med Center',
  garage: 'Garage',
  mission_terminal: 'Mission Terminal',
  poi: 'Point of Interest',
  city: 'City',
  custom: 'Custom Waypoint',
});

export const CATEGORY_WAYPOINT_COLORS = Object.freeze({
  starport: 'blue',
  shuttleport: 'blue',
  cloning: 'white',
  bank: 'yellow',
  bazaar: 'yellow',
  cantina: 'purple',
  hospital: 'green',
  garage: 'orange',
  mission_terminal: 'orange',
  poi: 'green',
  city: 'white',
  custom: 'blue',
});

export const COMPASS_DIRECTIONS = Object.freeze([
  'N',
  'NE',
  'E',
  'SE',
  'S',
  'SW',
  'W',
  'NW',
]);

export const PLANET_MAP_MARKER_LIMITS = Object.freeze({
  maxMarkersPerPlanet: 512,
  maxCustomMarkersPerPlanet: 256,
  maxBatchImport: 256,
  maxSearchLength: 128,
  maxLabelLength: 80,
  maxCityLength: 48,
  maxNotesLength: 160,
  maxCoord: 8_192,
  mapWidth: 16_384,
  defaultNearestLimit: 10,
  maxNearestLimit: 50,
  maxSubscribers: 64,
  dedupEpsilon: 1,
});

const COVERAGE_SNAPSHOT = getParityCoverageSummary();

export const PARITY_WIRING_INFO = Object.freeze({
  waypTag: OBJECT_TAGS.WAYP,
  waypName: WIRE_TAG_TO_NAME[OBJECT_TAGS.WAYP] ?? 'WAYP',
  waypRegistered: PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.WAYP),
  planetMapModelRegistered: UI_MEDIATOR_MODEL_NAMES.includes('PlanetMapModel'),
  groundRadarModelRegistered: UI_MEDIATOR_MODEL_NAMES.includes('GroundRadarModel'),
  radarDefaultRange: SWG_RADAR_LIMITS.defaultRange,
  radarMaxRange: SWG_RADAR_LIMITS.maxRange,
  coverageSummary: COVERAGE_SNAPSHOT,
});

const PLANET_SET = new Set(CLASSIC_SWG_PLANETS);
const CATEGORY_SET = new Set(PLANET_MAP_CATEGORIES);
const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'hasownproperty',
]);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function mkSeed(id, planet, label, category, x, y, z, city = '', notes = '') {
  return Object.freeze({
    id,
    planet,
    label,
    category,
    x,
    y,
    z,
    city,
    notes,
  });
}

// Canonical classic SWG Source key cities, travel hubs, services, and POIs across all 10 planets.
export const SEEDED_PLANET_MARKERS = Object.freeze([
  // Tatooine
  mkSeed('tat_mos_eisley_city', 'tatooine', 'Mos Eisley', 'city', 3528, 5, -4804, 'Mos Eisley', 'Bustling spaceport hub'),
  mkSeed('tat_mos_eisley_starport', 'tatooine', 'Mos Eisley Starport', 'starport', 3528, 5, -4804, 'Mos Eisley', 'Interplanetary travel'),
  mkSeed('tat_mos_eisley_cloning', 'tatooine', 'Mos Eisley Cloning Facility', 'cloning', 3309, 5, -4973, 'Mos Eisley', 'Insurance and cloning'),
  mkSeed('tat_mos_eisley_bank', 'tatooine', 'Mos Eisley Bank', 'bank', 3437, 5, -4722, 'Mos Eisley', 'Galactic banking terminal'),
  mkSeed('tat_mos_eisley_bazaar', 'tatooine', 'Mos Eisley Bazaar Terminal', 'bazaar', 3429, 5, -4716, 'Mos Eisley', 'Regional commodities'),
  mkSeed('tat_mos_eisley_cantina', 'tatooine', 'Mos Eisley Cantina', 'cantina', 3431, 5, -4799, 'Mos Eisley', 'Entertainers and buffs'),
  mkSeed('tat_mos_eisley_hospital', 'tatooine', 'Mos Eisley Medical Center', 'hospital', 3388, 5, -4606, 'Mos Eisley', 'Doctors and healing'),
  mkSeed('tat_mos_eisley_garage', 'tatooine', 'Mos Eisley Garage', 'garage', 3503, 5, -4906, 'Mos Eisley', 'Vehicle repair'),
  mkSeed('tat_mos_eisley_mission', 'tatooine', 'Mos Eisley Mission Terminal', 'mission_terminal', 3488, 5, -4774, 'Mos Eisley', 'General contracts'),
  mkSeed('tat_mos_espa_starport', 'tatooine', 'Mos Espa Starport', 'starport', -2829, 5, 2080, 'Mos Espa', 'Interplanetary travel'),
  mkSeed('tat_mos_entha_starport', 'tatooine', 'Mos Entha Starport', 'starport', 1244, 7, 3076, 'Mos Entha', 'Interplanetary travel'),
  mkSeed('tat_bestine_starport', 'tatooine', 'Bestine Starport', 'starport', -1376, 12, -3576, 'Bestine', 'Imperial capital hub'),
  mkSeed('tat_anchorhead_shuttle', 'tatooine', 'Anchorhead Shuttleport', 'shuttleport', 55, 52, -5320, 'Anchorhead', 'Local planetary shuttle'),
  mkSeed('tat_wayfar_shuttle', 'tatooine', 'Wayfar Shuttleport', 'shuttleport', -5088, 75, -6596, 'Wayfar', 'Local planetary shuttle'),
  mkSeed('tat_poi_krayt_graveyard', 'tatooine', 'Krayt Graveyard', 'poi', 6704, 15, 4215, '', 'Ancient skeletal dunes'),
  mkSeed('tat_poi_tusken_fort', 'tatooine', 'Fort Tusken', 'poi', -3966, 22, 6239, '', 'Sand People stronghold'),

  // Naboo
  mkSeed('nab_theed_city', 'naboo', 'Theed', 'city', -4856, 6, 4162, 'Theed', 'Royal capital city'),
  mkSeed('nab_theed_starport', 'naboo', 'Theed Starport', 'starport', -4856, 6, 4162, 'Theed', 'Interplanetary travel'),
  mkSeed('nab_theed_cloning', 'naboo', 'Theed Cloning Facility', 'cloning', -5021, 6, 4050, 'Theed', 'Insurance and cloning'),
  mkSeed('nab_theed_bank', 'naboo', 'Theed Bank', 'bank', -5460, 6, 4342, 'Theed', 'Galactic banking terminal'),
  mkSeed('nab_theed_bazaar', 'naboo', 'Theed Bazaar Terminal', 'bazaar', -5475, 6, 4330, 'Theed', 'Regional commodities'),
  mkSeed('nab_theed_cantina', 'naboo', 'Theed Cantina', 'cantina', -5562, 6, 4188, 'Theed', 'Entertainers and buffs'),
  mkSeed('nab_theed_hospital', 'naboo', 'Theed Medical Center', 'hospital', -5120, 6, 4370, 'Theed', 'Doctors and healing'),
  mkSeed('nab_theed_garage', 'naboo', 'Theed Garage', 'garage', -4988, 6, 4278, 'Theed', 'Vehicle repair'),
  mkSeed('nab_theed_mission', 'naboo', 'Theed Mission Terminal', 'mission_terminal', -4896, 6, 4110, 'Theed', 'General contracts'),
  mkSeed('nab_moenia_starport', 'naboo', 'Moenia Starport', 'starport', 4734, 4, -4677, 'Moenia', 'Interplanetary travel'),
  mkSeed('nab_kaadara_starport', 'naboo', 'Kaadara Starport', 'starport', 5280, -192, 6688, 'Kaadara', 'Interplanetary travel'),
  mkSeed('nab_keren_starport', 'naboo', 'Keren Starport', 'starport', 1352, 13, 2768, 'Keren', 'Interplanetary travel'),
  mkSeed('nab_deeja_shuttle', 'naboo', "Dee'ja Peak Shuttleport", 'shuttleport', 5332, 327, -1580, "Dee'ja Peak", 'Mountain shuttleport'),
  mkSeed('nab_poi_gungan_sacred', 'naboo', 'Gungan Sacred Place', 'poi', -2016, 4, -5236, '', 'Ancient stone statues'),

  // Corellia
  mkSeed('cor_coronet_city', 'corellia', 'Coronet', 'city', -51, 28, -4735, 'Coronet', 'Major galactic trade hub'),
  mkSeed('cor_coronet_starport', 'corellia', 'Coronet Starport', 'starport', -51, 28, -4735, 'Coronet', 'Interplanetary travel'),
  mkSeed('cor_coronet_cloning', 'corellia', 'Coronet Cloning Facility', 'cloning', -211, 28, -4562, 'Coronet', 'Insurance and cloning'),
  mkSeed('cor_coronet_bank', 'corellia', 'Coronet Bank', 'bank', -144, 28, -4646, 'Coronet', 'Galactic banking terminal'),
  mkSeed('cor_coronet_bazaar', 'corellia', 'Coronet Bazaar Terminal', 'bazaar', -138, 28, -4639, 'Coronet', 'Regional commodities'),
  mkSeed('cor_coronet_cantina', 'corellia', 'Coronet Cantina', 'cantina', -164, 28, -4722, 'Coronet', 'Entertainers and buffs'),
  mkSeed('cor_coronet_hospital', 'corellia', 'Coronet Medical Center', 'hospital', -235, 28, -4482, 'Coronet', 'Doctors and healing'),
  mkSeed('cor_coronet_garage', 'corellia', 'Coronet Garage', 'garage', -95, 28, -4680, 'Coronet', 'Vehicle repair'),
  mkSeed('cor_coronet_mission', 'corellia', 'Coronet Mission Terminal', 'mission_terminal', -112, 28, -4655, 'Coronet', 'General contracts'),
  mkSeed('cor_tyrena_starport', 'corellia', 'Tyrena Starport', 'starport', -4976, 21, -2228, 'Tyrena', 'Interplanetary travel'),
  mkSeed('cor_kor_vella_starport', 'corellia', 'Kor Vella Starport', 'starport', -3136, 31, 2896, 'Kor Vella', 'Interplanetary travel'),
  mkSeed('cor_bela_vistal_shuttle', 'corellia', 'Bela Vistal Shuttleport', 'shuttleport', 6748, 330, -5620, 'Bela Vistal', 'Local planetary shuttle'),
  mkSeed('cor_doaba_starport', 'corellia', 'Doaba Guerfel Starport', 'starport', 3376, 308, 5696, 'Doaba Guerfel', 'Interplanetary travel'),
  mkSeed('cor_poi_rogue_corsec', 'corellia', 'Rogue CorSec Base', 'poi', 5292, 21, 1528, '', 'Fortified compound'),

  // Talus
  mkSeed('tal_dearic_city', 'talus', 'Dearic', 'city', 263, 6, -2952, 'Dearic', 'Corellian twin planet hub'),
  mkSeed('tal_dearic_starport', 'talus', 'Dearic Starport', 'starport', 263, 6, -2952, 'Dearic', 'Interplanetary travel'),
  mkSeed('tal_dearic_cloning', 'talus', 'Dearic Cloning Facility', 'cloning', 335, 6, -2810, 'Dearic', 'Insurance and cloning'),
  mkSeed('tal_dearic_bank', 'talus', 'Dearic Bank', 'bank', 310, 6, -2912, 'Dearic', 'Galactic banking terminal'),
  mkSeed('tal_dearic_cantina', 'talus', 'Dearic Cantina', 'cantina', 460, 6, -2980, 'Dearic', 'Entertainers and buffs'),
  mkSeed('tal_dearic_hospital', 'talus', 'Dearic Medical Center', 'hospital', 415, 6, -2840, 'Dearic', 'Doctors and healing'),
  mkSeed('tal_nashal_starport', 'talus', 'Nashal Starport', 'starport', 4456, 2, 5352, 'Nashal', 'Interplanetary travel'),
  mkSeed('tal_imperial_outpost', 'talus', 'Imperial Outpost', 'shuttleport', -2224, 20, 2312, 'Imperial Outpost', 'Outpost shuttlepad'),
  mkSeed('tal_poi_creature_village', 'talus', 'Lost Village of Durbin', 'poi', 4215, 9, 1085, '', 'Abandoned settlement'),

  // Rori
  mkSeed('ror_narmle_city', 'rori', 'Narmle', 'city', -5374, 80, -2188, 'Narmle', 'Swamp moon capital'),
  mkSeed('ror_narmle_starport', 'rori', 'Narmle Starport', 'starport', -5374, 80, -2188, 'Narmle', 'Interplanetary travel'),
  mkSeed('ror_narmle_cloning', 'rori', 'Narmle Cloning Facility', 'cloning', -5280, 80, -2296, 'Narmle', 'Insurance and cloning'),
  mkSeed('ror_narmle_cantina', 'rori', 'Narmle Cantina', 'cantina', -5180, 80, -2310, 'Narmle', 'Entertainers and buffs'),
  mkSeed('ror_narmle_hospital', 'rori', 'Narmle Medical Center', 'hospital', -5210, 80, -2230, 'Narmle', 'Doctors and healing'),
  mkSeed('ror_restuss_starport', 'rori', 'Restuss Starport', 'starport', 5288, 80, 5688, 'Restuss', 'Northern lakeside city'),
  mkSeed('ror_rebel_outpost', 'rori', 'Rebel Outpost', 'shuttleport', 3672, 96, -6404, 'Rebel Outpost', 'Outpost shuttlepad'),
  mkSeed('ror_poi_kobola_mine', 'rori', 'Kobola Spice Mine', 'poi', 7250, 76, 62, '', 'Underground spice mine'),

  // Lok
  mkSeed('lok_nym_city', 'lok', "Nym's Stronghold", 'city', 478, 9, 5510, "Nym's Stronghold", 'Pirate stronghold hub'),
  mkSeed('lok_nym_starport', 'lok', "Nym's Stronghold Starport", 'starport', 478, 9, 5510, "Nym's Stronghold", 'Interplanetary travel'),
  mkSeed('lok_nym_cloning', 'lok', "Nym's Cloning Facility", 'cloning', 420, 9, 5140, "Nym's Stronghold", 'Insurance and cloning'),
  mkSeed('lok_nym_cantina', 'lok', "Nym's Cantina", 'cantina', 468, 9, 5212, "Nym's Stronghold", 'Entertainers and buffs'),
  mkSeed('lok_nym_garage', 'lok', "Nym's Garage", 'garage', 520, 9, 5360, "Nym's Stronghold", 'Vehicle repair'),
  mkSeed('lok_imperial_outpost', 'lok', 'Imperial Outpost', 'shuttleport', -1904, 12, -3120, 'Imperial Outpost', 'Volcanic plain outpost'),
  mkSeed('lok_poi_kimogila_town', 'lok', 'Kimogila Town', 'poi', -70, 12, 2600, '', 'Ancient sulfur ruins'),

  // Dantooine
  mkSeed('dan_mining_outpost', 'dantooine', 'Mining Outpost', 'city', -640, 3, 2504, 'Mining Outpost', 'Northern frontier hub'),
  mkSeed('dan_mining_starport', 'dantooine', 'Mining Outpost Starport', 'starport', -640, 3, 2504, 'Mining Outpost', 'Interplanetary travel'),
  mkSeed('dan_mining_cloning', 'dantooine', 'Mining Outpost Cloning', 'cloning', -608, 3, 2418, 'Mining Outpost', 'Insurance and cloning'),
  mkSeed('dan_mining_hospital', 'dantooine', 'Mining Outpost Med Center', 'hospital', -628, 3, 2460, 'Mining Outpost', 'Doctors and healing'),
  mkSeed('dan_agro_outpost', 'dantooine', 'Agro Outpost', 'shuttleport', 1560, 4, -6416, 'Agro Outpost', 'Southern plains shuttle'),
  mkSeed('dan_imperial_outpost', 'dantooine', 'Imperial Outpost', 'shuttleport', -4208, 3, -2416, 'Imperial Outpost', 'Western garrison shuttle'),
  mkSeed('dan_poi_jedi_temple', 'dantooine', 'Jedi Temple Ruins', 'poi', 4206, 2, 5264, '', 'Overgrown ancient ruins'),

  // Dathomir
  mkSeed('dat_science_outpost', 'dathomir', 'Science Outpost', 'city', -88, 18, -1600, 'Science Outpost', 'Research frontier hub'),
  mkSeed('dat_science_starport', 'dathomir', 'Science Outpost Starport', 'starport', -88, 18, -1600, 'Science Outpost', 'Interplanetary travel'),
  mkSeed('dat_science_cloning', 'dathomir', 'Science Outpost Cloning', 'cloning', -52, 18, -1580, 'Science Outpost', 'Insurance and cloning'),
  mkSeed('dat_science_hospital', 'dathomir', 'Science Outpost Med Center', 'hospital', -112, 18, -1564, 'Science Outpost', 'Doctors and healing'),
  mkSeed('dat_trade_outpost', 'dathomir', 'Trade Outpost', 'starport', 616, 6, 3092, 'Trade Outpost', 'Northern trading hub'),
  mkSeed('dat_poi_nightsister_stronghold', 'dathomir', 'Nightsister Stronghold', 'poi', -4010, 122, -62, '', 'Hazardous clan fortress'),

  // Yavin 4
  mkSeed('yav_labor_outpost', 'yavin4', 'Labor Outpost', 'city', -6920, 73, -5728, 'Labor Outpost', 'Jungle moon western hub'),
  mkSeed('yav_labor_starport', 'yavin4', 'Labor Outpost Starport', 'starport', -6920, 73, -5728, 'Labor Outpost', 'Interplanetary travel'),
  mkSeed('yav_labor_cloning', 'yavin4', 'Labor Outpost Cloning', 'cloning', -6870, 73, -5704, 'Labor Outpost', 'Insurance and cloning'),
  mkSeed('yav_mining_starport', 'yavin4', 'Mining Outpost Starport', 'starport', -312, 35, 4896, 'Mining Outpost', 'Northern jungle starport'),
  mkSeed('yav_imperial_outpost', 'yavin4', 'Imperial Outpost', 'shuttleport', 4032, 37, -6248, 'Imperial Outpost', 'Eastern garrison shuttle'),
  mkSeed('yav_poi_massassi_temple', 'yavin4', 'Great Massassi Temple', 'poi', -3142, 42, -2988, '', 'Stepped stone monument'),

  // Endor
  mkSeed('end_smuggler_outpost', 'endor', 'Smuggler Outpost', 'city', -950, 73, 1554, 'Smuggler Outpost', 'Forest moon trade hub'),
  mkSeed('end_smuggler_starport', 'endor', 'Smuggler Outpost Starport', 'starport', -950, 73, 1554, 'Smuggler Outpost', 'Interplanetary travel'),
  mkSeed('end_smuggler_cloning', 'endor', 'Smuggler Outpost Cloning', 'cloning', -912, 73, 1528, 'Smuggler Outpost', 'Insurance and cloning'),
  mkSeed('end_research_starport', 'endor', 'Research Outpost Starport', 'starport', 3208, 24, -3496, 'Research Outpost', 'Southeastern science hub'),
  mkSeed('end_research_mission', 'endor', 'Research Mission Terminal', 'mission_terminal', 3234, 24, -3460, 'Research Outpost', 'Survey and scout contracts'),
  mkSeed('end_poi_ewok_village', 'endor', 'Ewok Lake Village', 'poi', 1476, 18, -3272, '', 'Treetop canopy village'),
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim().toLowerCase();
  return FORBIDDEN_KEYS.has(trimmed);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function clampInt(value, min, max, fallback) {
  if (!isFiniteNum(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function sanitizeText(input, maxLength = 64) {
  if (input === null || input === undefined) return '';
  let raw = '';
  if (typeof input === 'string') raw = input;
  else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  } else {
    return '';
  }
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function normalizePlanet(input) {
  if (typeof input !== 'string' || isForbiddenKey(input)) return null;
  const slug = sanitizeText(input, 48).toLowerCase().replace(/[\s_-]+/g, '');
  if (!slug || FORBIDDEN_KEYS.has(slug)) return null;
  return PLANET_SET.has(slug) ? slug : null;
}

function normalizeCategory(input) {
  if (typeof input !== 'string' || isForbiddenKey(input)) return null;
  const slug = sanitizeText(input, 48).toLowerCase().replace(/[\s-]+/g, '_');
  if (!slug || FORBIDDEN_KEYS.has(slug)) return null;
  return CATEGORY_SET.has(slug) ? slug : null;
}

function normalizeMarkerId(input) {
  if (typeof input !== 'string' || isForbiddenKey(input)) return null;
  const trimmed = input.trim();
  if (!trimmed || !SAFE_KEY_RE.test(trimmed) || isForbiddenKey(trimmed)) return null;
  return trimmed;
}

function isDenseArray(value) {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!Object.hasOwn(value, i)) return false;
  }
  return true;
}

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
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
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function worldToMapUv(x, z, mapWidth) {
  const half = mapWidth / 2;
  const u = Math.max(0, Math.min(1, (x + half) / mapWidth));
  const v = Math.max(0, Math.min(1, (half - z) / mapWidth));
  return { u: normalizeZero(u), v: normalizeZero(v) };
}

function computeBearing(originX, originY, originZ, targetX, targetY, targetZ) {
  const dx = normalizeZero(targetX - originX);
  const dy = normalizeZero(targetY - originY);
  const dz = normalizeZero(targetZ - originZ);
  const distance = normalizeZero(Math.hypot(dx, dz));
  const distance3d = normalizeZero(Math.hypot(dx, dy, dz));
  if (distance === 0) {
    return {
      dx: 0,
      dy,
      dz: 0,
      distance: 0,
      distance3d,
      headingDeg: 0,
      compass: COMPASS_DIRECTIONS[0],
    };
  }
  // SWG world XZ: +X is East, +Z is North. atan2(dx, dz) gives clockwise bearing from North.
  const rawDeg = (Math.atan2(dx, dz) * 180) / Math.PI;
  const headingDeg = normalizeZero((rawDeg + 360) % 360);
  const sector = Math.floor(((headingDeg + 22.5) % 360) / 45);
  return {
    dx,
    dy,
    dz,
    distance,
    distance3d,
    headingDeg,
    compass: COMPASS_DIRECTIONS[sector] ?? COMPASS_DIRECTIONS[0],
  };
}

function parseCoords(input, maxCoord) {
  if (!isPlainObject(input)) return null;
  if (!Object.hasOwn(input, 'x') || !Object.hasOwn(input, 'z')) return null;
  const x = input.x;
  const z = input.z;
  const y = Object.hasOwn(input, 'y') && input.y !== undefined ? input.y : 0;
  if (!isFiniteNum(x) || !isFiniteNum(z) || !isFiniteNum(y)) return null;
  if (Math.abs(x) > maxCoord || Math.abs(z) > maxCoord || Math.abs(y) > maxCoord) return null;
  return {
    x: normalizeZero(x),
    y: normalizeZero(y),
    z: normalizeZero(z),
  };
}

function normalizeLabelKey(label) {
  return sanitizeText(label, PLANET_MAP_MARKER_LIMITS.maxLabelLength).toLowerCase();
}

function hasUnsafeKeyInObject(obj) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenKey(keys[i])) return true;
  }
  return false;
}

export function createPlanetMapMarkersRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxMarkersPerPlanet = clampInt(
    options.maxMarkersPerPlanet,
    1,
    4_096,
    PLANET_MAP_MARKER_LIMITS.maxMarkersPerPlanet,
  );
  const maxCustomMarkersPerPlanet = clampInt(
    options.maxCustomMarkersPerPlanet,
    1,
    maxMarkersPerPlanet,
    Math.min(PLANET_MAP_MARKER_LIMITS.maxCustomMarkersPerPlanet, maxMarkersPerPlanet),
  );
  const maxBatchImport = clampInt(
    options.maxBatchImport,
    1,
    1_024,
    PLANET_MAP_MARKER_LIMITS.maxBatchImport,
  );
  const maxCoord = isFiniteNum(options.maxCoord) && options.maxCoord > 0
    ? Math.min(options.maxCoord, 65_536)
    : PLANET_MAP_MARKER_LIMITS.maxCoord;
  const mapWidth = isFiniteNum(options.mapWidth) && options.mapWidth > 0
    ? Math.min(options.mapWidth, 131_072)
    : Math.max(PLANET_MAP_MARKER_LIMITS.mapWidth, maxCoord * 2);
  const dedupEpsilon = isFiniteNum(options.dedupEpsilon) && options.dedupEpsilon >= 0
    ? options.dedupEpsilon
    : PLANET_MAP_MARKER_LIMITS.dedupEpsilon;
  const includeSeeded = options.includeSeeded !== false;
  const initialPlanet = normalizePlanet(options.planet) ?? 'tatooine';
  const initialPlayerPos = parseCoords(options.playerPosition, maxCoord) ?? { x: 0, y: 0, z: 0 };
  const initialNowMs = isFiniteNum(options.initialNowMs) ? normalizeZero(options.initialNowMs) : 0;
  const externalClock = typeof options.clock === 'function' ? options.clock : null;

  const limits = Object.freeze({
    maxMarkersPerPlanet,
    maxCustomMarkersPerPlanet,
    maxBatchImport,
    maxSearchLength: PLANET_MAP_MARKER_LIMITS.maxSearchLength,
    maxLabelLength: PLANET_MAP_MARKER_LIMITS.maxLabelLength,
    maxCityLength: PLANET_MAP_MARKER_LIMITS.maxCityLength,
    maxNotesLength: PLANET_MAP_MARKER_LIMITS.maxNotesLength,
    maxCoord,
    mapWidth,
    defaultNearestLimit: PLANET_MAP_MARKER_LIMITS.defaultNearestLimit,
    maxNearestLimit: PLANET_MAP_MARKER_LIMITS.maxNearestLimit,
    maxSubscribers: PLANET_MAP_MARKER_LIMITS.maxSubscribers,
    dedupEpsilon,
  });

  // Per-planet Map<id, FrozenMarker>
  const markersByPlanet = new Map();
  const enabledCategories = new Set();
  const subscribers = new Set();

  let activePlanet = initialPlanet;
  let playerPos = { ...initialPlayerPos };
  let searchQuery = '';
  let nextSeq = 1;
  let tickCount = 0;
  let nowMs = initialNowMs;

  if (externalClock) {
    try {
      const sample = externalClock();
      if (isFiniteNum(sample) && sample > nowMs) {
        nowMs = normalizeZero(sample);
      }
    } catch {
      // Keep initialNowMs if injected clock throws on init.
    }
  }

  function ensurePlanetMap(planet) {
    let map = markersByPlanet.get(planet);
    if (!map) {
      map = new Map();
      markersByPlanet.set(planet, map);
    }
    return map;
  }

  function buildMarkerRecord({ id, planet, label, category, x, y, z, city, notes, seeded, createdAtMs }) {
    const uv = worldToMapUv(x, z, mapWidth);
    return deepFreeze({
      id,
      planet,
      label,
      category,
      x: normalizeZero(x),
      y: normalizeZero(y),
      z: normalizeZero(z),
      u: uv.u,
      v: uv.v,
      city,
      notes,
      color: CATEGORY_WAYPOINT_COLORS[category] ?? 'blue',
      seeded: Boolean(seeded),
      waypTag: OBJECT_TAGS.WAYP,
      createdAtMs: normalizeZero(createdAtMs),
    });
  }

  function seedPlanetData(withSeeded) {
    markersByPlanet.clear();
    for (const p of CLASSIC_SWG_PLANETS) {
      markersByPlanet.set(p, new Map());
    }
    if (!withSeeded) return;
    for (let i = 0; i < SEEDED_PLANET_MARKERS.length; i += 1) {
      const seed = SEEDED_PLANET_MARKERS[i];
      const map = ensurePlanetMap(seed.planet);
      if (map.size >= maxMarkersPerPlanet) continue;
      map.set(
        seed.id,
        buildMarkerRecord({
          id: seed.id,
          planet: seed.planet,
          label: seed.label,
          category: seed.category,
          x: seed.x,
          y: seed.y,
          z: seed.z,
          city: seed.city,
          notes: seed.notes,
          seeded: true,
          createdAtMs: initialNowMs,
        }),
      );
    }
  }

  function resetCategories() {
    enabledCategories.clear();
    for (const cat of PLANET_MAP_CATEGORIES) {
      enabledCategories.add(cat);
    }
  }

  function readClock() {
    if (!externalClock) return nowMs;
    try {
      const value = externalClock();
      return isFiniteNum(value) ? normalizeZero(value) : NaN;
    } catch {
      return NaN;
    }
  }

  function countCustomMarkers(planetMap) {
    let count = 0;
    for (const m of planetMap.values()) {
      if (!m.seeded) count += 1;
    }
    return count;
  }

  function findDuplicate(planetMap, candidate) {
    if (planetMap.has(candidate.id)) {
      return { reason: 'duplicate_id', existingId: candidate.id };
    }
    const candLabel = normalizeLabelKey(candidate.label);
    for (const existing of planetMap.values()) {
      if (existing.category !== candidate.category) continue;
      if (normalizeLabelKey(existing.label) !== candLabel) continue;
      const dist = Math.hypot(existing.x - candidate.x, existing.z - candidate.z);
      if (dist <= dedupEpsilon) {
        return { reason: 'duplicate_marker', existingId: existing.id };
      }
    }
    return null;
  }

  function matchesSearch(marker, queryLower) {
    if (!queryLower) return true;
    return (
      marker.label.toLowerCase().includes(queryLower) ||
      marker.city.toLowerCase().includes(queryLower) ||
      marker.category.toLowerCase().includes(queryLower) ||
      marker.notes.toLowerCase().includes(queryLower) ||
      marker.id.toLowerCase().includes(queryLower)
    );
  }

  function annotateMarker(marker, origin) {
    const bearing = computeBearing(
      origin.x,
      origin.y,
      origin.z,
      marker.x,
      marker.y,
      marker.z,
    );
    return deepFreeze({
      ...marker,
      dx: bearing.dx,
      dy: bearing.dy,
      dz: bearing.dz,
      distance: bearing.distance,
      distance3d: bearing.distance3d,
      headingDeg: bearing.headingDeg,
      compass: bearing.compass,
    });
  }

  function validateAndPrepareMarker(raw, fallbackPlanet, { allowAutoId = true } = {}) {
    if (!isPlainObject(raw)) {
      return { ok: false, code: 'invalid_marker' };
    }
    if (hasUnsafeKeyInObject(raw)) {
      return { ok: false, code: 'forbidden_key' };
    }

    const planet = Object.hasOwn(raw, 'planet') && raw.planet !== undefined && raw.planet !== ''
      ? normalizePlanet(raw.planet)
      : fallbackPlanet;
    if (!planet) {
      return { ok: false, code: 'invalid_planet' };
    }

    const category = Object.hasOwn(raw, 'category') && raw.category !== undefined && raw.category !== ''
      ? normalizeCategory(raw.category)
      : 'custom';
    if (!category) {
      return { ok: false, code: 'invalid_category' };
    }

    const label = sanitizeText(raw.label ?? raw.name ?? '', limits.maxLabelLength);
    if (!label) {
      return { ok: false, code: 'invalid_label' };
    }

    const coords = parseCoords(raw, maxCoord);
    if (!coords) {
      return { ok: false, code: 'invalid_coordinates' };
    }

    let id = null;
    if (Object.hasOwn(raw, 'id') && raw.id !== undefined && raw.id !== '') {
      id = normalizeMarkerId(raw.id);
      if (!id) {
        return { ok: false, code: 'invalid_id' };
      }
    } else if (allowAutoId) {
      id = `custom_${nextSeq}`;
    } else {
      return { ok: false, code: 'invalid_id' };
    }

    const city = sanitizeText(raw.city ?? '', limits.maxCityLength);
    const notes = sanitizeText(raw.notes ?? '', limits.maxNotesLength);

    return {
      ok: true,
      autoId: !(Object.hasOwn(raw, 'id') && raw.id !== undefined && raw.id !== ''),
      data: {
        id,
        planet,
        label,
        category,
        x: coords.x,
        y: coords.y,
        z: coords.z,
        city,
        notes,
      },
    };
  }

  function insertPreparedMarker(prepared, planetMap, seenBatchIds, seenBatchKeys) {
    if (planetMap.size >= maxMarkersPerPlanet) {
      return { ok: false, code: 'planet_cap_reached' };
    }
    if (countCustomMarkers(planetMap) >= maxCustomMarkersPerPlanet) {
      return { ok: false, code: 'custom_cap_reached' };
    }

    let candidateId = prepared.data.id;
    if (prepared.autoId) {
      while (planetMap.has(candidateId) || (seenBatchIds && seenBatchIds.has(candidateId))) {
        nextSeq += 1;
        candidateId = `custom_${nextSeq}`;
      }
    }

    const candidate = { ...prepared.data, id: candidateId };
    if (seenBatchIds && seenBatchIds.has(candidate.id)) {
      return { ok: false, code: 'duplicate_id', existingId: candidate.id };
    }

    const dup = findDuplicate(planetMap, candidate);
    if (dup) {
      return { ok: false, code: dup.reason, existingId: dup.existingId };
    }

    if (seenBatchKeys) {
      const lbl = normalizeLabelKey(candidate.label);
      for (let i = 0; i < seenBatchKeys.length; i += 1) {
        const entry = seenBatchKeys[i];
        if (
          entry.planet === candidate.planet &&
          entry.category === candidate.category &&
          entry.label === lbl &&
          Math.hypot(entry.x - candidate.x, entry.z - candidate.z) <= dedupEpsilon
        ) {
          return { ok: false, code: 'duplicate_marker', existingId: entry.id };
        }
      }
    }

    if (prepared.autoId) {
      nextSeq += 1;
    }

    const marker = buildMarkerRecord({
      ...candidate,
      seeded: false,
      createdAtMs: nowMs,
    });
    planetMap.set(marker.id, marker);
    if (seenBatchIds) seenBatchIds.add(marker.id);
    if (seenBatchKeys) {
      seenBatchKeys.push({
        id: marker.id,
        planet: marker.planet,
        category: marker.category,
        label: normalizeLabelKey(marker.label),
        x: marker.x,
        z: marker.z,
      });
    }
    return { ok: true, marker };
  }

  function findNearestInternal(categoryOrOpts, maybeOpts) {
    let queryOpts = {};
    if (typeof categoryOrOpts === 'string') {
      queryOpts = isPlainObject(maybeOpts) ? { ...maybeOpts, category: categoryOrOpts } : { category: categoryOrOpts };
    } else if (isPlainObject(categoryOrOpts)) {
      queryOpts = categoryOrOpts;
    } else if (categoryOrOpts !== undefined && categoryOrOpts !== null) {
      return deepFreeze([]);
    }

    if (hasUnsafeKeyInObject(queryOpts)) return deepFreeze([]);

    const planet = Object.hasOwn(queryOpts, 'planet') && queryOpts.planet !== undefined && queryOpts.planet !== ''
      ? normalizePlanet(queryOpts.planet)
      : activePlanet;
    if (!planet) return deepFreeze([]);

    const planetMap = markersByPlanet.get(planet);
    if (!planetMap) return deepFreeze([]);

    let origin = playerPos;
    if (Object.hasOwn(queryOpts, 'from') && queryOpts.from !== undefined) {
      const parsed = parseCoords(queryOpts.from, maxCoord);
      if (!parsed) return deepFreeze([]);
      origin = parsed;
    }

    let allowedCategories = null;
    if (Object.hasOwn(queryOpts, 'category') && queryOpts.category !== undefined && queryOpts.category !== null && queryOpts.category !== '') {
      const cat = normalizeCategory(queryOpts.category);
      if (!cat) return deepFreeze([]);
      allowedCategories = new Set([cat]);
    } else if (Object.hasOwn(queryOpts, 'categories') && queryOpts.categories !== undefined && queryOpts.categories !== null) {
      if (!isDenseArray(queryOpts.categories)) return deepFreeze([]);
      allowedCategories = new Set();
      for (let i = 0; i < queryOpts.categories.length; i += 1) {
        const cat = normalizeCategory(queryOpts.categories[i]);
        if (cat) allowedCategories.add(cat);
      }
      if (allowedCategories.size === 0) return deepFreeze([]);
    } else if (queryOpts.respectFilters === true) {
      allowedCategories = new Set(enabledCategories);
    }

    const limit = clampInt(queryOpts.limit, 1, limits.maxNearestLimit, limits.defaultNearestLimit);
    let maxDistance = Infinity;
    if (Object.hasOwn(queryOpts, 'maxDistance') && queryOpts.maxDistance !== undefined) {
      if (!isFiniteNum(queryOpts.maxDistance) || queryOpts.maxDistance < 0) return deepFreeze([]);
      maxDistance = queryOpts.maxDistance;
    }

    const results = [];
    for (const marker of planetMap.values()) {
      if (allowedCategories && !allowedCategories.has(marker.category)) continue;
      const bearing = computeBearing(origin.x, origin.y, origin.z, marker.x, marker.y, marker.z);
      if (bearing.distance > maxDistance) continue;
      results.push(
        deepFreeze({
          ...marker,
          dx: bearing.dx,
          dy: bearing.dy,
          dz: bearing.dz,
          distance: bearing.distance,
          distance3d: bearing.distance3d,
          headingDeg: bearing.headingDeg,
          compass: bearing.compass,
        }),
      );
    }

    results.sort(
      (a, b) =>
        a.distance - b.distance ||
        compareText(a.label.toLowerCase(), b.label.toLowerCase()) ||
        compareText(a.id, b.id),
    );

    return deepFreeze(results.slice(0, limit));
  }

  function buildSnapshot() {
    const planetMap = ensurePlanetMap(activePlanet);
    const queryLower = searchQuery.toLowerCase();
    const categoryCounts = {};
    for (const cat of PLANET_MAP_CATEGORIES) {
      categoryCounts[cat] = 0;
    }

    const allMarkers = [];
    const filteredMarkers = [];
    let customMarkerCount = 0;

    for (const marker of planetMap.values()) {
      categoryCounts[marker.category] = (categoryCounts[marker.category] ?? 0) + 1;
      if (!marker.seeded) customMarkerCount += 1;
      allMarkers.push(marker);
      if (enabledCategories.has(marker.category) && matchesSearch(marker, queryLower)) {
        filteredMarkers.push(annotateMarker(marker, playerPos));
      }
    }

    const sortByLabel = (a, b) =>
      compareText(a.category, b.category) ||
      compareText(a.label.toLowerCase(), b.label.toLowerCase()) ||
      compareText(a.id, b.id);

    allMarkers.sort(sortByLabel);
    filteredMarkers.sort((a, b) => a.distance - b.distance || sortByLabel(a, b));

    let totalMarkerCount = 0;
    for (const map of markersByPlanet.values()) {
      totalMarkerCount += map.size;
    }

    const playerUv = worldToMapUv(playerPos.x, playerPos.z, mapWidth);
    const enabledList = PLANET_MAP_CATEGORIES.filter((cat) => enabledCategories.has(cat));
    const nearest = findNearestInternal({ respectFilters: true, limit: limits.defaultNearestLimit });

    return deepFreeze({
      planet: activePlanet,
      planetDisplayName: PLANET_DISPLAY_NAMES[activePlanet] ?? activePlanet,
      planets: [...CLASSIC_SWG_PLANETS],
      playerPosition: {
        x: playerPos.x,
        y: playerPos.y,
        z: playerPos.z,
        u: playerUv.u,
        v: playerUv.v,
      },
      categories: [...PLANET_MAP_CATEGORIES],
      enabledCategories: enabledList,
      categoryCounts,
      searchQuery,
      markers: allMarkers,
      filteredMarkers,
      nearest,
      totalMarkerCount,
      planetMarkerCount: planetMap.size,
      filteredCount: filteredMarkers.length,
      customMarkerCount,
      nowMs,
      tickCount,
      limits,
      waypTag: OBJECT_TAGS.WAYP,
      wiring: PARITY_WIRING_INFO,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    const list = [...subscribers];
    for (let i = 0; i < list.length; i += 1) {
      try {
        list[i](snap);
      } catch {
        // Isolate subscriber failures so healthy listeners still receive updates.
      }
    }
  }

  // Initialize state cleanly.
  resetCategories();
  seedPlanetData(includeSeeded);

  function setPlanet(planet) {
    const normalized = normalizePlanet(planet);
    if (!normalized) {
      return deepFreeze({ ok: false, code: 'invalid_planet', planet: activePlanet });
    }
    const changed = normalized !== activePlanet;
    activePlanet = normalized;
    const count = ensurePlanetMap(activePlanet).size;
    if (changed) notify();
    return deepFreeze({
      ok: true,
      planet: activePlanet,
      displayName: PLANET_DISPLAY_NAMES[activePlanet],
      markerCount: count,
      changed,
    });
  }

  function setPlayerPosition(pos) {
    const coords = parseCoords(pos, maxCoord);
    if (!coords) {
      return deepFreeze({ ok: false, code: 'invalid_position', playerPosition: { ...playerPos } });
    }
    playerPos = coords;
    const uv = worldToMapUv(coords.x, coords.z, mapWidth);
    notify();
    return deepFreeze({
      ok: true,
      playerPosition: {
        x: coords.x,
        y: coords.y,
        z: coords.z,
        u: uv.u,
        v: uv.v,
      },
    });
  }

  function addMarker(raw) {
    const prepared = validateAndPrepareMarker(raw, activePlanet, { allowAutoId: true });
    if (!prepared.ok) {
      return deepFreeze({ ok: false, code: prepared.code });
    }
    const planetMap = ensurePlanetMap(prepared.data.planet);
    const inserted = insertPreparedMarker(prepared, planetMap, null, null);
    if (!inserted.ok) {
      return deepFreeze(inserted);
    }
    notify();
    return deepFreeze({
      ok: true,
      marker: inserted.marker,
      markerCount: planetMap.size,
    });
  }

  function removeMarker(id, removeOpts = {}) {
    const markerId = normalizeMarkerId(id);
    if (!markerId) {
      return deepFreeze({ ok: false, code: 'invalid_id' });
    }
    const ro = isPlainObject(removeOpts) ? removeOpts : {};
    if (hasUnsafeKeyInObject(ro)) {
      return deepFreeze({ ok: false, code: 'forbidden_key' });
    }
    const planet = Object.hasOwn(ro, 'planet') && ro.planet !== undefined && ro.planet !== ''
      ? normalizePlanet(ro.planet)
      : activePlanet;
    if (!planet) {
      return deepFreeze({ ok: false, code: 'invalid_planet' });
    }
    const planetMap = ensurePlanetMap(planet);
    const existing = planetMap.get(markerId);
    if (!existing) {
      return deepFreeze({ ok: false, code: 'not_found', id: markerId });
    }
    planetMap.delete(markerId);
    notify();
    return deepFreeze({
      ok: true,
      removed: existing,
      wasSeeded: existing.seeded,
      markerCount: planetMap.size,
    });
  }

  function toggleCategory(category, enabled) {
    const cat = normalizeCategory(category);
    if (!cat) {
      return deepFreeze({ ok: false, code: 'invalid_category' });
    }
    const nextEnabled = typeof enabled === 'boolean' ? enabled : !enabledCategories.has(cat);
    if (nextEnabled) enabledCategories.add(cat);
    else enabledCategories.delete(cat);
    notify();
    return deepFreeze({
      ok: true,
      category: cat,
      enabled: nextEnabled,
      enabledCategories: PLANET_MAP_CATEGORIES.filter((c) => enabledCategories.has(c)),
    });
  }

  function setSearchQuery(query) {
    if (query === null || query === undefined) {
      searchQuery = '';
      notify();
      return deepFreeze({ ok: true, searchQuery });
    }
    if (typeof query !== 'string') {
      return deepFreeze({ ok: false, code: 'invalid_query', searchQuery });
    }
    searchQuery = sanitizeText(query, limits.maxSearchLength);
    notify();
    return deepFreeze({ ok: true, searchQuery });
  }

  function findNearest(categoryOrOpts, maybeOpts) {
    return findNearestInternal(categoryOrOpts, maybeOpts);
  }

  function importBatch(entries, batchOpts = {}) {
    if (!isDenseArray(entries)) {
      return deepFreeze({
        ok: false,
        code: 'invalid_batch',
        imported: 0,
        skippedDuplicate: 0,
        skippedInvalid: 0,
        skippedCap: 0,
        totalAttempted: 0,
        errors: [],
      });
    }
    const bo = isPlainObject(batchOpts) ? batchOpts : {};
    if (hasUnsafeKeyInObject(bo)) {
      return deepFreeze({
        ok: false,
        code: 'forbidden_key',
        imported: 0,
        skippedDuplicate: 0,
        skippedInvalid: 0,
        skippedCap: 0,
        totalAttempted: entries.length,
        errors: [],
      });
    }
    const defaultPlanet = Object.hasOwn(bo, 'planet') && bo.planet !== undefined && bo.planet !== ''
      ? normalizePlanet(bo.planet)
      : activePlanet;
    if (!defaultPlanet) {
      return deepFreeze({
        ok: false,
        code: 'invalid_planet',
        imported: 0,
        skippedDuplicate: 0,
        skippedInvalid: 0,
        skippedCap: 0,
        totalAttempted: entries.length,
        errors: [],
      });
    }

    let imported = 0;
    let skippedDuplicate = 0;
    let skippedInvalid = 0;
    let skippedCap = 0;
    const errors = [];
    const seenIdsByPlanet = new Map();
    const seenKeysByPlanet = new Map();

    const processCount = Math.min(entries.length, maxBatchImport);
    if (entries.length > maxBatchImport) {
      skippedCap += entries.length - maxBatchImport;
    }

    for (let i = 0; i < processCount; i += 1) {
      const prepared = validateAndPrepareMarker(entries[i], defaultPlanet, { allowAutoId: true });
      if (!prepared.ok) {
        skippedInvalid += 1;
        if (errors.length < 32) {
          errors.push({ index: i, code: prepared.code });
        }
        continue;
      }
      const p = prepared.data.planet;
      const planetMap = ensurePlanetMap(p);
      let seenIds = seenIdsByPlanet.get(p);
      if (!seenIds) {
        seenIds = new Set();
        seenIdsByPlanet.set(p, seenIds);
      }
      let seenKeys = seenKeysByPlanet.get(p);
      if (!seenKeys) {
        seenKeys = [];
        seenKeysByPlanet.set(p, seenKeys);
      }
      const inserted = insertPreparedMarker(prepared, planetMap, seenIds, seenKeys);
      if (inserted.ok) {
        imported += 1;
      } else if (inserted.code === 'duplicate_id' || inserted.code === 'duplicate_marker') {
        skippedDuplicate += 1;
      } else if (inserted.code === 'planet_cap_reached' || inserted.code === 'custom_cap_reached') {
        skippedCap += 1;
        if (errors.length < 32) {
          errors.push({ index: i, code: inserted.code });
        }
      } else {
        skippedInvalid += 1;
        if (errors.length < 32) {
          errors.push({ index: i, code: inserted.code });
        }
      }
    }

    if (imported > 0) notify();

    return deepFreeze({
      ok: true,
      imported,
      skippedDuplicate,
      skippedInvalid,
      skippedCap,
      totalAttempted: entries.length,
      errors,
    });
  }

  function exportWaypoints(exportOpts = {}) {
    const eo = isPlainObject(exportOpts) ? exportOpts : {};
    if (hasUnsafeKeyInObject(eo)) {
      return deepFreeze({
        ok: false,
        code: 'forbidden_key',
        tag: OBJECT_TAGS.WAYP,
        format: 'swg-source-wayp-v1',
        planet: activePlanet,
        count: 0,
        waypoints: [],
        text: '',
      });
    }
    const planet = Object.hasOwn(eo, 'planet') && eo.planet !== undefined && eo.planet !== ''
      ? normalizePlanet(eo.planet)
      : activePlanet;
    if (!planet) {
      return deepFreeze({
        ok: false,
        code: 'invalid_planet',
        tag: OBJECT_TAGS.WAYP,
        format: 'swg-source-wayp-v1',
        planet: activePlanet,
        count: 0,
        waypoints: [],
        text: '',
      });
    }

    const planetMap = ensurePlanetMap(planet);
    const includeAll = eo.all === true;
    const idFilter = isDenseArray(eo.ids)
      ? new Set(eo.ids.map((id) => normalizeMarkerId(id)).filter(Boolean))
      : null;
    const queryLower = searchQuery.toLowerCase();

    const list = [];
    for (const marker of planetMap.values()) {
      if (idFilter && !idFilter.has(marker.id)) continue;
      if (!includeAll && !idFilter) {
        if (!enabledCategories.has(marker.category)) continue;
        if (!matchesSearch(marker, queryLower)) continue;
      }
      list.push(marker);
    }

    list.sort(
      (a, b) =>
        compareText(a.category, b.category) ||
        compareText(a.label.toLowerCase(), b.label.toLowerCase()) ||
        compareText(a.id, b.id),
    );

    const lines = [];
    const waypoints = list.map((marker) => {
      const bearing = computeBearing(
        playerPos.x,
        playerPos.y,
        playerPos.z,
        marker.x,
        marker.y,
        marker.z,
      );
      const safeLabel = sanitizeMacroText(marker.label, limits.maxLabelLength) || marker.id;
      const slashCommand = `/way ${marker.planet} ${Math.round(marker.x)} ${Math.round(marker.y)} ${Math.round(marker.z)} ${safeLabel}`;
      lines.push(slashCommand);
      return {
        tag: OBJECT_TAGS.WAYP,
        id: marker.id,
        planet: marker.planet,
        name: marker.label,
        category: marker.category,
        color: marker.color,
        active: true,
        location: { x: marker.x, y: marker.y, z: marker.z },
        distance: bearing.distance,
        headingDeg: bearing.headingDeg,
        compass: bearing.compass,
        slashCommand,
      };
    });

    return deepFreeze({
      ok: true,
      tag: OBJECT_TAGS.WAYP,
      format: 'swg-source-wayp-v1',
      planet,
      count: waypoints.length,
      waypoints,
      text: lines.join('\n'),
    });
  }

  function tick(explicitNowMs) {
    let candidate;
    if (explicitNowMs !== undefined) {
      if (!isFiniteNum(explicitNowMs)) {
        return deepFreeze({
          ok: false,
          code: 'invalid_time',
          nowMs,
          advanced: false,
          deltaMs: 0,
          clamped: false,
        });
      }
      candidate = normalizeZero(explicitNowMs);
    } else {
      candidate = readClock();
      if (!isFiniteNum(candidate)) {
        return deepFreeze({
          ok: false,
          code: 'invalid_time',
          nowMs,
          advanced: false,
          deltaMs: 0,
          clamped: false,
        });
      }
    }

    if (candidate < nowMs) {
      return deepFreeze({
        ok: true,
        nowMs,
        advanced: false,
        deltaMs: 0,
        clamped: true,
      });
    }

    const deltaMs = normalizeZero(candidate - nowMs);
    nowMs = candidate;
    tickCount += 1;
    if (deltaMs > 0) notify();

    return deepFreeze({
      ok: true,
      nowMs,
      advanced: deltaMs > 0,
      deltaMs,
      clamped: false,
    });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= limits.maxSubscribers && !subscribers.has(listener)) {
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

  function reset(resetOpts = {}) {
    const ro = isPlainObject(resetOpts) ? resetOpts : {};
    const withSeeded = Object.hasOwn(ro, 'includeSeeded')
      ? ro.includeSeeded !== false
      : includeSeeded;
    activePlanet = initialPlanet;
    playerPos = { ...initialPlayerPos };
    searchQuery = '';
    nextSeq = 1;
    tickCount = 0;
    if (!externalClock) {
      nowMs = initialNowMs;
    } else {
      const sample = readClock();
      if (isFiniteNum(sample) && sample > nowMs) {
        nowMs = normalizeZero(sample);
      }
    }
    resetCategories();
    seedPlanetData(withSeeded);
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    setPlanet,
    setPlayerPosition,
    addMarker,
    removeMarker,
    toggleCategory,
    setSearchQuery,
    findNearest,
    importBatch,
    exportWaypoints,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

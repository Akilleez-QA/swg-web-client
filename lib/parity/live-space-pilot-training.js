// Live Classic SWG Source JTL Pilot Certification XP Tree & Squadron Planner runtime.
// Wires directly to:
//   - object-baselines-ship.js (SHIP_OBJECT_TAGS, SHIP_OBJECT_SCHEMAS, WIRE_TAG_TO_SHIP_OBJECT)
//   - ui-mediators.js          (SAFE_KEY_RE, SAFE_ACTION_ID_RE)
//   - index.js                 (PARITY_OBJECT_TAGS, getParityCoverageSummary)
//
// Pure, zero-host-path, browser/Node-safe ESM module.
// Zero Node-only imports, zero PRNG calls, zero wall-clock fallbacks.

import {
  PARITY_OBJECT_TAGS,
  getParityCoverageSummary,
} from './index.js';
import {
  SHIP_OBJECT_SCHEMAS,
  SHIP_OBJECT_TAGS,
  WIRE_TAG_TO_SHIP_OBJECT,
} from './object-baselines-ship.js';
import {
  SAFE_ACTION_ID_RE,
  SAFE_KEY_RE,
} from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'hasOwnProperty',
  'toString',
  'valueOf',
  'toLocaleString',
]);

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isSafeCertId(value) {
  return typeof value === 'string' && SAFE_ACTION_ID_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isNonNegFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function sanitizeText(input, maxLength = 64) {
  if (typeof input !== 'string') return '';
  const cleaned = input
    .toWellFormed()
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/[\t\r\n]+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function ok(payload) {
  return deepFreeze({ ok: true, ...payload });
}

function fail(error, message, extra = {}) {
  return deepFreeze({ ok: false, error, message, ...extra });
}

export const PILOT_TRAINING_LIMITS = deepFreeze({
  maxXpPool: 10_000_000,
  maxXpGrant: 2_000_000,
  maxLedgerEntries: 64,
  maxSubscribers: 32,
  maxSourceLength: 80,
  maxLabelLength: 64,
  minTier: 1,
  maxTier: 5,
  defaultFaction: 'rebel',
  defaultSquadron: 'red',
  defaultRefundRate: 1,
});

export const PILOT_FACTIONS = deepFreeze([
  'rebel',
  'imperial',
  'neutral',
]);

export const PILOT_FACTION_TRACKS = deepFreeze({
  rebel: {
    id: 'rebel',
    label: 'Rebel Alliance',
    description: 'Alliance Starfighter Command pilot certification track.',
    hqZone: 'space_yavin4',
    emblem: 'Alliance Starbird',
    defaultSquadronId: 'red',
    squadrons: [
      {
        id: 'red',
        factionId: 'rebel',
        name: 'Red Squadron',
        callsignPrefix: 'RED',
        hqZone: 'space_yavin4',
        specialty: 'Space Superiority',
      },
      {
        id: 'green',
        factionId: 'rebel',
        name: 'Green Squadron',
        callsignPrefix: 'GREEN',
        hqZone: 'space_naboo',
        specialty: 'Strike Interceptor',
      },
      {
        id: 'blue',
        factionId: 'rebel',
        name: 'Blue Squadron',
        callsignPrefix: 'BLUE',
        hqZone: 'space_corellia',
        specialty: 'Heavy Escort',
      },
    ],
  },
  imperial: {
    id: 'imperial',
    label: 'Imperial Navy',
    description: 'Imperial Starfighter Corps pilot certification track.',
    hqZone: 'space_endor',
    emblem: 'Imperial Crest',
    defaultSquadronId: 'black_epsilon',
    squadrons: [
      {
        id: 'black_epsilon',
        factionId: 'imperial',
        name: 'Black Epsilon Squadron',
        callsignPrefix: 'EPSILON',
        hqZone: 'space_endor',
        specialty: 'Interceptor Wing',
      },
      {
        id: 'storm',
        factionId: 'imperial',
        name: 'Storm Squadron',
        callsignPrefix: 'STORM',
        hqZone: 'space_tatooine',
        specialty: 'Assault & Patrol',
      },
      {
        id: 'inquisitor',
        factionId: 'imperial',
        name: 'Inquisitor Squadron',
        callsignPrefix: 'INQ',
        hqZone: 'space_dathomir',
        specialty: 'Recon & Strike',
      },
    ],
  },
  neutral: {
    id: 'neutral',
    label: 'Neutral Freelancer',
    description: 'Independent spacer, CorSec, and privateer pilot track.',
    hqZone: 'space_tatooine',
    emblem: 'Spacer Compass',
    defaultSquadronId: 'corsec',
    squadrons: [
      {
        id: 'corsec',
        factionId: 'neutral',
        name: 'CorSec Flight',
        callsignPrefix: 'CORSEC',
        hqZone: 'space_corellia',
        specialty: 'Sector Security',
      },
      {
        id: 'smuggler',
        factionId: 'neutral',
        name: 'Smuggler Wing',
        callsignPrefix: 'SMUG',
        hqZone: 'space_lok',
        specialty: 'Blockade Runner',
      },
      {
        id: 'privateer',
        factionId: 'neutral',
        name: 'Privateer Guild',
        callsignPrefix: 'PRIV',
        hqZone: 'space_tatooine',
        specialty: 'Bounty Escort',
      },
    ],
  },
});

export const PILOT_BRANCHES = deepFreeze([
  'starships',
  'weapons',
  'procedures',
  'droid_ops',
]);

export const PILOT_BRANCH_LABELS = deepFreeze({
  starships: 'Starships',
  weapons: 'Weapons',
  procedures: 'Procedures',
  droid_ops: 'Droid Ops',
});

export const PILOT_MASTER_NODE_ID = 'master';

const TIER_XP_COSTS = Object.freeze({
  1: 1_000,
  2: 4_000,
  3: 10_000,
  4: 25_000,
  5: 50_000,
});

function buildBranchNodes(branchId, entries) {
  return entries.map((entry, idx) => {
    const tier = idx + 1;
    const id = `${branchId}_${tier}`;
    const prereqs = tier === 1 ? [] : [`${branchId}_${tier - 1}`];
    return {
      id,
      branch: branchId,
      tier,
      label: entry.label,
      description: entry.description,
      xpCost: TIER_XP_COSTS[tier],
      prereqs,
      grantsCerts: entry.certs,
    };
  });
}

const RAW_NODE_DEFS = [
  ...buildBranchNodes('starships', [
    {
      label: 'Starships I',
      description: 'Light fighter licensing and basic hull mass certification.',
      certs: ['cert_pilot_starships_1', 'cert_chassis_tier_1'],
    },
    {
      label: 'Starships II',
      description: 'Medium fighter maneuvers, evasion profiles, and luxury POB clearance.',
      certs: ['cert_pilot_starships_2', 'cert_chassis_tier_2'],
    },
    {
      label: 'Starships III',
      description: 'Heavy fighter certification and mid-class multi-crew freighter clearance.',
      certs: ['cert_pilot_starships_3', 'cert_chassis_tier_3', 'cert_pob_tier_3'],
    },
    {
      label: 'Starships IV',
      description: 'Advanced interceptor and gunship airframes with heavy POB helm rights.',
      certs: ['cert_pilot_starships_4', 'cert_chassis_tier_4', 'cert_pob_tier_4'],
    },
  ]),
  ...buildBranchNodes('weapons', [
    {
      label: 'Weapons I',
      description: 'Light blaster mounts and basic gunnery targeting locks.',
      certs: ['cert_pilot_weapons_1', 'cert_weapon_tier_1'],
    },
    {
      label: 'Weapons II',
      description: 'Intermediate cannons, ion emitters, and missile racks.',
      certs: ['cert_pilot_weapons_2', 'cert_weapon_tier_2'],
    },
    {
      label: 'Weapons III',
      description: 'Heavy disruptor batteries and dual-linked turret control.',
      certs: ['cert_pilot_weapons_3', 'cert_weapon_tier_3'],
    },
    {
      label: 'Weapons IV',
      description: 'Ordnance arrays, heavy beam rigs, and capital escort munitions.',
      certs: ['cert_pilot_weapons_4', 'cert_weapon_tier_4'],
    },
  ]),
  ...buildBranchNodes('procedures', [
    {
      label: 'Procedures I',
      description: 'Pre-flight diagnostics, boost pacing, and emergency shutoff.',
      certs: ['cert_pilot_procedures_1', 'cert_cmd_booster_1'],
    },
    {
      label: 'Procedures II',
      description: 'Reactor shunt routines, shield rebalance, and formation holds.',
      certs: ['cert_pilot_procedures_2', 'cert_cmd_shield_2'],
    },
    {
      label: 'Procedures III',
      description: 'Capacitor overcharge cycles and combat evasive maneuvers.',
      certs: ['cert_pilot_procedures_3', 'cert_cmd_overcharge_3'],
    },
    {
      label: 'Procedures IV',
      description: 'Full combat energy redistribution and veteran wing leadership.',
      certs: ['cert_pilot_procedures_4', 'cert_cmd_wing_lead_4'],
    },
  ]),
  ...buildBranchNodes('droid_ops', [
    {
      label: 'Droid Ops I',
      description: 'Basic astromech socket interface and power-level presets.',
      certs: ['cert_pilot_droid_1', 'cert_droid_slot_1'],
    },
    {
      label: 'Droid Ops II',
      description: 'Mid-tier droid command macros and shield maintenance scripts.',
      certs: ['cert_pilot_droid_2', 'cert_droid_slot_2'],
    },
    {
      label: 'Droid Ops III',
      description: 'Advanced flight computer sync and rapid capacitor recovery.',
      certs: ['cert_pilot_droid_3', 'cert_droid_slot_3'],
    },
    {
      label: 'Droid Ops IV',
      description: 'Elite astromech & flight computer telemetry suites.',
      certs: ['cert_pilot_droid_4', 'cert_droid_slot_4'],
    },
  ]),
  {
    id: PILOT_MASTER_NODE_ID,
    branch: PILOT_MASTER_NODE_ID,
    tier: 5,
    label: 'Master Pilot',
    description: 'Apex JTL certification unlocking Tier 5 starfighters and elite multi-crew POB ships.',
    xpCost: TIER_XP_COSTS[5],
    prereqs: ['starships_4', 'weapons_4', 'procedures_4', 'droid_ops_4'],
    grantsCerts: ['cert_pilot_master', 'cert_chassis_tier_5', 'cert_pob_tier_5'],
  },
];

export const PILOT_NODE_DEFS = deepFreeze(RAW_NODE_DEFS);

export const PILOT_TOTAL_TREE_XP = PILOT_NODE_DEFS.reduce((sum, node) => sum + node.xpCost, 0);

const NODE_BY_ID = new Map(PILOT_NODE_DEFS.map((node) => [node.id, node]));
const BRANCH_NODE_IDS = new Map(
  PILOT_BRANCHES.map((branch) => [
    branch,
    Object.freeze(PILOT_NODE_DEFS.filter((n) => n.branch === branch).sort((a, b) => a.tier - b.tier).map((n) => n.id)),
  ]),
);

const DEPENDENTS_BY_ID = new Map();
for (const node of PILOT_NODE_DEFS) {
  DEPENDENTS_BY_ID.set(node.id, []);
}
for (const node of PILOT_NODE_DEFS) {
  for (const prereqId of node.prereqs) {
    DEPENDENTS_BY_ID.get(prereqId).push(node.id);
  }
}

const FACTION_TRACK_MAP = new Map(Object.entries(PILOT_FACTION_TRACKS));
const SQUADRON_MAP = new Map();
for (const track of FACTION_TRACK_MAP.values()) {
  for (const sq of track.squadrons) {
    SQUADRON_MAP.set(sq.id, sq);
  }
}

const SHIP_WIRE_TAG = SHIP_OBJECT_TAGS.SHIP;
const SHIP_OBJECT_TYPE = WIRE_TAG_TO_SHIP_OBJECT[SHIP_WIRE_TAG] ?? 'SHIP';
const SHIP_SCHEMA_PACKAGES = Object.freeze(
  Object.keys(SHIP_OBJECT_SCHEMAS[SHIP_OBJECT_TYPE] ?? {}).map((k) => Number(k)).sort((a, b) => a - b),
);

export const PILOT_SHIP_WIRE_META = deepFreeze({
  objectType: SHIP_OBJECT_TYPE,
  wireTag: SHIP_WIRE_TAG,
  shipTagRegistered: PARITY_OBJECT_TAGS.includes(SHIP_WIRE_TAG),
  schemaPackages: SHIP_SCHEMA_PACKAGES,
  parityObjectTagsCount: PARITY_OBJECT_TAGS.length,
  coverageSummary: getParityCoverageSummary(),
});

function makeChassis(spec) {
  return {
    id: spec.id,
    name: spec.name,
    chassisKey: spec.chassisKey,
    tier: spec.tier,
    isPob: Boolean(spec.isPob),
    role: spec.role,
    crewCapacity: spec.crewCapacity,
    maxMass: spec.maxMass,
    allowedFactions: spec.allowedFactions,
    minStarshipsTier: spec.minStarshipsTier,
    minWeaponsTier: spec.minWeaponsTier ?? 0,
    minProceduresTier: spec.minProceduresTier ?? 0,
    minDroidOpsTier: spec.minDroidOpsTier ?? 0,
    requiresMaster: Boolean(spec.requiresMaster),
    objectType: SHIP_OBJECT_TYPE,
    wireTag: SHIP_WIRE_TAG,
  };
}

export const PILOT_CHASSIS_CATALOG = deepFreeze([
  // Tier 1 starters
  makeChassis({
    id: 'z95_headhunter',
    name: 'Z-95 Headhunter',
    chassisKey: 'z95',
    tier: 1,
    isPob: false,
    role: 'Light Fighter',
    crewCapacity: 1,
    maxMass: 40_000,
    allowedFactions: ['rebel', 'neutral'],
    minStarshipsTier: 1,
  }),
  makeChassis({
    id: 'tie_ln_fighter',
    name: 'TIE/ln Fighter',
    chassisKey: 'tiefighter',
    tier: 1,
    isPob: false,
    role: 'Light Fighter',
    crewCapacity: 1,
    maxMass: 36_000,
    allowedFactions: ['imperial'],
    minStarshipsTier: 1,
  }),
  makeChassis({
    id: 'scyk_light',
    name: 'M3-A Scyk Fighter',
    chassisKey: 'scyk',
    tier: 1,
    isPob: false,
    role: 'Light Interceptor',
    crewCapacity: 1,
    maxMass: 38_000,
    allowedFactions: ['neutral'],
    minStarshipsTier: 1,
  }),

  // Tier 2 fighters & yacht POB
  makeChassis({
    id: 'ywing_longprobe',
    name: 'Y-Wing Longprobe',
    chassisKey: 'ywing_longprobe',
    tier: 2,
    isPob: false,
    role: 'Strike Bomber',
    crewCapacity: 1,
    maxMass: 72_000,
    allowedFactions: ['rebel'],
    minStarshipsTier: 2,
    minWeaponsTier: 1,
  }),
  makeChassis({
    id: 'tie_interceptor',
    name: 'TIE/in Interceptor',
    chassisKey: 'tieinterceptor',
    tier: 2,
    isPob: false,
    role: 'Interceptor',
    crewCapacity: 1,
    maxMass: 54_000,
    allowedFactions: ['imperial'],
    minStarshipsTier: 2,
    minWeaponsTier: 1,
  }),
  makeChassis({
    id: 'dunelizard_fighter',
    name: 'G1-M4-C Dunelizard',
    chassisKey: 'dunelizard',
    tier: 2,
    isPob: false,
    role: 'Medium Fighter',
    crewCapacity: 1,
    maxMass: 65_000,
    allowedFactions: ['neutral'],
    minStarshipsTier: 2,
    minWeaponsTier: 1,
  }),
  makeChassis({
    id: 'sorosuub_yacht',
    name: 'Sorosuub Luxury Yacht',
    chassisKey: 'sorosuub_space_yacht',
    tier: 2,
    isPob: true,
    role: 'Multi-Crew Yacht (POB)',
    crewCapacity: 6,
    maxMass: 120_000,
    allowedFactions: ['rebel', 'imperial', 'neutral'],
    minStarshipsTier: 2,
    minProceduresTier: 1,
  }),

  // Tier 3 fighters & freighter POB
  makeChassis({
    id: 'awing_interceptor',
    name: 'RZ-1 A-Wing Interceptor',
    chassisKey: 'awing',
    tier: 3,
    isPob: false,
    role: 'Fast Interceptor',
    crewCapacity: 1,
    maxMass: 64_000,
    allowedFactions: ['rebel'],
    minStarshipsTier: 3,
    minWeaponsTier: 2,
    minProceduresTier: 1,
  }),
  makeChassis({
    id: 'tie_bomber',
    name: 'TIE/sa Bomber',
    chassisKey: 'tiebomber',
    tier: 3,
    isPob: false,
    role: 'Heavy Bomber',
    crewCapacity: 1,
    maxMass: 98_000,
    allowedFactions: ['imperial'],
    minStarshipsTier: 3,
    minWeaponsTier: 2,
    minProceduresTier: 1,
  }),
  makeChassis({
    id: 'kimogila_heavy',
    name: 'M12-L Kimogila Fighter',
    chassisKey: 'kimogila',
    tier: 3,
    isPob: false,
    role: 'Heavy Fighter',
    crewCapacity: 1,
    maxMass: 105_000,
    allowedFactions: ['neutral'],
    minStarshipsTier: 3,
    minWeaponsTier: 2,
    minProceduresTier: 1,
  }),
  makeChassis({
    id: 'yt1300_freighter',
    name: 'YT-1300 Light Freighter',
    chassisKey: 'yt1300',
    tier: 3,
    isPob: true,
    role: 'Multi-Crew Freighter (POB)',
    crewCapacity: 4,
    maxMass: 185_000,
    allowedFactions: ['rebel', 'imperial', 'neutral'],
    minStarshipsTier: 3,
    minProceduresTier: 2,
    minDroidOpsTier: 1,
  }),

  // Tier 4 advanced fighters & POB gunships
  makeChassis({
    id: 'xwing_t65',
    name: 'T-65 X-Wing Fighter',
    chassisKey: 'xwing',
    tier: 4,
    isPob: false,
    role: 'Superiority Fighter',
    crewCapacity: 1,
    maxMass: 110_000,
    allowedFactions: ['rebel'],
    minStarshipsTier: 4,
    minWeaponsTier: 3,
    minProceduresTier: 2,
    minDroidOpsTier: 2,
  }),
  makeChassis({
    id: 'tie_advanced',
    name: 'TIE/ad Advanced',
    chassisKey: 'tieadvanced',
    tier: 4,
    isPob: false,
    role: 'Superiority Fighter',
    crewCapacity: 1,
    maxMass: 108_000,
    allowedFactions: ['imperial'],
    minStarshipsTier: 4,
    minWeaponsTier: 3,
    minProceduresTier: 2,
    minDroidOpsTier: 2,
  }),
  makeChassis({
    id: 'krayt_gunship',
    name: 'M22-T Krayt Gunship',
    chassisKey: 'krayt_gunship',
    tier: 4,
    isPob: false,
    role: 'Heavy Gunship',
    crewCapacity: 1,
    maxMass: 140_000,
    allowedFactions: ['neutral'],
    minStarshipsTier: 4,
    minWeaponsTier: 3,
    minProceduresTier: 2,
    minDroidOpsTier: 2,
  }),
  makeChassis({
    id: 'vt49_decimator',
    name: 'VT-49 Decimator',
    chassisKey: 'decimator',
    tier: 4,
    isPob: true,
    role: 'Multi-Crew Gunship (POB)',
    crewCapacity: 4,
    maxMass: 215_000,
    allowedFactions: ['imperial', 'neutral'],
    minStarshipsTier: 4,
    minWeaponsTier: 2,
    minProceduresTier: 3,
    minDroidOpsTier: 2,
  }),
  makeChassis({
    id: 'ykl37r_courier',
    name: 'YKL-37R Nova Courier',
    chassisKey: 'ykl37r',
    tier: 4,
    isPob: true,
    role: 'Multi-Crew Courier (POB)',
    crewCapacity: 5,
    maxMass: 195_000,
    allowedFactions: ['rebel', 'imperial', 'neutral'],
    minStarshipsTier: 4,
    minProceduresTier: 3,
    minDroidOpsTier: 2,
  }),

  // Tier 5 Master airframes & apex POB
  makeChassis({
    id: 'bwing_assault',
    name: 'B-Wing Heavy Assault',
    chassisKey: 'bwing',
    tier: 5,
    isPob: false,
    role: 'Master Assault Fighter',
    crewCapacity: 1,
    maxMass: 155_000,
    allowedFactions: ['rebel'],
    minStarshipsTier: 4,
    minWeaponsTier: 4,
    minProceduresTier: 4,
    minDroidOpsTier: 4,
    requiresMaster: true,
  }),
  makeChassis({
    id: 'tie_oppressor',
    name: 'TIE/op Oppressor',
    chassisKey: 'tieoppressor',
    tier: 5,
    isPob: false,
    role: 'Master Assault Fighter',
    crewCapacity: 1,
    maxMass: 152_000,
    allowedFactions: ['imperial'],
    minStarshipsTier: 4,
    minWeaponsTier: 4,
    minProceduresTier: 4,
    minDroidOpsTier: 4,
    requiresMaster: true,
  }),
  makeChassis({
    id: 'firespray_interceptor',
    name: 'Firespray-31 Interceptor',
    chassisKey: 'firespray',
    tier: 5,
    isPob: false,
    role: 'Master Patrol Craft',
    crewCapacity: 1,
    maxMass: 162_000,
    allowedFactions: ['neutral'],
    minStarshipsTier: 4,
    minWeaponsTier: 4,
    minProceduresTier: 4,
    minDroidOpsTier: 4,
    requiresMaster: true,
  }),
  makeChassis({
    id: 'yt2400_transport',
    name: 'YT-2400 Heavy Freighter',
    chassisKey: 'yt2400',
    tier: 5,
    isPob: true,
    role: 'Master Multi-Crew Freighter (POB)',
    crewCapacity: 5,
    maxMass: 245_000,
    allowedFactions: ['rebel', 'imperial', 'neutral'],
    minStarshipsTier: 4,
    minWeaponsTier: 4,
    minProceduresTier: 4,
    minDroidOpsTier: 4,
    requiresMaster: true,
  }),
]);

const CHASSIS_BY_ID = new Map(PILOT_CHASSIS_CATALOG.map((c) => [c.id, c]));

/**
 * Creates a deterministic, browser-safe JTL Pilot Certification XP Tree & Squadron Planner runtime.
 *
 * Returns frozen:
 * { selectFaction, selectSquadron, addSpaceXp, trainNode, untrainNode,
 *   resetBranch, estimateChassisAccess, tick, getSnapshot, subscribe, reset }
 */
export function createSpacePilotTrainingRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const refundRateRaw = options.refundRate;
  const refundRate = typeof refundRateRaw === 'number' && Number.isFinite(refundRateRaw)
    ? Math.max(0, Math.min(1, refundRateRaw))
    : PILOT_TRAINING_LIMITS.defaultRefundRate;

  const initialFaction = isSafeKey(options.initialFaction) && FACTION_TRACK_MAP.has(options.initialFaction)
    ? options.initialFaction
    : PILOT_TRAINING_LIMITS.defaultFaction;
  const defaultTrack = FACTION_TRACK_MAP.get(initialFaction);
  const initialSquadronCandidate = isSafeKey(options.initialSquadron) ? SQUADRON_MAP.get(options.initialSquadron) : null;
  const initialSquadron = initialSquadronCandidate && initialSquadronCandidate.factionId === initialFaction
    ? initialSquadronCandidate.id
    : defaultTrack.defaultSquadronId;

  const initialXpRaw = typeof options.initialXp === 'number' && Number.isFinite(options.initialXp)
    ? Math.max(0, Math.min(PILOT_TRAINING_LIMITS.maxXpPool, Math.floor(options.initialXp)))
    : 0;

  let currentNowMs = isNonNegFinite(options.initialNowMs)
    ? options.initialNowMs
    : clockFn
      ? (() => {
          const sampled = clockFn();
          return isNonNegFinite(sampled) ? sampled : 0;
        })()
      : 0;

  let selectedFactionId = initialFaction;
  let selectedSquadronId = initialSquadron;
  let xpEarned = initialXpRaw;
  let xpSpent = 0;
  let xpForfeited = 0;
  let respecCount = 0;
  let trainedNodes = new Set();
  let ledger = [];
  let ledgerSeq = 0;
  let tickCount = 0;
  const subscribers = new Set();

  function xpRemaining() {
    return xpEarned - xpSpent - xpForfeited;
  }

  function peekNow(explicitNowMs) {
    if (isNonNegFinite(explicitNowMs) && explicitNowMs >= currentNowMs) {
      return explicitNowMs;
    }
    if (explicitNowMs === undefined && clockFn) {
      const sampled = clockFn();
      if (isNonNegFinite(sampled) && sampled >= currentNowMs) {
        return sampled;
      }
    }
    return currentNowMs;
  }

  function syncNow(explicitNowMs) {
    const next = peekNow(explicitNowMs);
    if (next >= currentNowMs) {
      currentNowMs = next;
    }
    return currentNowMs;
  }

  function pushLedger(entry) {
    ledgerSeq += 1;
    ledger.push({
      seq: ledgerSeq,
      ...entry,
      atMs: currentNowMs,
    });
    if (ledger.length > PILOT_TRAINING_LIMITS.maxLedgerEntries) {
      ledger.splice(0, ledger.length - PILOT_TRAINING_LIMITS.maxLedgerEntries);
    }
  }

  function initState() {
    selectedFactionId = initialFaction;
    selectedSquadronId = initialSquadron;
    xpEarned = initialXpRaw;
    xpSpent = 0;
    xpForfeited = 0;
    respecCount = 0;
    trainedNodes = new Set();
    ledger = [];
    ledgerSeq = 0;
    if (initialXpRaw > 0) {
      pushLedger({
        type: 'xp_gain',
        amount: initialXpRaw,
        forfeited: 0,
        source: 'initial_grant',
        nodeId: null,
        branchId: null,
        balanceAfter: initialXpRaw,
      });
    }
  }

  function getBranchTier(branchId) {
    const ids = BRANCH_NODE_IDS.get(branchId);
    if (!ids) return 0;
    let maxTier = 0;
    for (let i = 0; i < ids.length; i += 1) {
      if (trainedNodes.has(ids[i])) {
        maxTier = NODE_BY_ID.get(ids[i]).tier;
      }
    }
    return maxTier;
  }

  function evaluateChassis(chassis, factionId = selectedFactionId) {
    const branchTiers = {
      starships: getBranchTier('starships'),
      weapons: getBranchTier('weapons'),
      procedures: getBranchTier('procedures'),
      droid_ops: getBranchTier('droid_ops'),
    };
    const isMaster = trainedNodes.has(PILOT_MASTER_NODE_ID);
    const factionAllowed = chassis.allowedFactions.includes(factionId);
    const missingBranches = [];
    const reasonCodes = [];

    if (!factionAllowed) reasonCodes.push('faction_restricted');
    if (branchTiers.starships < chassis.minStarshipsTier) {
      missingBranches.push({ branch: 'starships', required: chassis.minStarshipsTier, current: branchTiers.starships });
      reasonCodes.push('missing_starships_tier');
    }
    if (branchTiers.weapons < chassis.minWeaponsTier) {
      missingBranches.push({ branch: 'weapons', required: chassis.minWeaponsTier, current: branchTiers.weapons });
      reasonCodes.push('missing_weapons_tier');
    }
    if (branchTiers.procedures < chassis.minProceduresTier) {
      missingBranches.push({ branch: 'procedures', required: chassis.minProceduresTier, current: branchTiers.procedures });
      reasonCodes.push('missing_procedures_tier');
    }
    if (branchTiers.droid_ops < chassis.minDroidOpsTier) {
      missingBranches.push({ branch: 'droid_ops', required: chassis.minDroidOpsTier, current: branchTiers.droid_ops });
      reasonCodes.push('missing_droid_ops_tier');
    }
    const missingMaster = chassis.requiresMaster && !isMaster;
    if (missingMaster) reasonCodes.push('requires_master_pilot');

    const accessible = reasonCodes.length === 0;
    return {
      chassis,
      accessible,
      factionAllowed,
      missingBranches,
      missingMaster,
      reasonCodes,
      objectType: chassis.objectType,
      wireTag: chassis.wireTag,
      isPob: chassis.isPob,
    };
  }

  function buildChassisProjection(factionId = selectedFactionId, filter = null) {
    const entries = [];
    let highestFighterTier = 0;
    let highestPobTier = 0;
    const unlockedIds = [];
    const lockedIds = [];

    for (let i = 0; i < PILOT_CHASSIS_CATALOG.length; i += 1) {
      const chassis = PILOT_CHASSIS_CATALOG[i];
      if (filter) {
        if (filter.tier !== undefined && chassis.tier !== filter.tier) continue;
        if (filter.pobOnly === true && !chassis.isPob) continue;
      }
      const assessed = evaluateChassis(chassis, factionId);
      entries.push(assessed);
      if (assessed.accessible) {
        unlockedIds.push(chassis.id);
        if (chassis.isPob) {
          if (chassis.tier > highestPobTier) highestPobTier = chassis.tier;
        } else if (chassis.tier > highestFighterTier) {
          highestFighterTier = chassis.tier;
        }
      } else {
        lockedIds.push(chassis.id);
      }
    }

    return {
      factionId,
      highestFighterTier,
      highestPobTier,
      unlockedCount: unlockedIds.length,
      lockedCount: lockedIds.length,
      totalCount: entries.length,
      unlockedIds,
      lockedIds,
      entries,
    };
  }

  function collectCertifications() {
    const certSet = new Set();
    for (const nodeId of trainedNodes) {
      const node = NODE_BY_ID.get(nodeId);
      if (!node) continue;
      for (let i = 0; i < node.grantsCerts.length; i += 1) {
        const cert = node.grantsCerts[i];
        if (isSafeCertId(cert)) certSet.add(cert);
      }
    }
    return [...certSet].sort();
  }

  function buildNodeView(node) {
    const trained = trainedNodes.has(node.id);
    const missingPrereqs = [];
    for (let i = 0; i < node.prereqs.length; i += 1) {
      if (!trainedNodes.has(node.prereqs[i])) missingPrereqs.push(node.prereqs[i]);
    }
    const available = !trained && missingPrereqs.length === 0;
    const dependents = DEPENDENTS_BY_ID.get(node.id) ?? [];
    const activeDependents = dependents.filter((depId) => trainedNodes.has(depId));
    return {
      id: node.id,
      branch: node.branch,
      tier: node.tier,
      label: node.label,
      description: node.description,
      xpCost: node.xpCost,
      prereqs: [...node.prereqs],
      grantsCerts: [...node.grantsCerts],
      trained,
      status: trained ? 'trained' : available ? 'available' : 'locked',
      missingPrereqs,
      canAfford: available && xpRemaining() >= node.xpCost,
      canTrain: available && xpRemaining() >= node.xpCost,
      canUntrain: trained && activeDependents.length === 0,
      activeDependents,
    };
  }

  function buildSnapshot(nowMs = currentNowMs) {
    const track = FACTION_TRACK_MAP.get(selectedFactionId);
    const squadron = SQUADRON_MAP.get(selectedSquadronId);
    const remaining = xpRemaining();

    const branches = PILOT_BRANCHES.map((branchId) => {
      const nodeIds = BRANCH_NODE_IDS.get(branchId);
      const nodes = nodeIds.map((id) => buildNodeView(NODE_BY_ID.get(id)));
      const trainedTier = getBranchTier(branchId);
      const branchXpSpent = nodes.reduce((sum, n) => sum + (n.trained ? n.xpCost : 0), 0);
      return {
        id: branchId,
        label: PILOT_BRANCH_LABELS[branchId],
        trainedTier,
        maxTier: 4,
        xpSpent: branchXpSpent,
        nodes,
      };
    });

    const masterNode = buildNodeView(NODE_BY_ID.get(PILOT_MASTER_NODE_ID));
    const chassisAccess = buildChassisProjection(selectedFactionId);

    return deepFreeze({
      version: 1,
      nowMs,
      tickCount,
      faction: {
        id: track.id,
        label: track.label,
        description: track.description,
        hqZone: track.hqZone,
        emblem: track.emblem,
      },
      squadron: {
        id: squadron.id,
        factionId: squadron.factionId,
        name: squadron.name,
        callsignPrefix: squadron.callsignPrefix,
        hqZone: squadron.hqZone,
        specialty: squadron.specialty,
      },
      factions: PILOT_FACTIONS.map((id) => FACTION_TRACK_MAP.get(id)),
      branches,
      masterNode,
      trainedNodeIds: [...trainedNodes].sort(),
      trainedCount: trainedNodes.size,
      totalNodes: PILOT_NODE_DEFS.length,
      isMasterPilot: trainedNodes.has(PILOT_MASTER_NODE_ID),
      xp: {
        earned: xpEarned,
        spent: xpSpent,
        forfeited: xpForfeited,
        remaining,
        maxPool: PILOT_TRAINING_LIMITS.maxXpPool,
        refundRate,
        totalTreeCost: PILOT_TOTAL_TREE_XP,
        completionRatio: PILOT_TOTAL_TREE_XP > 0 ? xpSpent / PILOT_TOTAL_TREE_XP : 0,
      },
      respecCount,
      xpLedger: ledger.map((entry) => ({
        ...entry,
        removedNodeIds: entry.removedNodeIds ? [...entry.removedNodeIds] : undefined,
      })),
      certifications: collectCertifications(),
      chassisAccess,
      wire: PILOT_SHIP_WIRE_META,
    });
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of subscribers) {
      fn(snap);
    }
  }

  function refundNodeCost(nodeCost) {
    const refunded = Math.floor(nodeCost * refundRate);
    const forfeited = nodeCost - refunded;
    return { refunded, forfeited };
  }

  function selectFaction(factionId) {
    if (!isSafeKey(factionId) || !FACTION_TRACK_MAP.has(factionId)) {
      return fail('invalid_faction', 'Unknown or invalid pilot faction.');
    }
    syncNow();
    if (factionId === selectedFactionId) {
      return ok({
        changed: false,
        factionId: selectedFactionId,
        squadronId: selectedSquadronId,
        refunded: 0,
        forfeited: 0,
        removedNodeIds: [],
      });
    }

    const removedNodeIds = [...trainedNodes].sort((a, b) => {
      const na = NODE_BY_ID.get(a);
      const nb = NODE_BY_ID.get(b);
      return nb.tier - na.tier || a.localeCompare(b);
    });
    let totalRefund = 0;
    let totalForfeit = 0;
    for (let i = 0; i < removedNodeIds.length; i += 1) {
      const node = NODE_BY_ID.get(removedNodeIds[i]);
      const { refunded, forfeited } = refundNodeCost(node.xpCost);
      totalRefund += refunded;
      totalForfeit += forfeited;
      xpSpent -= node.xpCost;
      xpForfeited += forfeited;
    }
    trainedNodes.clear();

    selectedFactionId = factionId;
    selectedSquadronId = FACTION_TRACK_MAP.get(factionId).defaultSquadronId;

    if (removedNodeIds.length > 0) {
      respecCount += 1;
      pushLedger({
        type: 'faction_switch_respec',
        amount: totalRefund,
        forfeited: totalForfeit,
        source: factionId,
        nodeId: null,
        branchId: null,
        removedNodeIds,
        balanceAfter: xpRemaining(),
      });
    }

    emit();
    return ok({
      changed: true,
      factionId: selectedFactionId,
      squadronId: selectedSquadronId,
      refunded: totalRefund,
      forfeited: totalForfeit,
      removedNodeIds,
      xpRemaining: xpRemaining(),
    });
  }

  function selectSquadron(squadronId) {
    if (!isSafeKey(squadronId) || !SQUADRON_MAP.has(squadronId)) {
      return fail('invalid_squadron', 'Unknown or invalid squadron.');
    }
    const squadron = SQUADRON_MAP.get(squadronId);
    if (squadron.factionId !== selectedFactionId) {
      return fail(
        'squadron_faction_mismatch',
        `Squadron "${squadron.name}" does not belong to the active faction.`,
        { factionId: selectedFactionId, squadronFactionId: squadron.factionId },
      );
    }
    syncNow();
    if (squadronId === selectedSquadronId) {
      return ok({ changed: false, factionId: selectedFactionId, squadronId });
    }
    selectedSquadronId = squadronId;
    emit();
    return ok({ changed: true, factionId: selectedFactionId, squadronId });
  }

  function addSpaceXp(amount, source = 'space_combat') {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      return fail('invalid_xp_amount', 'XP amount must be a finite positive number.');
    }
    const floored = Math.floor(amount);
    if (floored <= 0) {
      return fail('invalid_xp_amount', 'XP amount must be at least 1.');
    }
    if (floored > PILOT_TRAINING_LIMITS.maxXpGrant) {
      return fail(
        'xp_grant_too_large',
        `Single XP grant exceeds cap of ${PILOT_TRAINING_LIMITS.maxXpGrant}.`,
      );
    }
    syncNow();
    const headroom = PILOT_TRAINING_LIMITS.maxXpPool - xpEarned;
    if (headroom <= 0) {
      return fail('xp_cap_exceeded', 'Space XP pool is already at the maximum cap.');
    }
    const added = Math.min(floored, headroom);
    const capped = added < floored;
    const cleanSource = sanitizeText(typeof source === 'string' ? source : 'space_combat', PILOT_TRAINING_LIMITS.maxSourceLength) || 'space_combat';

    xpEarned += added;
    pushLedger({
      type: 'xp_gain',
      amount: added,
      forfeited: 0,
      source: cleanSource,
      nodeId: null,
      branchId: null,
      balanceAfter: xpRemaining(),
    });
    emit();

    return ok({
      added,
      capped,
      source: cleanSource,
      xpEarned,
      xpSpent,
      xpForfeited,
      xpRemaining: xpRemaining(),
    });
  }

  function trainNode(nodeId) {
    if (!isSafeKey(nodeId) || !NODE_BY_ID.has(nodeId)) {
      return fail('invalid_node', 'Unknown or invalid pilot certification node.');
    }
    const node = NODE_BY_ID.get(nodeId);
    if (trainedNodes.has(nodeId)) {
      return fail('already_trained', `${node.label} is already trained.`, { nodeId });
    }
    const missingPrereqs = node.prereqs.filter((p) => !trainedNodes.has(p));
    if (missingPrereqs.length > 0) {
      return fail(
        'missing_prerequisite',
        `Missing prerequisite node(s) for ${node.label}.`,
        { nodeId, missingPrereqs },
      );
    }
    const available = xpRemaining();
    if (available < node.xpCost) {
      return fail(
        'insufficient_xp',
        `Need ${node.xpCost} Space XP for ${node.label} (have ${available}).`,
        { nodeId, required: node.xpCost, available, deficit: node.xpCost - available },
      );
    }
    syncNow();
    trainedNodes.add(nodeId);
    xpSpent += node.xpCost;
    pushLedger({
      type: 'train',
      amount: -node.xpCost,
      forfeited: 0,
      source: node.label,
      nodeId,
      branchId: node.branch,
      balanceAfter: xpRemaining(),
    });
    emit();

    const projection = buildChassisProjection(selectedFactionId);
    return ok({
      nodeId,
      branch: node.branch,
      tier: node.tier,
      xpCost: node.xpCost,
      xpSpent,
      xpForfeited,
      xpRemaining: xpRemaining(),
      isMasterPilot: trainedNodes.has(PILOT_MASTER_NODE_ID),
      unlockedChassisCount: projection.unlockedCount,
    });
  }

  function untrainNode(nodeId) {
    if (!isSafeKey(nodeId) || !NODE_BY_ID.has(nodeId)) {
      return fail('invalid_node', 'Unknown or invalid pilot certification node.');
    }
    const node = NODE_BY_ID.get(nodeId);
    if (!trainedNodes.has(nodeId)) {
      return fail('not_trained', `${node.label} is not currently trained.`, { nodeId });
    }
    const dependents = (DEPENDENTS_BY_ID.get(nodeId) ?? []).filter((depId) => trainedNodes.has(depId));
    if (dependents.length > 0) {
      return fail(
        'has_dependents',
        `Cannot untrain ${node.label} while dependent node(s) are trained.`,
        { nodeId, dependents },
      );
    }
    syncNow();
    const { refunded, forfeited } = refundNodeCost(node.xpCost);
    trainedNodes.delete(nodeId);
    xpSpent -= node.xpCost;
    xpForfeited += forfeited;
    respecCount += 1;

    pushLedger({
      type: 'untrain',
      amount: refunded,
      forfeited,
      source: node.label,
      nodeId,
      branchId: node.branch,
      balanceAfter: xpRemaining(),
    });
    emit();

    return ok({
      nodeId,
      refunded,
      forfeited,
      xpSpent,
      xpForfeited,
      xpRemaining: xpRemaining(),
      respecCount,
    });
  }

  function resetBranch(branchId) {
    if (!isSafeKey(branchId) || !BRANCH_NODE_IDS.has(branchId)) {
      return fail('invalid_branch', 'Unknown or invalid pilot branch.');
    }
    const toRemove = [];
    if (trainedNodes.has(PILOT_MASTER_NODE_ID)) {
      toRemove.push(PILOT_MASTER_NODE_ID);
    }
    const branchIds = BRANCH_NODE_IDS.get(branchId);
    for (let i = branchIds.length - 1; i >= 0; i -= 1) {
      if (trainedNodes.has(branchIds[i])) toRemove.push(branchIds[i]);
    }
    if (toRemove.length === 0) {
      return ok({
        branchId,
        removedNodeIds: [],
        refunded: 0,
        forfeited: 0,
        xpSpent,
        xpForfeited,
        xpRemaining: xpRemaining(),
        respecCount,
      });
    }

    syncNow();
    let totalRefund = 0;
    let totalForfeit = 0;
    for (let i = 0; i < toRemove.length; i += 1) {
      const node = NODE_BY_ID.get(toRemove[i]);
      const { refunded, forfeited } = refundNodeCost(node.xpCost);
      trainedNodes.delete(node.id);
      xpSpent -= node.xpCost;
      xpForfeited += forfeited;
      totalRefund += refunded;
      totalForfeit += forfeited;
    }
    respecCount += 1;

    pushLedger({
      type: 'reset_branch',
      amount: totalRefund,
      forfeited: totalForfeit,
      source: PILOT_BRANCH_LABELS[branchId],
      nodeId: null,
      branchId,
      removedNodeIds: toRemove,
      balanceAfter: xpRemaining(),
    });
    emit();

    return ok({
      branchId,
      removedNodeIds: toRemove,
      refunded: totalRefund,
      forfeited: totalForfeit,
      xpSpent,
      xpForfeited,
      xpRemaining: xpRemaining(),
      respecCount,
    });
  }

  function estimateChassisAccess(chassisIdOrFilter) {
    if (typeof chassisIdOrFilter === 'string') {
      if (!isSafeKey(chassisIdOrFilter)) {
        return fail('invalid_chassis', 'Invalid chassis identifier.');
      }
      const chassis = CHASSIS_BY_ID.get(chassisIdOrFilter);
      if (!chassis) {
        return fail('unknown_chassis', `Unknown chassis "${chassisIdOrFilter}".`);
      }
      const assessed = evaluateChassis(chassis, selectedFactionId);
      return ok({ ...assessed });
    }

    if (chassisIdOrFilter === undefined || chassisIdOrFilter === null) {
      return ok(buildChassisProjection(selectedFactionId));
    }

    if (typeof chassisIdOrFilter !== 'object') {
      return fail('invalid_filter', 'Chassis filter must be a string id or plain object.');
    }

    const filterFaction = Object.hasOwn(chassisIdOrFilter, 'factionId')
      ? chassisIdOrFilter.factionId
      : selectedFactionId;
    if (!isSafeKey(filterFaction) || !FACTION_TRACK_MAP.has(filterFaction)) {
      return fail('invalid_faction', 'Filter factionId is invalid.');
    }

    let filterTier;
    if (Object.hasOwn(chassisIdOrFilter, 'tier') && chassisIdOrFilter.tier !== undefined) {
      if (
        typeof chassisIdOrFilter.tier !== 'number'
        || !Number.isInteger(chassisIdOrFilter.tier)
        || chassisIdOrFilter.tier < PILOT_TRAINING_LIMITS.minTier
        || chassisIdOrFilter.tier > PILOT_TRAINING_LIMITS.maxTier
      ) {
        return fail('invalid_tier', 'Filter tier must be an integer between 1 and 5.');
      }
      filterTier = chassisIdOrFilter.tier;
    }

    const pobOnly = Object.hasOwn(chassisIdOrFilter, 'pobOnly')
      ? Boolean(chassisIdOrFilter.pobOnly)
      : false;

    return ok(buildChassisProjection(filterFaction, { tier: filterTier, pobOnly }));
  }

  function tick(nowMs) {
    const prev = currentNowMs;
    if (isNonNegFinite(nowMs) && nowMs >= currentNowMs) {
      currentNowMs = nowMs;
    } else if (nowMs === undefined && clockFn) {
      const sampled = clockFn();
      if (isNonNegFinite(sampled) && sampled >= currentNowMs) {
        currentNowMs = sampled;
      }
    }
    if (currentNowMs > prev) {
      tickCount += 1;
      emit();
    }
    return buildSnapshot(currentNowMs);
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(peekNow(nowMs));
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function.');
    }
    if (subscribers.size >= PILOT_TRAINING_LIMITS.maxSubscribers && !subscribers.has(fn)) {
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
    syncNow();
    initState();
    emit();
    return buildSnapshot(currentNowMs);
  }

  initState();

  return Object.freeze({
    selectFaction,
    selectSquadron,
    addSpaceXp,
    trainNode,
    untrainNode,
    resetBranch,
    estimateChassisAccess,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

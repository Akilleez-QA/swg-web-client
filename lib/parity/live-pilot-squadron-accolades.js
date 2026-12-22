// Live JTL Pilot Squadron, Wingman Formations & Kills Ace Tracker runtime.
// Wires directly to:
//   - space-messages.js            (SPACE_MESSAGE_NAMES, SPACE_MESSAGE_OPCODES, SpaceFlightTracker, parseSpaceMessage)
//   - ui-mediators.js              (SAFE_KEY_RE)
//   - ui-mediators-space-custom.js (SWG_HYPERSPACE_ZONES)
//   - index.js                     (PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner, parseParityMessage)
//
// Pure, zero-host-path ESM; zero external dependencies.

import {
  PARITY_WIRE_MESSAGE_NAMES,
  getParityWireOwner,
  parseParityMessage,
} from './index.js';
import {
  SPACE_MESSAGE_NAMES,
  SPACE_MESSAGE_OPCODES,
  SpaceFlightTracker,
  parseSpaceMessage,
} from './space-messages.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { SWG_HYPERSPACE_ZONES } from './ui-mediators-space-custom.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const HYPERSPACE_ZONE_SET = new Set(SWG_HYPERSPACE_ZONES);
const WIRE_NAME_SET = new Set(PARITY_WIRE_MESSAGE_NAMES);

export const SQUADRON_LIMITS = Object.freeze({
  maxWingmen: 8,
  maxRecentKills: 50,
  maxKillClasses: 64,
  maxMilestones: 64,
  maxSubscribers: 64,
  minKillTier: 1,
  maxKillTier: 5,
  maxTextLen: 64,
  streakTimeoutMs: 120_000,
  maxPoints: 100_000_000,
  maxKillsPerClass: 1_000_000,
  defaultKillPoints: 100,
});

export const SQUADRON_FACTIONS = Object.freeze([
  'rebel',
  'imperial',
  'freelance',
]);

export const SQUADRON_FACTION_PROFILES = Object.freeze({
  rebel: Object.freeze({
    id: 'rebel',
    label: 'Rebel Alliance',
    defaultSquadronName: 'Red Squadron',
    defaultCallsign: 'RED-1',
    insignia: 'Starbird Wing',
    hqZone: 'space_yavin4',
    defaultShipClass: 'xwing',
  }),
  imperial: Object.freeze({
    id: 'imperial',
    label: 'Galactic Empire',
    defaultSquadronName: 'Black Squadron',
    defaultCallsign: 'BLACK-1',
    insignia: 'Imperial Crest',
    hqZone: 'space_endor',
    defaultShipClass: 'tie_interceptor',
  }),
  freelance: Object.freeze({
    id: 'freelance',
    label: 'Freelance',
    defaultSquadronName: 'Krayt Flight',
    defaultCallsign: 'KRAYT-1',
    insignia: 'Smuggler Sun',
    hqZone: 'space_tatooine',
    defaultShipClass: 'firespray',
  }),
});

export const SQUADRON_FORMATIONS = Object.freeze([
  'wedge',
  'echelon',
  'spread',
  'escort',
]);

function freezeOffsets(entries) {
  return Object.freeze(
    entries.map(([slot, x, y, z]) => Object.freeze({ slot, x, y, z })),
  );
}

export const FORMATION_PROFILES = Object.freeze({
  wedge: Object.freeze({
    id: 'wedge',
    label: 'Wedge',
    description: 'V-shaped attack formation favoring forward firepower and focus fire.',
    bonuses: Object.freeze({ cohesion: 12, firepower: 15, evasion: 4, defense: 6 }),
    offsets: freezeOffsets([
      [0, -45, 0, -40],
      [1, 45, 0, -40],
      [2, -90, -8, -80],
      [3, 90, -8, -80],
      [4, -135, 8, -120],
      [5, 135, 8, -120],
      [6, -180, 0, -160],
      [7, 180, 0, -160],
    ]),
  }),
  echelon: Object.freeze({
    id: 'echelon',
    label: 'Echelon',
    description: 'Staggered diagonal line providing overlapping arcs and crisp maneuvering.',
    bonuses: Object.freeze({ cohesion: 10, firepower: 10, evasion: 12, defense: 8 }),
    offsets: freezeOffsets([
      [0, 50, 10, -40],
      [1, 100, 20, -80],
      [2, 150, 30, -120],
      [3, 200, 40, -160],
      [4, -50, -10, -40],
      [5, -100, -20, -80],
      [6, -150, -30, -120],
      [7, -200, -40, -160],
    ]),
  }),
  spread: Object.freeze({
    id: 'spread',
    label: 'Spread',
    description: 'Wide defensive dispersion minimizing missile splash and maximizing evasion.',
    bonuses: Object.freeze({ cohesion: 4, firepower: 8, evasion: 18, defense: 6 }),
    offsets: freezeOffsets([
      [0, -120, 30, -20],
      [1, 120, 30, -20],
      [2, -160, -40, -90],
      [3, 160, -40, -90],
      [4, -80, 80, -140],
      [5, 80, 80, -140],
      [6, -220, 0, -170],
      [7, 220, 0, -170],
    ]),
  }),
  escort: Object.freeze({
    id: 'escort',
    label: 'Escort',
    description: 'Close protective screen shielding the flight lead against flankers.',
    bonuses: Object.freeze({ cohesion: 18, firepower: 6, evasion: 6, defense: 18 }),
    offsets: freezeOffsets([
      [0, -30, 0, 25],
      [1, 30, 0, 25],
      [2, -40, 20, -25],
      [3, 40, 20, -25],
      [4, -40, -20, -25],
      [5, 40, -20, -25],
      [6, 0, 35, -50],
      [7, 0, -35, -50],
    ]),
  }),
});

export const SHIP_CLASSES = Object.freeze([
  Object.freeze({ id: 'xwing', label: 'T-65 X-Wing', category: 'fighter', basePoints: 120 }),
  Object.freeze({ id: 'ywing', label: 'BTL-S3 Y-Wing', category: 'bomber', basePoints: 130 }),
  Object.freeze({ id: 'awing', label: 'RZ-1 A-Wing', category: 'interceptor', basePoints: 125 }),
  Object.freeze({ id: 'bwing', label: 'A/SF-01 B-Wing', category: 'heavy_fighter', basePoints: 160 }),
  Object.freeze({ id: 'tie_fighter', label: 'TIE/ln Fighter', category: 'fighter', basePoints: 100 }),
  Object.freeze({ id: 'tie_interceptor', label: 'TIE/IN Interceptor', category: 'interceptor', basePoints: 135 }),
  Object.freeze({ id: 'tie_bomber', label: 'TIE/sa Bomber', category: 'bomber', basePoints: 130 }),
  Object.freeze({ id: 'tie_advanced', label: 'TIE/x1 Advanced', category: 'heavy_fighter', basePoints: 170 }),
  Object.freeze({ id: 'z95', label: 'Z-95 Headhunter', category: 'fighter', basePoints: 90 }),
  Object.freeze({ id: 'firespray', label: 'Firespray-31', category: 'heavy_fighter', basePoints: 185 }),
  Object.freeze({ id: 'decimator', label: 'VT-49 Decimator', category: 'gunship', basePoints: 220 }),
  Object.freeze({ id: 'gunboat', label: 'Alpha-class Gunboat', category: 'gunship', basePoints: 200 }),
  Object.freeze({ id: 'corvette', label: 'Corellian Corvette', category: 'capital', basePoints: 350 }),
  Object.freeze({ id: 'frigate', label: 'Escort Frigate', category: 'capital', basePoints: 450 }),
]);

const SHIP_CLASS_MAP = new Map(SHIP_CLASSES.map((c) => [c.id, c]));

export const ACE_RANKS = Object.freeze([
  Object.freeze({ id: 'trainee', label: 'Novice Pilot', index: 0, minKills: 0, minPoints: 0 }),
  Object.freeze({ id: 'ensign', label: 'Flight Officer', index: 1, minKills: 5, minPoints: 500 }),
  Object.freeze({ id: 'lieutenant', label: 'Wingman', index: 2, minKills: 15, minPoints: 1_800 }),
  Object.freeze({ id: 'captain', label: 'Flight Leader', index: 3, minKills: 30, minPoints: 4_000 }),
  Object.freeze({ id: 'commander', label: 'Squadron Leader', index: 4, minKills: 55, minPoints: 8_000 }),
  Object.freeze({ id: 'ace', label: 'Master Ace', index: 5, minKills: 100, minPoints: 15_000 }),
  Object.freeze({ id: 'elite_ace', label: 'Top Ace', index: 6, minKills: 175, minPoints: 28_000 }),
  Object.freeze({ id: 'star_ace', label: 'Starfighter Ace', index: 7, minKills: 300, minPoints: 50_000 }),
]);

export const ACE_MEDALS = Object.freeze([
  Object.freeze({
    id: 'first_sortie',
    label: 'First Sortie',
    description: 'Log your first confirmed combat kill.',
    bonusPoints: 100,
    criteria: '1+ sortie kill',
  }),
  Object.freeze({
    id: 'wing_leader',
    label: 'Wing Leader',
    description: 'Command a flight element of at least three wingmen.',
    bonusPoints: 150,
    criteria: '3+ active wingmen',
  }),
  Object.freeze({
    id: 'formation_master',
    label: 'Formation Master',
    description: 'Cycle the squadron through all four standard formations.',
    bonusPoints: 200,
    criteria: 'Flown wedge, echelon, spread, and escort',
  }),
  Object.freeze({
    id: 'five_streak',
    label: 'Hot Streak',
    description: 'Score five consecutive kills before the streak window expires.',
    bonusPoints: 250,
    criteria: '5+ kill streak',
  }),
  Object.freeze({
    id: 'ten_kills',
    label: 'Squadron Marksman',
    description: 'Reach ten confirmed combat kills.',
    bonusPoints: 300,
    criteria: '10+ total kills',
  }),
  Object.freeze({
    id: 'twenty_five_kills',
    label: 'Veteran Interceptor',
    description: 'Reach twenty-five confirmed combat kills.',
    bonusPoints: 500,
    criteria: '25+ total kills',
  }),
  Object.freeze({
    id: 'tier4_hunter',
    label: 'Elite Hunter',
    description: 'Destroy a Tier 4 or higher hostile starfighter.',
    bonusPoints: 350,
    criteria: 'Tier 4+ kill',
  }),
  Object.freeze({
    id: 'tier5_slayer',
    label: 'Capital Bane',
    description: 'Destroy a Tier 5 ace or capital target.',
    bonusPoints: 600,
    criteria: 'Tier 5 kill',
  }),
  Object.freeze({
    id: 'ace_wing',
    label: 'Ace of the Sector',
    description: 'Achieve the rank of Master Ace.',
    bonusPoints: 1_000,
    criteria: 'Reach Master Ace rank',
  }),
  Object.freeze({
    id: 'deep_space_scout',
    label: 'Hyperspace Pathfinder',
    description: 'Chart and clear a deep-space patrol sector.',
    bonusPoints: 250,
    criteria: 'Sector patrol milestone',
  }),
  Object.freeze({
    id: 'wing_savior',
    label: 'Wingman Savior',
    description: 'Intercept an attacker targeting a crippled wingman.',
    bonusPoints: 300,
    criteria: 'Rescue milestone',
  }),
  Object.freeze({
    id: 'flawless_sortie',
    label: 'Flawless Sortie',
    description: 'Complete an active patrol with zero hull breaches.',
    bonusPoints: 400,
    criteria: 'Zero-loss sortie milestone',
  }),
]);

const ACE_MEDAL_MAP = new Map(ACE_MEDALS.map((m) => [m.id, m]));

const wireEntries = {};
for (const name of SPACE_MESSAGE_NAMES) {
  const owner = getParityWireOwner(name);
  Object.defineProperty(wireEntries, name, {
    value: Object.freeze({
      name,
      opcode: SPACE_MESSAGE_OPCODES[name],
      registered: WIRE_NAME_SET.has(name),
      owner,
    }),
    enumerable: true,
    writable: false,
    configurable: false,
  });
}

export const SQUADRON_WIRE_MESSAGES = Object.freeze(wireEntries);

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function normalizeKey(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().toLowerCase();
  return isSafeKey(trimmed) ? trimmed : '';
}

function sanitizeText(value, maxLen = SQUADRON_LIMITS.maxTextLen) {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
    return '';
  }
  const cleaned = String(value)
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function toBoundedInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function defineData(target, key, value) {
  if (FORBIDDEN_KEYS.has(key)) return;
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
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

function computeRank(totalKills, totalPoints) {
  let current = ACE_RANKS[0];
  for (let i = 1; i < ACE_RANKS.length; i += 1) {
    const candidate = ACE_RANKS[i];
    if (totalKills >= candidate.minKills && totalPoints >= candidate.minPoints) {
      current = candidate;
    } else {
      break;
    }
  }
  const next = current.index + 1 < ACE_RANKS.length ? ACE_RANKS[current.index + 1] : null;
  if (!next) {
    return Object.freeze({
      rank: current,
      nextRank: null,
      progressRatio: 1,
      killsToNext: 0,
      pointsToNext: 0,
    });
  }
  const killSpan = Math.max(1, next.minKills - current.minKills);
  const pointSpan = Math.max(1, next.minPoints - current.minPoints);
  const killRatio = clamp((totalKills - current.minKills) / killSpan, 0, 1);
  const pointRatio = clamp((totalPoints - current.minPoints) / pointSpan, 0, 1);
  return Object.freeze({
    rank: current,
    nextRank: next,
    progressRatio: clamp((killRatio + pointRatio) / 2, 0, 1),
    killsToNext: Math.max(0, next.minKills - totalKills),
    pointsToNext: Math.max(0, next.minPoints - totalPoints),
  });
}

function buildSpaceTelemetry(tracker) {
  const state = tracker.snapshot();
  const owners = {};
  for (const name of SPACE_MESSAGE_NAMES) {
    defineData(owners, name, SQUADRON_WIRE_MESSAGES[name].owner);
  }
  return {
    wireMessages: SPACE_MESSAGE_NAMES.length,
    trackedShips: Array.isArray(state.shipTransforms) ? state.shipTransforms.length : 0,
    destroyedShips: Array.isArray(state.destroyedShips) ? state.destroyedShips.length : 0,
    hyperspaceActive: Array.isArray(state.hyperspace)
      ? state.hyperspace.filter((entry) => entry && entry.active === true).length
      : 0,
    wireOwners: owners,
  };
}

function ingestInitialPackets(tracker, packets) {
  if (!Array.isArray(packets)) return;
  const limit = Math.min(packets.length, 64);
  for (let i = 0; i < limit; i += 1) {
    const packet = packets[i];
    if (!(packet instanceof Uint8Array)) continue;
    try {
      const viaParity = parseParityMessage(packet);
      const decoded = viaParity ?? parseSpaceMessage(packet);
      if (decoded && typeof decoded.type === 'string' && SPACE_MESSAGE_NAMES.includes(decoded.type)) {
        tracker.applyPacket(packet);
      }
    } catch {
      // Ignore malformed optional seed packets.
    }
  }
}

export function createPilotSquadronAccoladesRuntime(opts = {}) {
  const safeOpts = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};

  const clockFn =
    typeof safeOpts.clock === 'function'
      ? safeOpts.clock
      : typeof safeOpts.now === 'function'
        ? safeOpts.now
        : null;

  const initialSeedNow = Number.isFinite(safeOpts.initialNowMs) ? safeOpts.initialNowMs : null;
  function readClock() {
    if (clockFn) {
      try {
        const val = clockFn();
        if (Number.isFinite(val)) return val;
      } catch {
        // Fallback below.
      }
    }
    if (initialSeedNow !== null) return initialSeedNow;
    return Date.now();
  }

  const maxWingmen = toBoundedInt(
    safeOpts.maxWingmen,
    SQUADRON_LIMITS.maxWingmen,
    1,
    SQUADRON_LIMITS.maxWingmen,
  );
  const maxRecentKills = toBoundedInt(
    safeOpts.maxRecentKills,
    SQUADRON_LIMITS.maxRecentKills,
    1,
    100,
  );
  const streakTimeoutMs = toBoundedInt(
    safeOpts.streakTimeoutMs,
    SQUADRON_LIMITS.streakTimeoutMs,
    1_000,
    3_600_000,
  );

  const initialFactionKey = normalizeKey(safeOpts.faction);
  const initialFaction = SQUADRON_FACTIONS.includes(initialFactionKey) ? initialFactionKey : 'rebel';

  const initialFormationKey = normalizeKey(safeOpts.formation);
  const initialFormation = SQUADRON_FORMATIONS.includes(initialFormationKey)
    ? initialFormationKey
    : 'wedge';

  const requestedZone = typeof safeOpts.zone === 'string' ? safeOpts.zone.trim().toLowerCase() : '';
  const initialCustomZone = HYPERSPACE_ZONE_SET.has(requestedZone) ? requestedZone : null;
  const initialCustomName = sanitizeText(safeOpts.squadronName);
  const initialCustomCallsign = sanitizeText(safeOpts.callsign);

  const tracker = new SpaceFlightTracker();
  const subscribers = new Set();

  let nowMs = readClock();
  let revision = 0;
  let faction = initialFaction;
  let squadronName = initialCustomName || SQUADRON_FACTION_PROFILES[initialFaction].defaultSquadronName;
  let callsign = initialCustomCallsign || SQUADRON_FACTION_PROFILES[initialFaction].defaultCallsign;
  let activeZone = initialCustomZone || SQUADRON_FACTION_PROFILES[initialFaction].hqZone;
  let formation = initialFormation;
  let formationsFlown = new Set([initialFormation]);
  let wingmen = new Map();
  let sortieElapsedMs = 0;
  let totalKills = 0;
  let sortieKills = 0;
  let streak = 0;
  let bestStreak = 0;
  let lastKillAtMs = null;
  let totalPoints = 0;
  let killsByClass = new Map();
  let killsByTier = new Map();
  let recentKills = [];
  let unlockedMedals = new Map();
  let milestones = new Map();
  let nextKillSeq = 1;

  for (let tier = SQUADRON_LIMITS.minKillTier; tier <= SQUADRON_LIMITS.maxKillTier; tier += 1) {
    killsByTier.set(String(tier), 0);
  }

  ingestInitialPackets(tracker, safeOpts.initialPackets);

  function addPoints(delta) {
    if (!Number.isFinite(delta) || delta <= 0) return;
    totalPoints = Math.min(SQUADRON_LIMITS.maxPoints, totalPoints + Math.trunc(delta));
  }

  function unlockMedal(medalId, timestampMs) {
    if (!ACE_MEDAL_MAP.has(medalId) || unlockedMedals.has(medalId)) return null;
    const def = ACE_MEDAL_MAP.get(medalId);
    unlockedMedals.set(medalId, {
      id: def.id,
      label: def.label,
      description: def.description,
      bonusPoints: def.bonusPoints,
      criteria: def.criteria,
      earnedAtMs: timestampMs,
    });
    addPoints(def.bonusPoints);
    return def.id;
  }

  function evaluateMedals(timestampMs) {
    const newlyUnlocked = [];
    const tryUnlock = (id) => {
      const got = unlockMedal(id, timestampMs);
      if (got) newlyUnlocked.push(got);
    };

    if (sortieKills >= 1) tryUnlock('first_sortie');
    if (wingmen.size >= 3) tryUnlock('wing_leader');
    if (formationsFlown.size >= SQUADRON_FORMATIONS.length) tryUnlock('formation_master');
    if (bestStreak >= 5) tryUnlock('five_streak');
    if (totalKills >= 10) tryUnlock('ten_kills');
    if (totalKills >= 25) tryUnlock('twenty_five_kills');
    if ((killsByTier.get('4') ?? 0) >= 1 || (killsByTier.get('5') ?? 0) >= 1) {
      tryUnlock('tier4_hunter');
    }
    if ((killsByTier.get('5') ?? 0) >= 1) tryUnlock('tier5_slayer');
    const rankInfo = computeRank(totalKills, totalPoints);
    if (rankInfo.rank.index >= 5) tryUnlock('ace_wing');
    return newlyUnlocked;
  }

  function computeCohesionPct() {
    const profile = FORMATION_PROFILES[formation];
    const base = 50 + profile.bonuses.cohesion * 1.5;
    if (wingmen.size === 0) return Math.round(clamp(base, 0, 100));
    let avgHealth = 0;
    for (const w of wingmen.values()) {
      avgHealth += (w.integrityPct + w.shieldPct) / 2;
    }
    avgHealth /= wingmen.size;
    const rosterBonus = (wingmen.size / maxWingmen) * 18;
    return Math.round(clamp(base * 0.45 + avgHealth * 0.4 + rosterBonus, 0, 100));
  }

  function buildSnapshot(overrideNowMs) {
    const projNow =
      overrideNowMs !== undefined && Number.isFinite(overrideNowMs)
        ? Math.max(nowMs, overrideNowMs)
        : nowMs;
    const projDelta = Math.max(0, projNow - nowMs);
    const profile = SQUADRON_FACTION_PROFILES[faction];
    const formProfile = FORMATION_PROFILES[formation];

    const rawRemaining =
      streak > 0 && lastKillAtMs !== null
        ? Math.max(0, streakTimeoutMs - (projNow - lastKillAtMs))
        : 0;
    const effectiveStreak = rawRemaining > 0 || (streak > 0 && lastKillAtMs === null) ? streak : 0;

    const wingmanList = [];
    let slotIdx = 0;
    for (const w of wingmen.values()) {
      const offset = formProfile.offsets[slotIdx] ?? { slot: slotIdx, x: 0, y: 0, z: -(slotIdx + 1) * 40 };
      wingmanList.push({
        id: w.id,
        callsign: w.callsign,
        name: w.name,
        shipClass: w.shipClass,
        shipLabel: SHIP_CLASS_MAP.get(w.shipClass)?.label ?? w.shipClass,
        role: w.role,
        station: w.station,
        integrityPct: w.integrityPct,
        shieldPct: w.shieldPct,
        kills: w.kills,
        slot: slotIdx,
        offset: { x: offset.x, y: offset.y, z: offset.z },
      });
      slotIdx += 1;
    }

    const byClassObj = {};
    const sortedClassKeys = [...killsByClass.keys()].sort();
    for (const k of sortedClassKeys) {
      defineData(byClassObj, k, killsByClass.get(k));
    }

    const byTierObj = {};
    for (let t = SQUADRON_LIMITS.minKillTier; t <= SQUADRON_LIMITS.maxKillTier; t += 1) {
      const key = String(t);
      defineData(byTierObj, key, killsByTier.get(key) ?? 0);
    }

    const rankInfo = computeRank(totalKills, totalPoints);
    const medalCatalog = ACE_MEDALS.map((def) => {
      const earned = unlockedMedals.get(def.id) ?? null;
      return {
        id: def.id,
        label: def.label,
        description: def.description,
        bonusPoints: def.bonusPoints,
        criteria: def.criteria,
        unlocked: earned !== null,
        earnedAtMs: earned ? earned.earnedAtMs : null,
      };
    });

    const milestoneList = [];
    for (const m of milestones.values()) {
      milestoneList.push({
        id: m.id,
        label: m.label,
        recordedAtMs: m.recordedAtMs,
        isCatalogMedal: m.isCatalogMedal,
      });
    }

    const activeZoneIndex = SWG_HYPERSPACE_ZONES.indexOf(activeZone);

    return deepFreeze({
      version: 1,
      revision,
      nowMs: projNow,
      sortieElapsedMs: sortieElapsedMs + projDelta,
      squadron: {
        faction: profile.id,
        factionLabel: profile.label,
        name: squadronName,
        callsign,
        insignia: profile.insignia,
        hqZone: profile.hqZone,
        activeZone,
        activeZoneIndex,
      },
      formation: {
        id: formProfile.id,
        label: formProfile.label,
        description: formProfile.description,
        bonuses: {
          cohesion: formProfile.bonuses.cohesion,
          firepower: formProfile.bonuses.firepower,
          evasion: formProfile.bonuses.evasion,
          defense: formProfile.bonuses.defense,
        },
        formationsFlown: [...formationsFlown],
        offsets: formProfile.offsets.map((o) => ({ slot: o.slot, x: o.x, y: o.y, z: o.z })),
      },
      wingmen: wingmanList,
      wingmanCount: wingmanList.length,
      maxWingmen,
      cohesionPct: computeCohesionPct(),
      kills: {
        total: totalKills,
        sortie: sortieKills,
        streak: effectiveStreak,
        bestStreak,
        streakTimeoutMs,
        streakRemainingMs: rawRemaining,
        lastKillAtMs,
        totalPoints,
        byClass: byClassObj,
        byTier: byTierObj,
        recent: recentKills.map((entry) => ({
          seq: entry.seq,
          shipClass: entry.shipClass,
          shipLabel: entry.shipLabel,
          tier: entry.tier,
          points: entry.points,
          atMs: entry.atMs,
        })),
      },
      ace: {
        rank: rankInfo.rank,
        nextRank: rankInfo.nextRank,
        progressRatio: rankInfo.progressRatio,
        killsToNext: rankInfo.killsToNext,
        pointsToNext: rankInfo.pointsToNext,
        medals: medalCatalog,
        unlockedMedalIds: [...unlockedMedals.keys()],
        unlockedCount: unlockedMedals.size,
        milestones: milestoneList,
        milestoneCount: milestoneList.length,
      },
      spaceTelemetry: buildSpaceTelemetry(tracker),
      availableZones: [...SWG_HYPERSPACE_ZONES],
      availableFactions: [...SQUADRON_FACTIONS],
      availableFormations: [...SQUADRON_FORMATIONS],
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function setSquadronFaction(f) {
    const key = normalizeKey(f);
    if (!key || !SQUADRON_FACTIONS.includes(key)) {
      return fail('invalid_faction', 'Faction must be rebel, imperial, or freelance.');
    }
    const profile = SQUADRON_FACTION_PROFILES[key];
    faction = profile.id;
    squadronName = profile.defaultSquadronName;
    callsign = profile.defaultCallsign;
    activeZone = profile.hqZone;
    revision += 1;
    notify();
    const snapshot = buildSnapshot();
    return Object.freeze({ ok: true, faction: profile.id, profile, snapshot });
  }

  function addWingman(w) {
    if (!w || typeof w !== 'object' || Array.isArray(w)) {
      return fail('invalid_wingman', 'Wingman must be a plain object.');
    }
    const id = typeof w.id === 'string' ? w.id.trim() : '';
    if (!isSafeKey(id)) {
      return fail('invalid_wingman_id', 'Wingman id must be a safe key.');
    }
    const isUpdate = wingmen.has(id);
    if (!isUpdate && wingmen.size >= maxWingmen) {
      return fail('wingman_cap_reached', `Squadron roster is capped at ${maxWingmen} wingmen.`);
    }

    if (w.integrityPct !== undefined && (typeof w.integrityPct !== 'number' || !Number.isFinite(w.integrityPct))) {
      return fail('invalid_number', 'integrityPct must be a finite number.');
    }
    if (w.shieldPct !== undefined && (typeof w.shieldPct !== 'number' || !Number.isFinite(w.shieldPct))) {
      return fail('invalid_number', 'shieldPct must be a finite number.');
    }
    if (w.kills !== undefined && (typeof w.kills !== 'number' || !Number.isFinite(w.kills))) {
      return fail('invalid_number', 'kills must be a finite number.');
    }

    const rawShip = w.shipClass !== undefined ? normalizeKey(w.shipClass) : SQUADRON_FACTION_PROFILES[faction].defaultShipClass;
    if (!rawShip) {
      return fail('invalid_ship_class', 'Wingman shipClass must be a safe key.');
    }

    const rawCallsign = sanitizeText(w.callsign ?? w.name ?? id);
    const rawName = sanitizeText(w.name ?? rawCallsign);
    const rawRole = sanitizeText(w.role ?? 'escort', 32) || 'escort';
    const rawStation = sanitizeText(w.station ?? 'wing', 32) || 'wing';

    const record = {
      id,
      callsign: rawCallsign || id,
      name: rawName || rawCallsign || id,
      shipClass: rawShip,
      role: rawRole,
      station: rawStation,
      integrityPct: w.integrityPct !== undefined ? Math.round(clamp(w.integrityPct, 0, 100)) : 100,
      shieldPct: w.shieldPct !== undefined ? Math.round(clamp(w.shieldPct, 0, 100)) : 100,
      kills: w.kills !== undefined ? toBoundedInt(w.kills, 0, 0, SQUADRON_LIMITS.maxKillsPerClass) : 0,
    };

    wingmen.set(id, record);
    const unlockedMedalsNow = evaluateMedals(nowMs);
    revision += 1;
    notify();
    const snapshot = buildSnapshot();
    const wingmanSnap = snapshot.wingmen.find((item) => item.id === id) ?? deepFreeze({ ...record });
    return Object.freeze({ ok: true, wingman: wingmanSnap, unlockedMedals: Object.freeze(unlockedMedalsNow), snapshot });
  }

  function removeWingman(id) {
    const key = typeof id === 'string' ? id.trim() : '';
    if (!isSafeKey(key)) {
      return fail('invalid_wingman_id', 'Wingman id must be a safe key.');
    }
    if (!wingmen.has(key)) {
      return fail('not_found', `Wingman "${key}" not found.`);
    }
    wingmen.delete(key);
    revision += 1;
    notify();
    const snapshot = buildSnapshot();
    return Object.freeze({ ok: true, removedId: key, snapshot });
  }

  function setFormation(form) {
    const key = normalizeKey(form);
    if (!key || !SQUADRON_FORMATIONS.includes(key)) {
      return fail('invalid_formation', 'Formation must be wedge, echelon, spread, or escort.');
    }
    formation = key;
    formationsFlown.add(key);
    const unlockedMedalsNow = evaluateMedals(nowMs);
    revision += 1;
    notify();
    const snapshot = buildSnapshot();
    return Object.freeze({
      ok: true,
      formation: key,
      bonuses: FORMATION_PROFILES[key].bonuses,
      unlockedMedals: Object.freeze(unlockedMedalsNow),
      snapshot,
    });
  }

  function recordSortieKill(shipClass, tier) {
    const clsKey = normalizeKey(shipClass);
    if (!clsKey) {
      return fail('invalid_ship_class', 'shipClass must be a safe key.');
    }
    if (
      typeof tier !== 'number'
      || !Number.isFinite(tier)
      || !Number.isInteger(tier)
      || tier < SQUADRON_LIMITS.minKillTier
      || tier > SQUADRON_LIMITS.maxKillTier
    ) {
      return fail('invalid_tier', 'tier must be a finite integer between 1 and 5.');
    }
    if (!killsByClass.has(clsKey) && killsByClass.size >= SQUADRON_LIMITS.maxKillClasses) {
      return fail('class_cap_reached', 'Maximum distinct ship classes reached.');
    }

    const prevRank = computeRank(totalKills, totalPoints).rank;
    const shipDef = SHIP_CLASS_MAP.get(clsKey);
    const basePoints = shipDef ? shipDef.basePoints : SQUADRON_LIMITS.defaultKillPoints;
    const points = basePoints * tier;

    if (streak > 0 && lastKillAtMs !== null && nowMs - lastKillAtMs >= streakTimeoutMs) {
      streak = 0;
    }

    totalKills = Math.min(SQUADRON_LIMITS.maxKillsPerClass * SQUADRON_LIMITS.maxKillClasses, totalKills + 1);
    sortieKills += 1;
    streak += 1;
    if (streak > bestStreak) bestStreak = streak;
    lastKillAtMs = nowMs;

    const prevClassKills = killsByClass.get(clsKey) ?? 0;
    killsByClass.set(clsKey, Math.min(SQUADRON_LIMITS.maxKillsPerClass, prevClassKills + 1));

    const tierKey = String(tier);
    killsByTier.set(tierKey, (killsByTier.get(tierKey) ?? 0) + 1);

    addPoints(points);

    const killRecord = {
      seq: nextKillSeq,
      shipClass: clsKey,
      shipLabel: shipDef ? shipDef.label : clsKey,
      tier,
      points,
      atMs: nowMs,
    };
    nextKillSeq += 1;

    recentKills.unshift(killRecord);
    if (recentKills.length > maxRecentKills) {
      recentKills.length = maxRecentKills;
    }

    const unlockedMedalsNow = evaluateMedals(nowMs);
    const nextRankInfo = computeRank(totalKills, totalPoints);
    const rankUp = nextRankInfo.rank.index > prevRank.index;

    revision += 1;
    notify();
    const snapshot = buildSnapshot();
    return Object.freeze({
      ok: true,
      kill: deepFreeze({ ...killRecord }),
      rank: nextRankInfo.rank,
      rankUp,
      unlockedMedals: Object.freeze(unlockedMedalsNow),
      snapshot,
    });
  }

  function recordAceMilestone(id) {
    const key = normalizeKey(id);
    if (!key) {
      return fail('invalid_milestone', 'Milestone id must be a safe key.');
    }
    if (milestones.has(key)) {
      const existing = milestones.get(key);
      return Object.freeze({
        ok: true,
        id: key,
        alreadyRecorded: true,
        medal: ACE_MEDAL_MAP.get(key) ?? null,
        recordedAtMs: existing.recordedAtMs,
        snapshot: buildSnapshot(),
      });
    }
    if (milestones.size >= SQUADRON_LIMITS.maxMilestones) {
      return fail('milestone_cap_reached', `Milestone log is capped at ${SQUADRON_LIMITS.maxMilestones}.`);
    }

    const catalogMedal = ACE_MEDAL_MAP.get(key) ?? null;
    milestones.set(key, {
      id: key,
      label: catalogMedal ? catalogMedal.label : key,
      recordedAtMs: nowMs,
      isCatalogMedal: catalogMedal !== null,
    });

    const unlockedMedalsNow = [];
    if (catalogMedal) {
      const got = unlockMedal(key, nowMs);
      if (got) unlockedMedalsNow.push(got);
    }
    unlockedMedalsNow.push(...evaluateMedals(nowMs));

    revision += 1;
    notify();
    const snapshot = buildSnapshot();
    return Object.freeze({
      ok: true,
      id: key,
      alreadyRecorded: false,
      medal: catalogMedal,
      unlockedMedals: Object.freeze(unlockedMedalsNow),
      snapshot,
    });
  }

  function tick(nextNowMs) {
    if (typeof nextNowMs !== 'number' || !Number.isFinite(nextNowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite timestamp.');
    }
    const effectiveNow = Math.max(nowMs, nextNowMs);
    const dtMs = effectiveNow - nowMs;
    nowMs = effectiveNow;
    if (dtMs > 0) {
      sortieElapsedMs += dtMs;
    }

    let streakExpired = false;
    if (streak > 0 && lastKillAtMs !== null && nowMs - lastKillAtMs >= streakTimeoutMs) {
      streak = 0;
      streakExpired = true;
    }

    if (dtMs > 0 || streakExpired) {
      revision += 1;
      notify();
    }
    const snapshot = buildSnapshot();
    return Object.freeze({
      ok: true,
      nowMs,
      dtMs,
      streakExpired,
      snapshot,
    });
  }

  function getSnapshot(overrideNowMs) {
    return buildSnapshot(overrideNowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (subscribers.size >= SQUADRON_LIMITS.maxSubscribers && !subscribers.has(fn)) {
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
    tracker.reset();
    ingestInitialPackets(tracker, safeOpts.initialPackets);
    nowMs = readClock();
    faction = initialFaction;
    squadronName = initialCustomName || SQUADRON_FACTION_PROFILES[initialFaction].defaultSquadronName;
    callsign = initialCustomCallsign || SQUADRON_FACTION_PROFILES[initialFaction].defaultCallsign;
    activeZone = initialCustomZone || SQUADRON_FACTION_PROFILES[initialFaction].hqZone;
    formation = initialFormation;
    formationsFlown = new Set([initialFormation]);
    wingmen = new Map();
    sortieElapsedMs = 0;
    totalKills = 0;
    sortieKills = 0;
    streak = 0;
    bestStreak = 0;
    lastKillAtMs = null;
    totalPoints = 0;
    killsByClass = new Map();
    killsByTier = new Map();
    for (let tier = SQUADRON_LIMITS.minKillTier; tier <= SQUADRON_LIMITS.maxKillTier; tier += 1) {
      killsByTier.set(String(tier), 0);
    }
    recentKills = [];
    unlockedMedals = new Map();
    milestones = new Map();
    nextKillSeq = 1;
    revision += 1;
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    setSquadronFaction,
    addWingman,
    removeWingman,
    setFormation,
    recordSortieKill,
    recordAceMilestone,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

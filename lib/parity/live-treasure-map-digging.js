// Live Treasure Maps, Decryption & Guardian Chest runtime.
// Pure, zero-host-path ESM (no node:* imports, no Buffer, no DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.WAYP)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS WAYP schema)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)

import { OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import { PARITY_OBJECT_TAGS } from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const TREASURE_WAYP_TAG = OBJECT_TAGS.WAYP;
export const TREASURE_WAYP_SCHEMA_REGISTERED =
  Object.hasOwn(EXT_OBJECT_SCHEMAS, TREASURE_WAYP_TAG)
  && PARITY_OBJECT_TAGS.includes(TREASURE_WAYP_TAG);

export const TREASURE_MAP_STATES = Object.freeze([
  'encrypted',
  'decoded',
  'searching',
  'dug',
  'guarded',
  'unlocked',
  'looted',
]);

export const TREASURE_MAP_TIERS = Object.freeze(['low', 'medium', 'high', 'elite']);

export const TREASURE_MAP_LIMITS = Object.freeze({
  defaultMaxMaps: 32,
  maxAllowedMaps: 128,
  defaultMaxGuardiansPerWave: 6,
  maxGuardiansPerMap: 12,
  maxLootPerMap: 16,
  defaultMaxSubscribers: 64,
  maxAllowedSubscribers: 256,
  defaultMaxEventLog: 64,
  maxAllowedEventLog: 256,
  maxStateHistory: 16,
  maxStringLength: 96,
  defaultDigRadius: 15,
  minDigRadius: 1,
  maxDigRadius: 100,
  maxCoordAbs: 16384,
  defaultDecryptDurationMs: 0,
  defaultSpawnDelayMs: 0,
  maxDurationMs: 86_400_000,
});

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const PLANET_NAME_RE = /^[a-z0-9_]{1,32}$/i;
const CARDINAL_POINTS = Object.freeze(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
const RAD_TO_DEG = 180 / Math.PI;
const TIER_SET = new Set(TREASURE_MAP_TIERS);

const STATE_WAYPOINT_COLOR = Object.freeze({
  encrypted: 'blue',
  decoded: 'yellow',
  searching: 'yellow',
  dug: 'orange',
  guarded: 'orange',
  unlocked: 'green',
  looted: 'white',
});

const TIER_PROFILES = Object.freeze({
  low: Object.freeze({
    waves: Object.freeze([2]),
    minCredits: 350,
    maxCredits: 650,
    lootCount: 2,
    baseLevel: 15,
    baseHp: 1200,
    archetypes: Object.freeze([
      Object.freeze({ kind: 'tusken_raider', label: 'Tusken Raider' }),
      Object.freeze({ kind: 'jawa_scavenger', label: 'Jawa Scavenger' }),
      Object.freeze({ kind: 'pirate_thug', label: 'Pirate Thug' }),
    ]),
    lootPool: Object.freeze([
      Object.freeze({ itemId: 'refined_alloy_crate', name: 'Refined Alloy Crate', rarity: 'common', qty: 1 }),
      Object.freeze({ itemId: 'krayt_pearl_fragment', name: 'Krayt Pearl Fragment', rarity: 'uncommon', qty: 1 }),
      Object.freeze({ itemId: 'old_republic_coin', name: 'Old Republic Coin', rarity: 'common', qty: 3 }),
      Object.freeze({ itemId: 'datapad_cipher_shard', name: 'Datapad Cipher Shard', rarity: 'uncommon', qty: 1 }),
    ]),
  }),
  medium: Object.freeze({
    waves: Object.freeze([3]),
    minCredits: 1200,
    maxCredits: 2000,
    lootCount: 3,
    baseLevel: 38,
    baseHp: 3400,
    archetypes: Object.freeze([
      Object.freeze({ kind: 'black_sun_henchman', label: 'Black Sun Henchman' }),
      Object.freeze({ kind: 'krayt_cultist', label: 'Krayt Cultist' }),
      Object.freeze({ kind: 'valarian_enforcer', label: 'Valarian Enforcer' }),
    ]),
    lootPool: Object.freeze([
      Object.freeze({ itemId: 'armor_weave_segment', name: 'Armor Weave Segment', rarity: 'uncommon', qty: 1 }),
      Object.freeze({ itemId: 'power_crystal_core', name: 'Power Crystal Core', rarity: 'rare', qty: 1 }),
      Object.freeze({ itemId: 'bounty_dossier', name: 'Encrypted Bounty Dossier', rarity: 'uncommon', qty: 1 }),
      Object.freeze({ itemId: 'spice_ledger', name: 'Smuggler Spice Ledger', rarity: 'uncommon', qty: 2 }),
      Object.freeze({ itemId: 'tuned_barrel_kit', name: 'Tuned Barrel Kit', rarity: 'rare', qty: 1 }),
    ]),
  }),
  high: Object.freeze({
    waves: Object.freeze([3, 2]),
    minCredits: 3500,
    maxCredits: 5500,
    lootCount: 4,
    baseLevel: 65,
    baseHp: 8500,
    archetypes: Object.freeze([
      Object.freeze({ kind: 'black_sun_enforcer', label: 'Black Sun Enforcer' }),
      Object.freeze({ kind: 'nightsister_sentinel', label: 'Nightsister Sentinel' }),
      Object.freeze({ kind: 'bounty_hunter_veteran', label: 'Veteran Bounty Hunter' }),
    ]),
    lootPool: Object.freeze([
      Object.freeze({ itemId: 'flawless_krayt_tissue', name: 'Flawless Krayt Tissue', rarity: 'rare', qty: 1 }),
      Object.freeze({ itemId: 'mandalorian_plating', name: 'Mandalorian Armor Plating', rarity: 'rare', qty: 1 }),
      Object.freeze({ itemId: 'holocron_fragment', name: 'Cracked Holocron Fragment', rarity: 'exceptional', qty: 1 }),
      Object.freeze({ itemId: 'masterwork_scope', name: 'Masterwork Targeting Scope', rarity: 'rare', qty: 1 }),
      Object.freeze({ itemId: 'rare_mineral_sample', name: 'Rare Mineral Cache', rarity: 'uncommon', qty: 2 }),
    ]),
  }),
  elite: Object.freeze({
    waves: Object.freeze([3, 3]),
    minCredits: 8000,
    maxCredits: 12000,
    lootCount: 5,
    baseLevel: 88,
    baseHp: 16500,
    archetypes: Object.freeze([
      Object.freeze({ kind: 'black_sun_assassin', label: 'Black Sun Assassin' }),
      Object.freeze({ kind: 'nightsister_elder', label: 'Nightsister Elder' }),
      Object.freeze({ kind: 'dark_jedi_adept', label: 'Dark Jedi Adept' }),
    ]),
    lootPool: Object.freeze([
      Object.freeze({ itemId: 'premium_krayt_pearl', name: 'Premium Krayt Pearl', rarity: 'exceptional', qty: 1 }),
      Object.freeze({ itemId: 'ancient_sith_relic', name: 'Ancient Sith Relic', rarity: 'exceptional', qty: 1 }),
      Object.freeze({ itemId: 'prototype_shield_gen', name: 'Prototype Shield Generator', rarity: 'rare', qty: 1 }),
      Object.freeze({ itemId: 'beskar_ingot', name: 'Refined Beskar Ingot', rarity: 'exceptional', qty: 1 }),
      Object.freeze({ itemId: 'exotic_color_crystal', name: 'Exotic Lightsaber Crystal', rarity: 'exceptional', qty: 1 }),
      Object.freeze({ itemId: 'command_override_chip', name: 'Command Override Chip', rarity: 'rare', qty: 1 }),
    ]),
  }),
});

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return (
    FORBIDDEN_KEYS.has(value)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !isForbiddenKey(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function clampFloat(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(value, max));
}

function sanitizeText(value, maxLen = TREASURE_MAP_LIMITS.maxStringLength, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizePlanet(value) {
  if (typeof value !== 'string' || isForbiddenKey(value)) return null;
  const trimmed = value.trim().toLowerCase();
  if (!PLANET_NAME_RE.test(trimmed) || isForbiddenKey(trimmed)) return null;
  return trimmed;
}

function normalizeCoords(input, coordLimit = TREASURE_MAP_LIMITS.maxCoordAbs) {
  if (!isPlainObject(input)) return null;
  const { x, y = 0, z } = input;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  if (Math.abs(x) > coordLimit || Math.abs(y) > coordLimit || Math.abs(z) > coordLimit) return null;
  return Object.freeze({
    x: normalizeZero(x),
    y: normalizeZero(y),
    z: normalizeZero(z),
  });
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

// Deterministic FNV-1a 32-bit hash for seed mixing (zero Math.random).
function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Deterministic Mulberry32 PRNG returning [0, 1).
function createDeterministicRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pushBounded(list, item, maxLen) {
  list.push(item);
  if (list.length > maxLen) {
    list.splice(0, list.length - maxLen);
  }
}

export function computeBearingAndDistance(fromPos, toPos, digRadius = TREASURE_MAP_LIMITS.defaultDigRadius) {
  if (!isPlainObject(fromPos) || !isPlainObject(toPos)) return null;
  if (
    !isFiniteNumber(fromPos.x)
    || !isFiniteNumber(fromPos.z)
    || !isFiniteNumber(toPos.x)
    || !isFiniteNumber(toPos.z)
  ) {
    return null;
  }
  const fy = fromPos.y === undefined ? 0 : fromPos.y;
  const ty = toPos.y === undefined ? 0 : toPos.y;
  if (!isFiniteNumber(fy) || !isFiniteNumber(ty)) return null;

  const radius = isFiniteNumber(digRadius) && digRadius > 0
    ? digRadius
    : TREASURE_MAP_LIMITS.defaultDigRadius;

  const dx = normalizeZero(toPos.x - fromPos.x);
  const dy = normalizeZero(ty - fy);
  const dz = normalizeZero(toPos.z - fromPos.z);
  const distance2D = normalizeZero(Math.hypot(dx, dz));
  const distance3D = normalizeZero(Math.hypot(dx, dy, dz));

  // SWG compass convention: 0 = North (+Z), 90 = East (+X), 180 = South (-Z), 270 = West (-X).
  let bearingDeg = 0;
  if (distance2D > 0) {
    bearingDeg = Math.atan2(dx, dz) * RAD_TO_DEG;
    if (bearingDeg < 0) bearingDeg += 360;
    if (bearingDeg >= 360) bearingDeg = 0;
  }
  const cardinalIndex = Math.round(bearingDeg / 45) % 8;
  const cardinal = CARDINAL_POINTS[cardinalIndex];
  const fromPlanet = fromPos.planetName !== undefined ? normalizePlanet(fromPos.planetName) : null;
  const toPlanet = toPos.planetName !== undefined ? normalizePlanet(toPos.planetName) : null;
  const samePlanet = fromPlanet && toPlanet ? fromPlanet === toPlanet : true;

  return Object.freeze({
    deltaX: dx,
    deltaY: dy,
    deltaZ: dz,
    distance2D,
    distance3D,
    bearingDeg: normalizeZero(bearingDeg),
    cardinal,
    digRadius: radius,
    samePlanet,
    inRange: samePlanet && distance2D <= radius,
  });
}

function buildWaypointDescriptor(map) {
  const active =
    map.state === 'decoded'
    || map.state === 'searching'
    || map.state === 'dug'
    || map.state === 'guarded'
    || map.state === 'unlocked';
  const color = STATE_WAYPOINT_COLOR[map.state] ?? 'blue';
  return Object.freeze({
    wireTag: TREASURE_WAYP_TAG,
    tagName: 'WAYP',
    schemaRegistered: TREASURE_WAYP_SCHEMA_REGISTERED,
    location: Object.freeze({ x: map.coords.x, y: map.coords.y, z: map.coords.z }),
    cell: '0',
    planetName: map.planetName,
    regionName: map.regionName,
    name: map.title,
    waypointActive: active,
    waypointVisible: map.state !== 'looted',
    waypointColor: color,
  });
}

function buildDeterministicWaves(mapId, tier, coords, seed, customGuardians) {
  if (Array.isArray(customGuardians)) {
    const cleaned = [];
    const seenIds = new Set();
    for (let i = 0; i < customGuardians.length && cleaned.length < TREASURE_MAP_LIMITS.maxGuardiansPerMap; i += 1) {
      const entry = customGuardians[i];
      if (!isPlainObject(entry)) continue;
      const gId = isSafeKey(entry.id) ? entry.id : `g_${mapId}_w1_${i + 1}`;
      if (seenIds.has(gId)) continue;
      seenIds.add(gId);
      const wave = clampInt(entry.wave, 1, 1, 4);
      const level = clampInt(entry.level, TIER_PROFILES[tier].baseLevel, 1, 120);
      const maxHp = clampInt(entry.maxHp, TIER_PROFILES[tier].baseHp, 1, 10_000_000);
      const offsetX = isFiniteNumber(entry.offsetX) ? entry.offsetX : (i % 2 === 0 ? 4 : -4);
      const offsetZ = isFiniteNumber(entry.offsetZ) ? entry.offsetZ : (Math.floor(i / 2) * 3);
      cleaned.push({
        id: gId,
        wave,
        kind: sanitizeText(entry.kind, 48, 'guardian'),
        name: sanitizeText(entry.name, 64, 'Treasure Guardian'),
        level,
        maxHp,
        hp: maxHp,
        defeated: false,
        defeatedAtMs: null,
        spawned: false,
        position: {
          x: normalizeZero(coords.x + offsetX),
          y: coords.y,
          z: normalizeZero(coords.z + offsetZ),
        },
      });
    }
    if (cleaned.length === 0) return [];
    const waveMap = new Map();
    for (const g of cleaned) {
      if (!waveMap.has(g.wave)) waveMap.set(g.wave, []);
      waveMap.get(g.wave).push(g);
    }
    const orderedWaves = [...waveMap.keys()].sort((a, b) => a - b);
    return orderedWaves.map((w, idx) =>
      waveMap.get(w).map((g) => ({ ...g, wave: idx + 1 })),
    );
  }

  const profile = TIER_PROFILES[tier];
  const rng = createDeterministicRng(seed);
  const waves = [];
  let seq = 0;

  for (let w = 0; w < profile.waves.length; w += 1) {
    const count = Math.min(profile.waves[w], TREASURE_MAP_LIMITS.defaultMaxGuardiansPerWave);
    const waveList = [];
    for (let i = 0; i < count; i += 1) {
      seq += 1;
      const archetype = profile.archetypes[Math.floor(rng() * profile.archetypes.length)];
      const angle = (i / Math.max(1, count)) * Math.PI * 2;
      const dist = 4 + Math.round(rng() * 5);
      const level = profile.baseLevel + w * 4 + Math.floor(rng() * 5);
      const maxHp = Math.round(profile.baseHp * (1 + w * 0.2 + rng() * 0.15));
      waveList.push({
        id: `${mapId}_w${w + 1}_g${seq}`,
        wave: w + 1,
        kind: archetype.kind,
        name: archetype.label,
        level,
        maxHp,
        hp: maxHp,
        defeated: false,
        defeatedAtMs: null,
        spawned: false,
        position: {
          x: normalizeZero(coords.x + Math.round(Math.cos(angle) * dist * 100) / 100),
          y: coords.y,
          z: normalizeZero(coords.z + Math.round(Math.sin(angle) * dist * 100) / 100),
        },
      });
    }
    waves.push(waveList);
  }
  return waves;
}

function buildDeterministicLoot(mapId, tier, seed, customLoot, customCredits) {
  const profile = TIER_PROFILES[tier];
  const rng = createDeterministicRng((seed ^ 0xa5a5a5a5) >>> 0);
  const credits = isFiniteNumber(customCredits) && customCredits >= 0
    ? Math.min(Math.trunc(customCredits), Number.MAX_SAFE_INTEGER)
    : Math.round(profile.minCredits + rng() * (profile.maxCredits - profile.minCredits));

  if (Array.isArray(customLoot) && customLoot.length > 0) {
    const out = [];
    const seenIds = new Set();
    for (let i = 0; i < customLoot.length && out.length < TREASURE_MAP_LIMITS.maxLootPerMap; i += 1) {
      const entry = customLoot[i];
      if (!isPlainObject(entry)) continue;
      const lootId = isSafeKey(entry.id) ? entry.id : `loot_${mapId}_${i + 1}`;
      if (seenIds.has(lootId)) continue;
      seenIds.add(lootId);
      out.push({
        id: lootId,
        itemId: sanitizeText(entry.itemId, 64, lootId),
        name: sanitizeText(entry.name, 64, 'Recovered Relic'),
        rarity: sanitizeText(entry.rarity, 24, 'common'),
        qty: clampInt(entry.qty, 1, 1, 999),
        claimed: false,
      });
    }
    return { credits, items: out };
  }

  const pool = [...profile.lootPool];
  const items = [];
  const count = Math.min(profile.lootCount, pool.length, TREASURE_MAP_LIMITS.maxLootPerMap);
  for (let i = 0; i < count; i += 1) {
    const pickIndex = Math.floor(rng() * pool.length);
    const [picked] = pool.splice(pickIndex, 1);
    items.push({
      id: `${mapId}_loot_${i + 1}`,
      itemId: picked.itemId,
      name: picked.name,
      rarity: picked.rarity,
      qty: picked.qty,
      claimed: false,
    });
  }
  return { credits, items };
}

export function createTreasureMapDiggingRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxMaps = clampInt(
    options.maxMaps,
    TREASURE_MAP_LIMITS.defaultMaxMaps,
    1,
    TREASURE_MAP_LIMITS.maxAllowedMaps,
  );
  const maxSubscribers = clampInt(
    options.maxSubscribers,
    TREASURE_MAP_LIMITS.defaultMaxSubscribers,
    1,
    TREASURE_MAP_LIMITS.maxAllowedSubscribers,
  );
  const maxEventLog = clampInt(
    options.maxEventLog,
    TREASURE_MAP_LIMITS.defaultMaxEventLog,
    4,
    TREASURE_MAP_LIMITS.maxAllowedEventLog,
  );
  const coordLimit = clampFloat(
    options.maxCoordAbs,
    TREASURE_MAP_LIMITS.maxCoordAbs,
    64,
    100_000,
  );
  const requireSamePlanet = options.requireSamePlanet !== false;
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.nowMs)
    ? options.nowMs
    : clockFn && isFiniteNumber(clockFn())
      ? clockFn()
      : 0;

  let clockMs = initialNowMs;
  let seq = 0;
  let selectedMapId = null;
  let playerPos = {
    planetName: normalizePlanet(options.initialPlanet) ?? 'tatooine',
    x: 0,
    y: 0,
    z: 0,
    headingDeg: 0,
  };
  let maps = new Map();
  let eventLog = [];
  let stats = {
    totalMapsAdded: 0,
    totalDecrypted: 0,
    totalDug: 0,
    totalGuardiansDefeated: 0,
    totalLootedChests: 0,
    totalCreditsEarned: 0,
    rejectedOps: 0,
  };
  const subscribers = new Set();

  function readClock(explicitNow) {
    if (explicitNow !== undefined) {
      if (!isFiniteNumber(explicitNow)) return clockMs;
      if (explicitNow > clockMs) clockMs = explicitNow;
      return clockMs;
    }
    if (clockFn) {
      const val = clockFn();
      if (isFiniteNumber(val) && val > clockMs) {
        clockMs = val;
      }
    }
    return clockMs;
  }

  function recordEvent(kind, mapId, detail = '') {
    seq += 1;
    pushBounded(
      eventLog,
      {
        seq,
        atMs: clockMs,
        kind,
        mapId: mapId ?? null,
        detail: sanitizeText(detail, 120),
      },
      maxEventLog,
    );
  }

  function reject(reason, mapId = null) {
    stats.rejectedOps += 1;
    recordEvent('rejected', mapId, reason);
    return Object.freeze({ ok: false, reason });
  }

  function transitionState(map, nextState) {
    if (map.state === nextState) return;
    map.state = nextState;
    pushBounded(
      map.stateHistory,
      { state: nextState, atMs: clockMs },
      TREASURE_MAP_LIMITS.maxStateHistory,
    );
  }

  function spawnWave(map, waveNumber) {
    const wave = map.waves[waveNumber - 1];
    if (!wave) return false;
    map.currentWave = waveNumber;
    for (let i = 0; i < wave.length; i += 1) {
      wave[i].spawned = true;
    }
    return true;
  }

  function snapshotMap(map) {
    const radar = computeBearingAndDistance(
      playerPos,
      { x: map.coords.x, y: map.coords.y, z: map.coords.z, planetName: map.planetName },
      map.digRadius,
    );
    const activeGuardians = [];
    const allGuardians = [];
    for (let w = 0; w < map.waves.length; w += 1) {
      const waveList = map.waves[w];
      for (let i = 0; i < waveList.length; i += 1) {
        const g = waveList[i];
        const gSnap = {
          id: g.id,
          wave: g.wave,
          kind: g.kind,
          name: g.name,
          level: g.level,
          hp: g.hp,
          maxHp: g.maxHp,
          spawned: g.spawned,
          defeated: g.defeated,
          defeatedAtMs: g.defeatedAtMs,
          position: { x: g.position.x, y: g.position.y, z: g.position.z },
        };
        allGuardians.push(gSnap);
        if (g.spawned) activeGuardians.push(gSnap);
      }
    }
    const livingSpawned = activeGuardians.filter((g) => !g.defeated).length;
    const allDefeated =
      allGuardians.length === 0
      || (map.currentWave >= map.waves.length && allGuardians.every((g) => g.defeated));

    const decryptRemainingMs =
      map.decryptEndsAtMs !== null ? Math.max(0, map.decryptEndsAtMs - clockMs) : 0;
    const spawnRemainingMs =
      map.spawnAtMs !== null ? Math.max(0, map.spawnAtMs - clockMs) : 0;

    return {
      id: map.id,
      title: map.title,
      tier: map.tier,
      planetName: map.planetName,
      regionName: map.regionName,
      seed: map.seed,
      state: map.state,
      stateHistory: map.stateHistory.map((h) => ({ state: h.state, atMs: h.atMs })),
      coords: { x: map.coords.x, y: map.coords.y, z: map.coords.z },
      digRadius: map.digRadius,
      radar,
      waypoint: buildWaypointDescriptor(map),
      decrypt: {
        durationMs: map.decryptDurationMs,
        startedAtMs: map.decryptStartedAtMs,
        endsAtMs: map.decryptEndsAtMs,
        remainingMs: decryptRemainingMs,
        inProgress: map.state === 'encrypted' && map.decryptEndsAtMs !== null,
      },
      spawnDelayMs: map.spawnDelayMs,
      spawnRemainingMs,
      currentWave: map.currentWave,
      totalWaves: map.waves.length,
      livingGuardians: livingSpawned,
      allGuardiansDefeated: allDefeated,
      guardians: activeGuardians,
      totalGuardians: allGuardians.length,
      loot: map.loot.map((l) => ({
        id: l.id,
        itemId: l.itemId,
        name: l.name,
        rarity: l.rarity,
        qty: l.qty,
        claimed: l.claimed,
      })),
      credits: map.credits,
      looted: map.state === 'looted',
      timers: {
        addedAtMs: map.addedAtMs,
        decodedAtMs: map.decodedAtMs,
        dugAtMs: map.dugAtMs,
        unlockedAtMs: map.unlockedAtMs,
        lootedAtMs: map.lootedAtMs,
      },
    };
  }

  function getSnapshot(explicitNowMs) {
    if (explicitNowMs !== undefined && isFiniteNumber(explicitNowMs)) {
      readClock(explicitNowMs);
    }
    const mapSnapshots = [];
    let selectedSnap = null;
    for (const map of maps.values()) {
      const snap = snapshotMap(map);
      mapSnapshots.push(snap);
      if (map.id === selectedMapId) selectedSnap = snap;
    }

    return deepFreeze({
      nowMs: clockMs,
      seq,
      wayp: {
        tag: TREASURE_WAYP_TAG,
        registered: TREASURE_WAYP_SCHEMA_REGISTERED,
      },
      player: {
        planetName: playerPos.planetName,
        x: playerPos.x,
        y: playerPos.y,
        z: playerPos.z,
        headingDeg: playerPos.headingDeg,
      },
      selectedMapId,
      selectedMap: selectedSnap,
      radar: selectedSnap ? selectedSnap.radar : null,
      guardians: selectedSnap ? selectedSnap.guardians : [],
      loot: selectedSnap ? selectedSnap.loot : [],
      maps: mapSnapshots,
      stats: { ...stats },
      eventLog: eventLog.map((e) => ({ ...e })),
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime updates continue.
      }
    }
  }

  function addMap(m) {
    readClock();
    if (!isPlainObject(m)) return reject('invalid_map');
    const id = m.id ?? m.mapId;
    if (!isSafeKey(id)) return reject('invalid_map_id');
    if (maps.has(id)) return reject('duplicate_map', id);
    if (maps.size >= maxMaps) return reject('capacity_reached', id);

    const planetName = normalizePlanet(m.planetName ?? m.planet ?? 'tatooine');
    if (!planetName) return reject('invalid_planet', id);

    const coords = normalizeCoords(m.coords ?? m.location, coordLimit);
    if (!coords) return reject('invalid_coordinates', id);

    const rawTier = typeof m.tier === 'string' ? m.tier.trim().toLowerCase() : 'medium';
    if (!TIER_SET.has(rawTier)) return reject('invalid_tier', id);
    const tier = rawTier;

    const digRadius = m.digRadius === undefined
      ? TREASURE_MAP_LIMITS.defaultDigRadius
      : m.digRadius;
    if (!isFiniteNumber(digRadius) || digRadius < TREASURE_MAP_LIMITS.minDigRadius || digRadius > TREASURE_MAP_LIMITS.maxDigRadius) {
      return reject('invalid_dig_radius', id);
    }

    const decryptDurationMs = m.decryptDurationMs === undefined
      ? TREASURE_MAP_LIMITS.defaultDecryptDurationMs
      : m.decryptDurationMs;
    if (!isFiniteNumber(decryptDurationMs) || decryptDurationMs < 0 || decryptDurationMs > TREASURE_MAP_LIMITS.maxDurationMs) {
      return reject('invalid_decrypt_duration', id);
    }

    const spawnDelayMs = m.spawnDelayMs === undefined
      ? TREASURE_MAP_LIMITS.defaultSpawnDelayMs
      : m.spawnDelayMs;
    if (!isFiniteNumber(spawnDelayMs) || spawnDelayMs < 0 || spawnDelayMs > TREASURE_MAP_LIMITS.maxDurationMs) {
      return reject('invalid_spawn_delay', id);
    }

    const seed = isFiniteNumber(m.seed)
      ? (Math.trunc(m.seed) >>> 0)
      : hashString(`${id}:${planetName}:${tier}:${coords.x}:${coords.z}`);

    const initialState = m.encrypted === false ? 'decoded' : 'encrypted';
    const waves = buildDeterministicWaves(id, tier, coords, seed, m.guardians);
    const { credits, items } = buildDeterministicLoot(
      id,
      tier,
      seed,
      m.lootTable ?? m.loot,
      m.credits,
    );

    const map = {
      id,
      title: sanitizeText(m.title ?? m.name, TREASURE_MAP_LIMITS.maxStringLength, `Treasure Map (${tier})`),
      tier,
      planetName,
      regionName: sanitizeText(m.regionName ?? m.region, 64, planetName),
      seed,
      coords,
      digRadius,
      state: initialState,
      stateHistory: [{ state: initialState, atMs: clockMs }],
      decryptDurationMs,
      decryptStartedAtMs: null,
      decryptEndsAtMs: null,
      spawnDelayMs,
      spawnAtMs: null,
      waves,
      currentWave: 0,
      loot: items,
      credits,
      addedAtMs: clockMs,
      decodedAtMs: initialState === 'decoded' ? clockMs : null,
      dugAtMs: null,
      unlockedAtMs: null,
      lootedAtMs: null,
    };

    maps.set(id, map);
    stats.totalMapsAdded += 1;
    if (selectedMapId === null) {
      selectedMapId = id;
    }
    recordEvent('map_added', id, map.title);
    notify();
    return deepFreeze({ ok: true, map: snapshotMap(map) });
  }

  function decryptMap(mapId) {
    readClock();
    if (!isSafeKey(mapId)) return reject('invalid_map_id');
    const map = maps.get(mapId);
    if (!map) return reject('map_not_found', mapId);
    if (map.state !== 'encrypted') return reject('invalid_state', mapId);

    map.decryptStartedAtMs = clockMs;
    if (map.decryptDurationMs === 0) {
      map.decryptEndsAtMs = clockMs;
      map.decodedAtMs = clockMs;
      transitionState(map, 'decoded');
      stats.totalDecrypted += 1;
      recordEvent('map_decrypted', mapId, map.title);
      notify();
      return deepFreeze({ ok: true, pending: false, map: snapshotMap(map) });
    }

    map.decryptEndsAtMs = clockMs + map.decryptDurationMs;
    recordEvent('decrypt_started', mapId, `${map.decryptDurationMs}ms`);
    notify();
    return deepFreeze({ ok: true, pending: true, map: snapshotMap(map) });
  }

  function selectMap(mapId) {
    readClock();
    if (!isSafeKey(mapId)) return reject('invalid_map_id');
    const map = maps.get(mapId);
    if (!map) return reject('map_not_found', mapId);

    selectedMapId = idOrNull(mapId);
    if (map.state === 'decoded') {
      transitionState(map, 'searching');
      recordEvent('map_searching', mapId, map.title);
    } else {
      recordEvent('map_selected', mapId, map.title);
    }
    notify();
    return deepFreeze({ ok: true, map: snapshotMap(map) });
  }

  function idOrNull(v) {
    return isSafeKey(v) ? v : null;
  }

  function updatePlayerPosition(pos) {
    readClock();
    if (!isPlainObject(pos)) return reject('invalid_position');
    const coords = normalizeCoords(pos, coordLimit);
    if (!coords) return reject('invalid_coordinates');

    let planetName = playerPos.planetName;
    if (pos.planetName !== undefined || pos.planet !== undefined) {
      const normalized = normalizePlanet(pos.planetName ?? pos.planet);
      if (!normalized) return reject('invalid_planet');
      planetName = normalized;
    }

    let headingDeg = playerPos.headingDeg;
    if (pos.headingDeg !== undefined) {
      if (!isFiniteNumber(pos.headingDeg)) return reject('invalid_heading');
      headingDeg = ((pos.headingDeg % 360) + 360) % 360;
    }

    playerPos = {
      planetName,
      x: coords.x,
      y: coords.y,
      z: coords.z,
      headingDeg: normalizeZero(headingDeg),
    };

    const selected = selectedMapId ? maps.get(selectedMapId) : null;
    if (selected && selected.state === 'decoded') {
      transitionState(selected, 'searching');
      recordEvent('map_searching', selected.id, selected.planetName);
    } else {
      recordEvent('player_moved', selectedMapId, `${planetName} (${coords.x}, ${coords.z})`);
    }
    notify();
    return deepFreeze({
      ok: true,
      player: { ...playerPos },
      radar: selected ? snapshotMap(selected).radar : null,
    });
  }

  function digChest(mapId) {
    readClock();
    if (!isSafeKey(mapId)) return reject('invalid_map_id');
    const map = maps.get(mapId);
    if (!map) return reject('map_not_found', mapId);
    if (map.state !== 'searching') return reject('invalid_state', mapId);

    const radar = computeBearingAndDistance(
      playerPos,
      { x: map.coords.x, y: map.coords.y, z: map.coords.z, planetName: map.planetName },
      map.digRadius,
    );
    if (requireSamePlanet && playerPos.planetName !== map.planetName) {
      return reject('wrong_planet', mapId);
    }
    if (!radar || radar.distance2D > map.digRadius) {
      return reject('out_of_range', mapId);
    }

    map.dugAtMs = clockMs;
    stats.totalDug += 1;
    transitionState(map, 'dug');
    recordEvent('chest_dug', mapId, map.title);

    if (map.waves.length === 0) {
      map.unlockedAtMs = clockMs;
      transitionState(map, 'unlocked');
      recordEvent('chest_unlocked', mapId, 'No guardians');
    } else if (map.spawnDelayMs === 0) {
      spawnWave(map, 1);
      transitionState(map, 'guarded');
      recordEvent('guardians_spawned', mapId, `wave 1/${map.waves.length}`);
    } else {
      map.spawnAtMs = clockMs + map.spawnDelayMs;
    }

    notify();
    return deepFreeze({ ok: true, map: snapshotMap(map) });
  }

  function recordGuardianDefeated(mapId, guardianId) {
    readClock();
    if (!isSafeKey(mapId)) return reject('invalid_map_id');
    if (!isSafeKey(guardianId)) return reject('invalid_guardian_id', mapId);
    const map = maps.get(mapId);
    if (!map) return reject('map_not_found', mapId);
    if (map.state !== 'guarded') return reject('invalid_state', mapId);

    const currentWaveList = map.waves[map.currentWave - 1];
    if (!currentWaveList) return reject('invalid_wave', mapId);

    const guardian = currentWaveList.find((g) => g.id === guardianId && g.spawned);
    if (!guardian) return reject('guardian_not_found', mapId);
    if (guardian.defeated) return reject('already_defeated', mapId);

    guardian.defeated = true;
    guardian.hp = 0;
    guardian.defeatedAtMs = clockMs;
    stats.totalGuardiansDefeated += 1;
    recordEvent('guardian_defeated', mapId, guardian.name);

    const waveCleared = currentWaveList.every((g) => g.defeated);
    let waveSpawned = null;
    if (waveCleared) {
      if (map.currentWave < map.waves.length) {
        const nextWave = map.currentWave + 1;
        spawnWave(map, nextWave);
        waveSpawned = nextWave;
        recordEvent('guardians_spawned', mapId, `wave ${nextWave}/${map.waves.length}`);
      } else {
        map.unlockedAtMs = clockMs;
        transitionState(map, 'unlocked');
        recordEvent('chest_unlocked', mapId, 'All waves defeated');
      }
    }

    notify();
    return deepFreeze({
      ok: true,
      waveCleared,
      waveSpawned,
      map: snapshotMap(map),
    });
  }

  function lootChest(mapId) {
    readClock();
    if (!isSafeKey(mapId)) return reject('invalid_map_id');
    const map = maps.get(mapId);
    if (!map) return reject('map_not_found', mapId);
    if (map.state !== 'unlocked') return reject('invalid_state', mapId);

    for (let i = 0; i < map.loot.length; i += 1) {
      map.loot[i].claimed = true;
    }
    map.lootedAtMs = clockMs;
    stats.totalLootedChests += 1;
    const nextCredits = stats.totalCreditsEarned + map.credits;
    stats.totalCreditsEarned = Number.isSafeInteger(nextCredits)
      ? nextCredits
      : Number.MAX_SAFE_INTEGER;
    transitionState(map, 'looted');
    recordEvent('chest_looted', mapId, `${map.credits}cr / ${map.loot.length} items`);
    notify();

    return deepFreeze({
      ok: true,
      credits: map.credits,
      loot: map.loot.map((l) => ({ ...l })),
      map: snapshotMap(map),
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) return reject('invalid_time');
    const cappedNowMs = Math.min(nowMs, Number.MAX_SAFE_INTEGER);
    if (cappedNowMs > clockMs) clockMs = cappedNowMs;

    let changed = false;
    for (const map of maps.values()) {
      if (
        map.state === 'encrypted'
        && map.decryptEndsAtMs !== null
        && clockMs >= map.decryptEndsAtMs
      ) {
        map.decodedAtMs = clockMs;
        transitionState(map, 'decoded');
        stats.totalDecrypted += 1;
        recordEvent('map_decrypted', map.id, map.title);
        changed = true;
      }

      if (
        map.state === 'dug'
        && map.spawnAtMs !== null
        && clockMs >= map.spawnAtMs
      ) {
        map.spawnAtMs = null;
        spawnWave(map, 1);
        transitionState(map, 'guarded');
        recordEvent('guardians_spawned', map.id, `wave 1/${map.waves.length}`);
        changed = true;
      }
    }

    if (changed) notify();
    return deepFreeze({ ok: true, nowMs: clockMs, changed });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError('subscribe capacity reached');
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
    clockMs = initialNowMs;
    seq = 0;
    selectedMapId = null;
    playerPos = {
      planetName: normalizePlanet(options.initialPlanet) ?? 'tatooine',
      x: 0,
      y: 0,
      z: 0,
      headingDeg: 0,
    };
    maps = new Map();
    eventLog = [];
    stats = {
      totalMapsAdded: 0,
      totalDecrypted: 0,
      totalDug: 0,
      totalGuardiansDefeated: 0,
      totalLootedChests: 0,
      totalCreditsEarned: 0,
      rejectedOps: 0,
    };
    notify();
    return deepFreeze({ ok: true });
  }

  return Object.freeze({
    addMap,
    decryptMap,
    selectMap,
    updatePlayerPosition,
    digChest,
    recordGuardianDefeated,
    lootChest,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

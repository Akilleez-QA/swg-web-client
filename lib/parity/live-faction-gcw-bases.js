// Live Faction Standing, GCW Bases & Vulnerability Scheduler runtime.
// Pure, zero-host-path, browser/Node-safe ESM (no node:* imports, no Node-only globals).
//
// Reuses existing lib/parity/ codecs and state models:
//   - lib/parity/index.js                (parseParityMessage, parseParityObjectMessage)
//   - lib/parity/character-messages.js   (CHARACTER_OPCODES, parseCharacterMessage)
//   - lib/parity/galaxy-messages.js      (GALAXY_MESSAGE_NAMES, parseGcwRegionsRsp, parseGcwGroupsRsp)
//   - lib/parity/object-baselines.js     (BASELINE_PACKAGE_IDS, OBJECT_TAGS)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS, parseExtObjectMessage)
//   - lib/parity/combat-state-rules.js   (PVP_FACTIONS, PVP_FLAGS, decodePvpFlags, isAlignedFaction)
//   - lib/parity/ui-mediators-tier6.js   (GcwStatusModel, SWG_GCW_LIMITS)

import { parseParityMessage, parseParityObjectMessage } from './index.js';
import {
  CHARACTER_OPCODES,
  parseCharacterMessage,
} from './character-messages.js';
import {
  GALAXY_MESSAGE_NAMES,
  parseGcwGroupsRsp,
  parseGcwRegionsRsp,
} from './galaxy-messages.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
} from './object-baselines.js';
import {
  EXT_OBJECT_SCHEMAS,
  parseExtObjectMessage,
} from './object-baselines-ext.js';
import {
  PVP_FACTIONS,
  PVP_FLAGS,
  decodePvpFlags,
  isAlignedFaction,
} from './combat-state-rules.js';
import {
  GcwStatusModel,
  SWG_GCW_LIMITS,
} from './ui-mediators-tier6.js';

export {
  CHARACTER_OPCODES,
  PVP_FACTIONS,
  PVP_FLAGS,
  SWG_GCW_LIMITS,
  decodePvpFlags,
  isAlignedFaction,
};

export const KNOWN_PLANETS = Object.freeze([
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

export const FACTION_NAMES = Object.freeze(['imperial', 'rebel', 'neutral']);
export const FACTION_STATUSES = Object.freeze(['on_leave', 'combatant', 'special_forces']);
export const VULNERABILITY_STATES = Object.freeze(['open', 'upcoming', 'cooldown', 'unscheduled']);
export const BASE_DEFENSE_STATUSES = Object.freeze(['online', 'damaged', 'destroyed', 'offline']);

export const FACTION_GCW_LIMITS = Object.freeze({
  defaultPlanet: 'tatooine',
  maxBases: 128,
  maxRegions: 256,
  maxGroups: 128,
  maxNpcFactions: 256,
  maxDefensesPerType: 32,
  maxSubscribers: 64,
  minPointsPerFaction: -5_000,
  maxPointsPerFaction: 25_000,
  minCriminalPoints: -5_000,
  maxCriminalPoints: 25_000,
  minNpcStanding: -5_000,
  maxNpcStanding: 5_000,
  defaultVulnerabilityDurationMs: 2 * 60 * 60 * 1_000, // 2h window
  defaultVulnerabilityCycleMs: 24 * 60 * 60 * 1_000, // 24h cycle
  defaultCooldownDurationMs: 60 * 60 * 1_000, // 1h post-window cooldown
  maxCoordMagnitude: 16_384,
});

export const IMPERIAL_RANKS = Object.freeze([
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
]);

export const REBEL_RANKS = Object.freeze([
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
]);

const HANDLED_GALAXY_MESSAGES = new Set(
  GALAXY_MESSAGE_NAMES.filter(
    (name) => name === 'GcwRegionsRsp' || name === 'GcwGroupsRsp',
  ),
);

const BUIO_SCHEMA_READY = Boolean(
  EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO]?.[BASELINE_PACKAGE_IDS.SHARED] &&
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO]?.[BASELINE_PACKAGE_IDS.SHARED_NP],
);

const INSO_SCHEMA_READY = Boolean(
  EXT_OBJECT_SCHEMAS[OBJECT_TAGS.INSO]?.[BASELINE_PACKAGE_IDS.SHARED] &&
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.INSO]?.[BASELINE_PACKAGE_IDS.SHARED_NP] &&
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.INSO]?.[BASELINE_PACKAGE_IDS.UI],
);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_.:-]{1,64}$/i;
const STRICT_REGION_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const KNOWN_PLANET_SET = new Set(KNOWN_PLANETS);
const FACTION_STATUS_SET = new Set(FACTION_STATUSES);

const VULNERABILITY_ORDER = Object.freeze({
  open: 0,
  upcoming: 1,
  cooldown: 2,
  unscheduled: 3,
});

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function clamp(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  if (truncated < min) return min;
  if (truncated > max) return max;
  return truncated;
}

function safeFinite(value, fallback = null) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

function sanitizeText(input, maxLength = 64, fallback = '') {
  if (input === null || input === undefined) return fallback;
  let raw = '';
  if (typeof input === 'string') raw = input;
  else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  } else {
    return fallback;
  }
  const cleaned = raw
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function toSafeKey(raw, fallbackPrefix = 'k') {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return null;
  }
  const str = String(raw).trim();
  if (!str || isForbiddenKey(str) || isForbiddenKey(str.toLowerCase())) return null;
  if (SAFE_KEY_RE.test(str)) return str;
  const normalized = sanitizeText(str, 64)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (!normalized || isForbiddenKey(normalized)) return `${fallbackPrefix}_item`;
  return normalized;
}

function toRegionModelKey(raw) {
  const str = sanitizeText(raw, 64).toLowerCase();
  if (!str || isForbiddenKey(str)) return null;
  const normalized = str
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (!normalized || !STRICT_REGION_KEY_RE.test(normalized) || isForbiddenKey(normalized)) {
    return null;
  }
  return normalized;
}

function normalizePlanet(raw, fallback = FACTION_GCW_LIMITS.defaultPlanet) {
  const cleaned = sanitizeText(raw, 32).toLowerCase();
  if (!cleaned || isForbiddenKey(cleaned)) return fallback;
  if (KNOWN_PLANET_SET.has(cleaned)) return cleaned;
  const slug = cleaned.replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  if (!slug || isForbiddenKey(slug)) return fallback;
  return slug;
}

function normalizeFaction(value, fallback = 'neutral') {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const u32 = value >>> 0;
    if (u32 === PVP_FACTIONS.Imperial) return 'imperial';
    if (u32 === PVP_FACTIONS.Rebel) return 'rebel';
    if (u32 === PVP_FACTIONS.Neutral) return 'neutral';
  }
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === 'imperial' || s === 'imp' || s === 'empire') return 'imperial';
    if (s === 'rebel' || s === 'reb' || s === 'rebellion') return 'rebel';
    if (s === 'neutral' || s === 'none') return 'neutral';
  }
  return fallback;
}

function factionToCrc(faction) {
  if (faction === 'imperial') return PVP_FACTIONS.Imperial;
  if (faction === 'rebel') return PVP_FACTIONS.Rebel;
  return PVP_FACTIONS.Neutral;
}

function normalizeObjectTag(raw) {
  if (raw === OBJECT_TAGS.BUIO || raw === 'BUIO' || raw === 'buio') return 'BUIO';
  if (raw === OBJECT_TAGS.INSO || raw === 'INSO' || raw === 'inso') return 'INSO';
  return null;
}

function objectTagToWireTag(tag) {
  return tag === 'INSO' ? OBJECT_TAGS.INSO : OBJECT_TAGS.BUIO;
}

function safeDecodePvpFlags(value) {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 0xffffffff
  ) {
    try {
      return decodePvpFlags(value);
    } catch {
      return null;
    }
  }
  return null;
}

function derivePvpStatusFromFlags(decoded, fallback = 'on_leave') {
  if (!decoded) return fallback;
  if (decoded.declared || decoded.overt) return 'special_forces';
  if (decoded.youCanAttack || decoded.canAttackYou || decoded.hasEnemies) return 'combatant';
  return 'on_leave';
}

function encodePvpFlagsFromStatus(status, faction) {
  let bits = PVP_FLAGS.IsPlayer;
  if (faction === 'imperial' || faction === 'rebel') {
    if (status === 'special_forces') {
      bits |= PVP_FLAGS.Declared | PVP_FLAGS.YouCanAttack | PVP_FLAGS.CanAttackYou;
    } else if (status === 'combatant') {
      bits |= PVP_FLAGS.YouCanAttack | PVP_FLAGS.CanAttackYou;
    }
  }
  return decodePvpFlags(bits);
}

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
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function computeFactionRank(faction, points) {
  const norm = normalizeFaction(faction, 'neutral');
  const safePoints = typeof points === 'number' && Number.isFinite(points) ? points : 0;
  if (norm === 'neutral') {
    return Object.freeze({
      faction: 'neutral',
      rank: 0,
      title: 'Unaligned',
      points: safePoints,
      nextRankPoints: null,
      progressRatio: 0,
    });
  }
  const table = norm === 'imperial' ? IMPERIAL_RANKS : REBEL_RANKS;
  let current = table[0];
  let next = table[1] ?? null;
  for (let i = 0; i < table.length; i += 1) {
    if (safePoints >= table[i].minPoints) {
      current = table[i];
      next = table[i + 1] ?? null;
    } else {
      break;
    }
  }
  let progressRatio = 1;
  if (next) {
    const span = next.minPoints - current.minPoints;
    progressRatio = span > 0 ? clamp((safePoints - current.minPoints) / span, 0, 1) : 0;
  } else if (safePoints < current.minPoints) {
    progressRatio = 0;
  }
  return Object.freeze({
    faction: norm,
    rank: current.rank,
    title: current.title,
    points: safePoints,
    nextRankPoints: next ? next.minPoints : null,
    progressRatio: Math.round(progressRatio * 1_000) / 1_000,
  });
}

export function computePlanetaryBonus(imperialPercent, rebelPercent, controlFaction = null) {
  const imp = clamp(typeof imperialPercent === 'number' ? imperialPercent : 50, 0, 100);
  const reb = clamp(typeof rebelPercent === 'number' ? rebelPercent : 50, 0, 100);
  const controller =
    controlFaction === 'imperial' || controlFaction === 'rebel' || controlFaction === 'neutral'
      ? controlFaction
      : imp > reb
        ? 'imperial'
        : reb > imp
          ? 'rebel'
          : 'neutral';
  const lead = Math.abs(imp - reb);
  const contested = lead <= 5;
  const bonusMagnitude = contested ? 0 : Math.min(0.25, Math.round((lead / 100) * 50) / 100);
  const imperialBonus =
    controller === 'imperial' ? bonusMagnitude : controller === 'rebel' ? -Math.round(bonusMagnitude * 50) / 100 : 0;
  const rebelBonus =
    controller === 'rebel' ? bonusMagnitude : controller === 'imperial' ? -Math.round(bonusMagnitude * 50) / 100 : 0;
  return Object.freeze({
    controlFaction: controller,
    contested,
    multiplier: Math.round((1 + bonusMagnitude) * 100) / 100,
    imperialBonus,
    rebelBonus,
    imperialMultiplier: Math.round((1 + imperialBonus) * 100) / 100,
    rebelMultiplier: Math.round((1 + rebelBonus) * 100) / 100,
  });
}

export function computeVulnerabilityState(schedule, nowMs) {
  const now = safeFinite(nowMs, 0);
  if (!schedule || typeof schedule !== 'object') {
    return Object.freeze({
      state: 'unscheduled',
      isOpen: false,
      remainingMs: 0,
      startsInMs: null,
      cooldownRemainingMs: 0,
      progressRatio: 0,
      windowStartMs: null,
      windowEndMs: null,
      nextWindowStartMs: null,
      durationMs: 0,
      cycleMs: 0,
      cooldownMs: 0,
    });
  }

  const rawStart = safeFinite(schedule.windowStartMs, null);
  const rawEnd = safeFinite(schedule.windowEndMs, null);
  const rawDuration = safeFinite(schedule.durationMs, null);
  const cycleMs = Math.max(0, safeFinite(schedule.cycleMs, 0));
  const cooldownMs = Math.max(0, safeFinite(schedule.cooldownMs, FACTION_GCW_LIMITS.defaultCooldownDurationMs));

  if (rawStart === null) {
    return Object.freeze({
      state: 'unscheduled',
      isOpen: false,
      remainingMs: 0,
      startsInMs: null,
      cooldownRemainingMs: 0,
      progressRatio: 0,
      windowStartMs: null,
      windowEndMs: null,
      nextWindowStartMs: null,
      durationMs: 0,
      cycleMs,
      cooldownMs,
    });
  }

  const durationMs =
    rawDuration !== null && rawDuration > 0
      ? rawDuration
      : rawEnd !== null && rawEnd > rawStart
        ? rawEnd - rawStart
        : FACTION_GCW_LIMITS.defaultVulnerabilityDurationMs;

  if (cycleMs > 0 && cycleMs >= durationMs) {
    const offset = now - rawStart;
    const cycleIndex = Math.floor(offset / cycleMs);
    const currentStart = rawStart + cycleIndex * cycleMs;
    if (!Number.isFinite(offset) || !Number.isFinite(currentStart)) {
      return Object.freeze({
        state: 'unscheduled',
        isOpen: false,
        remainingMs: 0,
        startsInMs: null,
        cooldownRemainingMs: 0,
        progressRatio: 0,
        windowStartMs: null,
        windowEndMs: null,
        nextWindowStartMs: null,
        durationMs,
        cycleMs,
        cooldownMs,
      });
    }
    const currentEnd = currentStart + durationMs;
    const cooldownEnd = Math.min(currentStart + cycleMs, currentEnd + cooldownMs);
    const nextWindowStartMs = currentStart + cycleMs;

    if (now >= currentStart && now < currentEnd) {
      const remainingMs = Math.max(0, currentEnd - now);
      const progressRatio = durationMs > 0 ? clamp((now - currentStart) / durationMs, 0, 1) : 1;
      return Object.freeze({
        state: 'open',
        isOpen: true,
        remainingMs,
        startsInMs: 0,
        cooldownRemainingMs: 0,
        progressRatio: Math.round(progressRatio * 1_000) / 1_000,
        windowStartMs: currentStart,
        windowEndMs: currentEnd,
        nextWindowStartMs,
        durationMs,
        cycleMs,
        cooldownMs,
      });
    }

    if (now >= currentEnd && now < cooldownEnd) {
      const cooldownRemainingMs = Math.max(0, cooldownEnd - now);
      const span = cooldownEnd - currentEnd;
      const progressRatio = span > 0 ? clamp((now - currentEnd) / span, 0, 1) : 1;
      return Object.freeze({
        state: 'cooldown',
        isOpen: false,
        remainingMs: 0,
        startsInMs: Math.max(0, nextWindowStartMs - now),
        cooldownRemainingMs,
        progressRatio: Math.round(progressRatio * 1_000) / 1_000,
        windowStartMs: currentStart,
        windowEndMs: currentEnd,
        nextWindowStartMs,
        durationMs,
        cycleMs,
        cooldownMs,
      });
    }

    const startsInMs = Math.max(0, nextWindowStartMs - now);
    const waitStart = cooldownEnd;
    const waitSpan = Math.max(1, nextWindowStartMs - waitStart);
    const progressRatio = clamp((now - waitStart) / waitSpan, 0, 1);
    return Object.freeze({
      state: 'upcoming',
      isOpen: false,
      remainingMs: 0,
      startsInMs,
      cooldownRemainingMs: 0,
      progressRatio: Math.round(progressRatio * 1_000) / 1_000,
      windowStartMs: nextWindowStartMs,
      windowEndMs: nextWindowStartMs + durationMs,
      nextWindowStartMs,
      durationMs,
      cycleMs,
      cooldownMs,
    });
  }

  // One-shot (non-recurring) vulnerability window
  const windowEndMs = rawStart + durationMs;
  const cooldownEndMs = windowEndMs + cooldownMs;

  if (now < rawStart) {
    const startsInMs = rawStart - now;
    return Object.freeze({
      state: 'upcoming',
      isOpen: false,
      remainingMs: 0,
      startsInMs,
      cooldownRemainingMs: 0,
      progressRatio: 0,
      windowStartMs: rawStart,
      windowEndMs,
      nextWindowStartMs: rawStart,
      durationMs,
      cycleMs: 0,
      cooldownMs,
    });
  }

  if (now < windowEndMs) {
    const remainingMs = windowEndMs - now;
    const progressRatio = durationMs > 0 ? clamp((now - rawStart) / durationMs, 0, 1) : 1;
    return Object.freeze({
      state: 'open',
      isOpen: true,
      remainingMs,
      startsInMs: 0,
      cooldownRemainingMs: 0,
      progressRatio: Math.round(progressRatio * 1_000) / 1_000,
      windowStartMs: rawStart,
      windowEndMs,
      nextWindowStartMs: null,
      durationMs,
      cycleMs: 0,
      cooldownMs,
    });
  }

  if (now < cooldownEndMs) {
    const cooldownRemainingMs = cooldownEndMs - now;
    const progressRatio = cooldownMs > 0 ? clamp((now - windowEndMs) / cooldownMs, 0, 1) : 1;
    return Object.freeze({
      state: 'cooldown',
      isOpen: false,
      remainingMs: 0,
      startsInMs: null,
      cooldownRemainingMs,
      progressRatio: Math.round(progressRatio * 1_000) / 1_000,
      windowStartMs: rawStart,
      windowEndMs,
      nextWindowStartMs: null,
      durationMs,
      cycleMs: 0,
      cooldownMs,
    });
  }

  return Object.freeze({
    state: 'cooldown',
    isOpen: false,
    remainingMs: 0,
    startsInMs: null,
    cooldownRemainingMs: 0,
    progressRatio: 1,
    windowStartMs: rawStart,
    windowEndMs,
    nextWindowStartMs: null,
    durationMs,
    cycleMs: 0,
    cooldownMs,
  });
}

function normalizeDefenseStatus(raw, fallback = 'online') {
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (BASE_DEFENSE_STATUSES.includes(lower)) return lower;
  }
  return fallback;
}

function normalizeDefenseGroup(raw, existing = null, defaultLabel = 'Defense') {
  const prev = existing ?? { total: 0, online: 0, damaged: 0, destroyed: 0, status: 'offline', items: [] };
  if (raw === undefined || raw === null) return prev;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const total = clampInt(raw, 0, 0, FACTION_GCW_LIMITS.maxDefensesPerType);
    return {
      total,
      online: total,
      damaged: 0,
      destroyed: 0,
      status: total > 0 ? 'online' : 'offline',
      items: [],
    };
  }
  if (!isPlainObject(raw)) return prev;

  const items = [];
  if (Array.isArray(raw.items)) {
    const cap = Math.min(raw.items.length, FACTION_GCW_LIMITS.maxDefensesPerType);
    for (let i = 0; i < cap; i += 1) {
      const item = raw.items[i];
      if (!isPlainObject(item)) continue;
      const key = toSafeKey(item.id ?? item.key ?? `${defaultLabel.toLowerCase()}_${i}`, 'def');
      if (!key) continue;
      const status = normalizeDefenseStatus(item.status, 'online');
      const maxHp = Math.max(0, safeFinite(item.maxHp, 1_000));
      const hp = clamp(safeFinite(item.hp, status === 'destroyed' ? 0 : maxHp), 0, maxHp || Number.MAX_SAFE_INTEGER);
      items.push({
        id: key,
        label: sanitizeText(item.label ?? item.name ?? `${defaultLabel} ${i + 1}`, 64, `${defaultLabel} ${i + 1}`),
        status,
        hp,
        maxHp,
      });
    }
  } else if (prev.items.length > 0 && raw.total === undefined) {
    for (const item of prev.items) items.push({ ...item });
  }

  let total = items.length > 0 ? items.length : clampInt(raw.total, prev.total, 0, FACTION_GCW_LIMITS.maxDefensesPerType);
  let online = items.length > 0
    ? items.filter((it) => it.status === 'online').length
    : clampInt(raw.online, prev.online, 0, total);
  let damaged = items.length > 0
    ? items.filter((it) => it.status === 'damaged').length
    : clampInt(raw.damaged, prev.damaged, 0, Math.max(0, total - online));
  let destroyed = items.length > 0
    ? items.filter((it) => it.status === 'destroyed').length
    : clampInt(raw.destroyed, prev.destroyed, 0, Math.max(0, total - online - damaged));

  total = Math.max(total, online + damaged + destroyed);
  const derivedStatus =
    total === 0
      ? 'offline'
      : destroyed >= total
        ? 'destroyed'
        : damaged > 0 || (online < total && online > 0)
          ? 'damaged'
          : online > 0
            ? 'online'
            : 'offline';

  return {
    total,
    online,
    damaged,
    destroyed,
    status: raw.status !== undefined ? normalizeDefenseStatus(raw.status, derivedStatus) : derivedStatus,
    items,
  };
}

function normalizeUplink(raw, existing = null) {
  const prev = existing ?? { status: 'online', hacked: false, power: 100, hp: 100, maxHp: 100 };
  if (raw === undefined || raw === null) return prev;
  if (!isPlainObject(raw)) return prev;
  const maxHp = Math.max(0, safeFinite(raw.maxHp, prev.maxHp));
  const hp = clamp(safeFinite(raw.hp, prev.hp), 0, maxHp > 0 ? maxHp : 0);
  const hacked = raw.hacked !== undefined ? Boolean(raw.hacked) : prev.hacked;
  const power = clamp(safeFinite(raw.power, prev.power), 0, 100);
  const defaultStatus = hacked || hp <= 0 ? 'destroyed' : power <= 0 ? 'offline' : hp < maxHp ? 'damaged' : 'online';
  return {
    status: raw.status !== undefined ? normalizeDefenseStatus(raw.status, defaultStatus) : defaultStatus,
    hacked,
    power,
    hp,
    maxHp,
  };
}

function extractNameFromFields(fields, fallback) {
  if (!fields || typeof fields !== 'object') return fallback;
  if (typeof fields.objectName === 'string') {
    const clean = sanitizeText(fields.objectName, 64);
    if (clean) return clean;
  }
  if (fields.nameStringId && typeof fields.nameStringId === 'object' && typeof fields.nameStringId.key === 'string') {
    const clean = sanitizeText(fields.nameStringId.key, 64);
    if (clean) return clean;
  }
  return fallback;
}

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, handled: false, code, error, ...extra });
}

function splitGroupScores(innerMap) {
  let rebel = null;
  let imperial = null;
  const scores = [];
  for (const [rawKey, rawVal] of innerMap) {
    const key = sanitizeText(rawKey, 64);
    if (!key || isForbiddenKey(key)) continue;
    const score = safeFinite(rawVal, 0);
    scores.push({ key, score });
    const lower = key.toLowerCase();
    if (lower === 'rebel' || lower.includes('rebel')) rebel = (rebel ?? 0) + score;
    else if (lower === 'imperial' || lower.includes('imperial')) imperial = (imperial ?? 0) + score;
  }
  scores.sort((a, b) => compareText(a.key, b.key));
  const reb = Math.max(0, rebel ?? 0);
  const imp = Math.max(0, imperial ?? 0);
  const total = reb + imp;
  const rebelPercent = total > 0 ? Math.round((reb / total) * 1000) / 10 : 50;
  const imperialPercent = total > 0 ? Math.round((imp / total) * 1000) / 10 : 50;
  const controller =
    imperialPercent > rebelPercent ? 'imperial' : rebelPercent > imperialPercent ? 'rebel' : 'neutral';
  return { scores, rebel: reb, imperial: imp, rebelPercent, imperialPercent, controller };
}

export function createFactionGcwBasesRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const maxBases = clampInt(options.maxBases, FACTION_GCW_LIMITS.maxBases, 1, 1024);
  const maxRegions = clampInt(options.maxRegions, FACTION_GCW_LIMITS.maxRegions, 1, 1024);
  const maxGroups = clampInt(options.maxGroups, FACTION_GCW_LIMITS.maxGroups, 1, 512);
  const maxNpcFactions = clampInt(options.maxNpcFactions, FACTION_GCW_LIMITS.maxNpcFactions, 1, 1024);
  const maxSubscribers = clampInt(options.maxSubscribers, FACTION_GCW_LIMITS.maxSubscribers, 1, 256);
  const pointMin = safeFinite(options.minPoints, FACTION_GCW_LIMITS.minPointsPerFaction);
  const pointMax = Math.max(pointMin, safeFinite(options.maxPoints, FACTION_GCW_LIMITS.maxPointsPerFaction));

  const readClock = () => {
    if (clockFn) {
      const val = safeFinite(clockFn(), 0);
      return val;
    }
    return 0;
  };

  let currentNowMs = safeFinite(options.initialNowMs, readClock());
  let gcwStatus = new GcwStatusModel({
    maxHistory: SWG_GCW_LIMITS.maxHistoryEntries,
    clock: () => Math.max(0, currentNowMs),
  });

  const listeners = new Set();
  const bases = new Map();
  const regionDefs = new Map(); // regionKey -> { key, planet, name, x, z, size }
  const planetGroupControl = new Map(); // planet -> { rebel, imperial, rebelPercent, imperialPercent, controller }
  const groups = new Map(); // groupKey -> { key, group, scores, rebel, imperial, rebelPercent, imperialPercent, controller }
  const npcFactions = new Map(); // name -> value
  const lastBaseVulnStates = new Map(); // baseId -> state string

  let planetFilter = options.planetFilter ? normalizePlanetOrAll(options.planetFilter) : 'all';
  let selectedBaseId = null;

  let standing = createInitialStanding(options);
  let stats = createInitialStats();

  function normalizePlanetOrAll(raw) {
    const cleaned = sanitizeText(raw, 32).toLowerCase();
    if (!cleaned || cleaned === 'all' || isForbiddenKey(cleaned)) return 'all';
    return normalizePlanet(cleaned, 'all');
  }

  function createInitialStanding(initOpts) {
    const faction = normalizeFaction(initOpts.faction, 'neutral');
    const status = FACTION_STATUS_SET.has(initOpts.status) ? initOpts.status : 'on_leave';
    const pvpDecoded = encodePvpFlagsFromStatus(status, faction);
    return {
      faction,
      status,
      pvpFlagsRaw: pvpDecoded.raw,
      imperial: clamp(safeFinite(initOpts.imperialPoints, 0), pointMin, pointMax),
      rebel: clamp(safeFinite(initOpts.rebelPoints, 0), pointMin, pointMax),
      criminal: clamp(
        safeFinite(initOpts.criminalPoints, 0),
        FACTION_GCW_LIMITS.minCriminalPoints,
        FACTION_GCW_LIMITS.maxCriminalPoints,
      ),
    };
  }

  function createInitialStats() {
    return {
      packetsApplied: 0,
      packetsIgnored: 0,
      packetsInvalid: 0,
      messagesApplied: 0,
      factionUpdates: 0,
      regionUpdates: 0,
      groupUpdates: 0,
      baseUpdates: 0,
      buioUpdates: 0,
      insoUpdates: 0,
      lastMessageType: null,
      schemasReady: BUIO_SCHEMA_READY && INSO_SCHEMA_READY,
    };
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate listener errors so runtime state stays consistent.
      }
    }
  }

  function recordVulnStates(nowMs) {
    let changed = false;
    for (const [id, base] of bases) {
      const next = computeVulnerabilityState(base.vulnerability, nowMs).state;
      const prev = lastBaseVulnStates.get(id);
      if (prev !== undefined && prev !== next) changed = true;
      lastBaseVulnStates.set(id, next);
    }
    return changed;
  }

  function createDefaultBase(id, overrides = {}) {
    const objectTag = normalizeObjectTag(overrides.objectTag ?? overrides.wireTag) ?? 'BUIO';
    const faction = normalizeFaction(overrides.faction ?? overrides.pvpFactionId, 'neutral');
    return {
      id,
      name: sanitizeText(overrides.name, 64, `Base ${id}`),
      planet: normalizePlanet(overrides.planet, FACTION_GCW_LIMITS.defaultPlanet),
      objectTag,
      wireTag: objectTagToWireTag(objectTag),
      faction,
      pvpFactionId: factionToCrc(faction),
      pvpType: typeof overrides.pvpType === 'number' && Number.isInteger(overrides.pvpType) ? overrides.pvpType : 0,
      regionKey: overrides.regionKey ? toRegionModelKey(overrides.regionKey) : null,
      coordinates: {
        x: clamp(safeFinite(overrides.coordinates?.x, 0), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude),
        y: clamp(safeFinite(overrides.coordinates?.y, 0), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude),
        z: clamp(safeFinite(overrides.coordinates?.z, 0), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude),
      },
      condition: clamp(safeFinite(overrides.condition, 0), 0, 1_000_000),
      damageTaken: clamp(safeFinite(overrides.damageTaken, 0), 0, 10_000_000),
      maxHitPoints: Math.max(0, clamp(safeFinite(overrides.maxHitPoints, 100_000), 0, 10_000_000)),
      visible: overrides.visible !== false,
      inCombat: Boolean(overrides.inCombat),
      activated: Boolean(overrides.activated ?? true),
      power: clamp(safeFinite(overrides.power, 100), 0, 1_000_000),
      powerRate: clamp(safeFinite(overrides.powerRate, 0), 0, 100_000),
      vulnerability: null,
      defenses: {
        turrets: normalizeDefenseGroup(null, null, 'Turret'),
        minefields: normalizeDefenseGroup(null, null, 'Minefield'),
        uplink: normalizeUplink(null, null),
      },
      updatedAtMs: currentNowMs,
    };
  }

  function upsertBaseInternal(raw, sourceTag = null) {
    if (!isPlainObject(raw)) return null;
    const id = toSafeKey(raw.id ?? raw.baseId ?? raw.objectId ?? raw.target, 'base');
    if (!id) return null;
    if (!bases.has(id) && bases.size >= maxBases) return null;

    const existing = bases.get(id) ?? createDefaultBase(id, raw);
    const objectTag =
      normalizeObjectTag(raw.objectTag ?? raw.wireTag ?? sourceTag) ?? existing.objectTag;
    const faction =
      raw.faction !== undefined
        ? normalizeFaction(raw.faction, existing.faction)
        : raw.pvpFactionId !== undefined
          ? normalizeFaction(raw.pvpFactionId, existing.faction)
          : existing.faction;
    const pvpFactionId =
      raw.pvpFactionId !== undefined && Number.isFinite(raw.pvpFactionId)
        ? raw.pvpFactionId >>> 0
        : factionToCrc(faction);
    const pvpType =
      raw.pvpType !== undefined && Number.isInteger(raw.pvpType) && raw.pvpType >= 0 && raw.pvpType <= 0xffffffff
        ? raw.pvpType >>> 0
        : existing.pvpType;

    const maxHp =
      raw.maxHitPoints !== undefined && safeFinite(raw.maxHitPoints, null) !== null
        ? Math.max(0, clamp(raw.maxHitPoints, 0, 10_000_000))
        : existing.maxHitPoints;
    const damageTaken =
      raw.damageTaken !== undefined && safeFinite(raw.damageTaken, null) !== null
        ? Math.max(0, clamp(raw.damageTaken, 0, 10_000_000))
        : existing.damageTaken;

    let vuln = existing.vulnerability;
    if (raw.vulnerability === null) {
      vuln = null;
    } else if (isPlainObject(raw.vulnerability)) {
      const prevV = existing.vulnerability ?? {};
      const windowStartMs = safeFinite(raw.vulnerability.windowStartMs, prevV.windowStartMs ?? null);
      const durationMs =
        raw.vulnerability.durationMs !== undefined
          ? Math.max(0, safeFinite(raw.vulnerability.durationMs, FACTION_GCW_LIMITS.defaultVulnerabilityDurationMs))
          : prevV.durationMs;
      const windowEndMs =
        raw.vulnerability.windowEndMs !== undefined
          ? safeFinite(raw.vulnerability.windowEndMs, null)
          : prevV.windowEndMs ?? (windowStartMs !== null && durationMs !== undefined ? windowStartMs + durationMs : null);
      const cycleMs =
        raw.vulnerability.cycleMs !== undefined
          ? Math.max(0, safeFinite(raw.vulnerability.cycleMs, 0))
          : prevV.cycleMs ?? 0;
      const cooldownMs =
        raw.vulnerability.cooldownMs !== undefined
          ? Math.max(0, safeFinite(raw.vulnerability.cooldownMs, FACTION_GCW_LIMITS.defaultCooldownDurationMs))
          : prevV.cooldownMs ?? FACTION_GCW_LIMITS.defaultCooldownDurationMs;
      vuln = {
        windowStartMs,
        windowEndMs,
        durationMs: durationMs ?? FACTION_GCW_LIMITS.defaultVulnerabilityDurationMs,
        cycleMs,
        cooldownMs,
      };
    }

    const nextDefenses = isPlainObject(raw.defenses)
      ? {
          turrets: normalizeDefenseGroup(raw.defenses.turrets, existing.defenses.turrets, 'Turret'),
          minefields: normalizeDefenseGroup(raw.defenses.minefields, existing.defenses.minefields, 'Minefield'),
          uplink: normalizeUplink(raw.defenses.uplink, existing.defenses.uplink),
        }
      : {
          turrets: existing.defenses.turrets,
          minefields: existing.defenses.minefields,
          uplink: existing.defenses.uplink,
        };

    const coordinates = isPlainObject(raw.coordinates)
      ? {
          x: clamp(safeFinite(raw.coordinates.x, existing.coordinates.x), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude),
          y: clamp(safeFinite(raw.coordinates.y, existing.coordinates.y), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude),
          z: clamp(safeFinite(raw.coordinates.z, existing.coordinates.z), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude),
        }
      : existing.coordinates;

    const updated = {
      id,
      name: raw.name !== undefined ? sanitizeText(raw.name, 64, existing.name) : existing.name,
      planet: raw.planet !== undefined ? normalizePlanet(raw.planet, existing.planet) : existing.planet,
      objectTag,
      wireTag: objectTagToWireTag(objectTag),
      faction,
      pvpFactionId,
      pvpType,
      regionKey: raw.regionKey !== undefined ? toRegionModelKey(raw.regionKey) : existing.regionKey,
      coordinates,
      condition:
        raw.condition !== undefined && safeFinite(raw.condition, null) !== null
          ? clamp(raw.condition, 0, 1_000_000)
          : existing.condition,
      damageTaken,
      maxHitPoints: maxHp,
      visible: raw.visible !== undefined ? Boolean(raw.visible) : existing.visible,
      inCombat: raw.inCombat !== undefined ? Boolean(raw.inCombat) : existing.inCombat,
      activated: raw.activated !== undefined ? Boolean(raw.activated) : existing.activated,
      power:
        raw.power !== undefined && safeFinite(raw.power, null) !== null
          ? clamp(raw.power, 0, 1_000_000)
          : existing.power,
      powerRate:
        raw.powerRate !== undefined && safeFinite(raw.powerRate, null) !== null
          ? clamp(raw.powerRate, 0, 100_000)
          : existing.powerRate,
      vulnerability: vuln,
      defenses: nextDefenses,
      updatedAtMs: currentNowMs,
    };

    bases.set(id, updated);
    lastBaseVulnStates.set(id, computeVulnerabilityState(updated.vulnerability, currentNowMs).state);
    stats.baseUpdates += 1;
    if (objectTag === 'BUIO') stats.buioUpdates += 1;
    if (objectTag === 'INSO') stats.insoUpdates += 1;
    return updated;
  }

  function applyFactionMessage(msg) {
    const rebel = safeFinite(msg.rebel, null);
    const imperial = safeFinite(msg.imperial, null);
    const criminal = safeFinite(msg.criminal, null);
    if (rebel !== null) standing.rebel = clamp(rebel, pointMin, pointMax);
    if (imperial !== null) standing.imperial = clamp(imperial, pointMin, pointMax);
    if (criminal !== null) {
      standing.criminal = clamp(
        criminal,
        FACTION_GCW_LIMITS.minCriminalPoints,
        FACTION_GCW_LIMITS.maxCriminalPoints,
      );
    }
    if (Array.isArray(msg.npcFactions)) {
      for (const entry of msg.npcFactions) {
        if (!entry || typeof entry !== 'object') continue;
        const name = sanitizeText(entry.name, 64);
        if (!name || isForbiddenKey(name)) continue;
        if (!npcFactions.has(name) && npcFactions.size >= maxNpcFactions) continue;
        const val = safeFinite(entry.value, null);
        if (val === null) continue;
        npcFactions.set(
          name,
          clamp(val, FACTION_GCW_LIMITS.minNpcStanding, FACTION_GCW_LIMITS.maxNpcStanding),
        );
      }
    } else if (Array.isArray(msg.npcFactionNames) && Array.isArray(msg.npcFactionValues)) {
      const len = Math.min(msg.npcFactionNames.length, msg.npcFactionValues.length);
      for (let i = 0; i < len; i += 1) {
        const name = sanitizeText(msg.npcFactionNames[i], 64);
        if (!name || isForbiddenKey(name)) continue;
        if (!npcFactions.has(name) && npcFactions.size >= maxNpcFactions) continue;
        const val = safeFinite(msg.npcFactionValues[i], null);
        if (val === null) continue;
        npcFactions.set(
          name,
          clamp(val, FACTION_GCW_LIMITS.minNpcStanding, FACTION_GCW_LIMITS.maxNpcStanding),
        );
      }
    }
    stats.factionUpdates += 1;
    stats.messagesApplied += 1;
    stats.lastMessageType = 'FactionResponseMessage';
    return true;
  }

  function applyGcwRegionsMessage(msg) {
    if (!(msg.regions instanceof Map)) return false;
    let applied = 0;
    for (const [rawPlanet, innerMap] of msg.regions) {
      if (!(innerMap instanceof Map)) continue;
      const planet = normalizePlanet(rawPlanet, FACTION_GCW_LIMITS.defaultPlanet);
      for (const [rawRegion, coords] of innerMap) {
        const name = sanitizeText(rawRegion, 64);
        if (!name || isForbiddenKey(name)) continue;
        const key = toRegionModelKey(`${planet}_${name}`) ?? toRegionModelKey(name);
        if (!key) continue;
        if (!regionDefs.has(key) && regionDefs.size >= maxRegions) continue;
        const x = clamp(safeFinite(coords?.x, 0), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude);
        const z = clamp(safeFinite(coords?.z, 0), -FACTION_GCW_LIMITS.maxCoordMagnitude, FACTION_GCW_LIMITS.maxCoordMagnitude);
        const size = Math.max(0, clamp(safeFinite(coords?.size, PVP_FACTIONS.GcwGridSize), 0, FACTION_GCW_LIMITS.maxCoordMagnitude * 2));
        regionDefs.set(key, { key, planet, name, x, z, size });
        const existingModel = gcwStatus.getRegion(key);
        gcwStatus.updateRegion(key, {
          planet,
          rebel: existingModel ? existingModel.rebel : 50,
          imperial: existingModel ? existingModel.imperial : 50,
          now: Math.max(0, currentNowMs),
        });
        applied += 1;
      }
    }
    stats.regionUpdates += applied;
    stats.messagesApplied += 1;
    stats.lastMessageType = 'GcwRegionsRsp';
    return applied > 0;
  }

  function applyGcwGroupsMessage(msg) {
    if (!(msg.groups instanceof Map)) return false;
    let applied = 0;
    for (const [rawGroup, innerMap] of msg.groups) {
      if (!(innerMap instanceof Map)) continue;
      const groupName = sanitizeText(rawGroup, 64);
      if (!groupName || isForbiddenKey(groupName)) continue;
      const key = toRegionModelKey(groupName);
      if (!key) continue;
      if (!groups.has(key) && groups.size >= maxGroups) continue;
      const parsed = splitGroupScores(innerMap);
      groups.set(key, {
        key,
        group: groupName,
        ...parsed,
      });
      // Track planet-level GCW group control without injecting synthetic region entries.
      const planetCandidate = groupName.toLowerCase();
      if (KNOWN_PLANET_SET.has(planetCandidate)) {
        planetGroupControl.set(planetCandidate, {
          rebel: parsed.rebel,
          imperial: parsed.imperial,
          rebelPercent: parsed.rebelPercent,
          imperialPercent: parsed.imperialPercent,
          controller: parsed.controller,
        });
      }
      applied += 1;
    }
    stats.groupUpdates += applied;
    stats.messagesApplied += 1;
    stats.lastMessageType = 'GcwGroupsRsp';
    return applied > 0;
  }

  function applyObjectBaselineOrDelta(msg) {
    const objectTag = normalizeObjectTag(msg.wireTag ?? msg.tagName);
    if (!objectTag) return false;
    if (!msg.supported || !msg.fields || typeof msg.fields !== 'object') return false;
    const id = toSafeKey(msg.target ?? msg.id, 'base');
    if (!id) return false;

    const existing = bases.get(id);
    const f = msg.fields;
    const patch = { id, objectTag };

    if (msg.packageId === BASELINE_PACKAGE_IDS.SHARED) {
      const derivedName = extractNameFromFields(f, null);
      if (derivedName) patch.name = derivedName;
      if (f.pvpFactionId !== undefined && Number.isFinite(f.pvpFactionId)) {
        patch.pvpFactionId = f.pvpFactionId >>> 0;
        patch.faction = normalizeFaction(patch.pvpFactionId, existing?.faction ?? 'neutral');
      }
      if (f.pvpType !== undefined && Number.isInteger(f.pvpType) && f.pvpType >= 0 && f.pvpType <= 0xffffffff) {
        patch.pvpType = f.pvpType >>> 0;
      }
      if (f.condition !== undefined && safeFinite(f.condition, null) !== null) patch.condition = f.condition;
      if (f.damageTaken !== undefined && safeFinite(f.damageTaken, null) !== null) patch.damageTaken = f.damageTaken;
      if (f.maxHitPoints !== undefined && safeFinite(f.maxHitPoints, null) !== null) patch.maxHitPoints = f.maxHitPoints;
      if (f.visible !== undefined) patch.visible = Boolean(f.visible);
      if (objectTag === 'INSO') {
        if (f.activated !== undefined) patch.activated = Boolean(f.activated);
        if (f.power !== undefined && safeFinite(f.power, null) !== null) patch.power = f.power;
        if (f.powerRate !== undefined && safeFinite(f.powerRate, null) !== null) patch.powerRate = f.powerRate;
      }
    } else if (msg.packageId === BASELINE_PACKAGE_IDS.SHARED_NP) {
      if (f.inCombat !== undefined) patch.inCombat = Boolean(f.inCombat);
    } else if (msg.packageId === BASELINE_PACKAGE_IDS.UI && objectTag === 'INSO') {
      if (f.active !== undefined) patch.activated = Boolean(f.active);
      if (f.condition !== undefined && safeFinite(f.condition, null) !== null) patch.condition = f.condition;
    }

    const updated = upsertBaseInternal(patch, objectTag);
    if (!updated) return false;
    stats.messagesApplied += 1;
    stats.lastMessageType = `${msg.type}:${objectTag}`;
    return true;
  }

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object') return fail('invalid_message', 'Message must be an object.');
    if (msg.type === 'FactionResponseMessage') {
      applyFactionMessage(msg);
      notify();
      return Object.freeze({ ok: true, handled: true, type: 'FactionResponseMessage' });
    }
    if (msg.type === 'GcwRegionsRsp' && HANDLED_GALAXY_MESSAGES.has('GcwRegionsRsp')) {
      const ok = applyGcwRegionsMessage(msg);
      notify();
      return Object.freeze({ ok: true, handled: ok, type: 'GcwRegionsRsp' });
    }
    if (msg.type === 'GcwGroupsRsp' && HANDLED_GALAXY_MESSAGES.has('GcwGroupsRsp')) {
      const ok = applyGcwGroupsMessage(msg);
      notify();
      return Object.freeze({ ok: true, handled: ok, type: 'GcwGroupsRsp' });
    }
    if (msg.type === 'BaselinesMessage' || msg.type === 'DeltasMessage') {
      const objectTag = normalizeObjectTag(msg.wireTag ?? msg.tagName);
      if (!objectTag) {
        return Object.freeze({ ok: true, handled: false, type: msg.type, reason: 'ignored_tag' });
      }
      const ok = applyObjectBaselineOrDelta(msg);
      if (ok) notify();
      return Object.freeze({ ok, handled: ok, type: msg.type, objectTag });
    }
    return Object.freeze({ ok: true, handled: false, type: sanitizeText(msg.type, 64) || 'unknown' });
  }

  function buildBaseView(base, nowMs) {
    const vulnerability = computeVulnerabilityState(base.vulnerability, nowMs);
    const hpRemaining = Math.max(0, base.maxHitPoints - base.damageTaken);
    const healthRatio = base.maxHitPoints > 0 ? clamp(hpRemaining / base.maxHitPoints, 0, 1) : 0;
    const pvpDecoded = safeDecodePvpFlags(base.pvpType);
    return {
      id: base.id,
      name: base.name,
      planet: base.planet,
      objectTag: base.objectTag,
      wireTag: base.wireTag,
      faction: base.faction,
      pvpFactionId: base.pvpFactionId,
      aligned: isAlignedFaction(base.pvpFactionId),
      pvpType: base.pvpType,
      pvp: pvpDecoded ? { ...pvpDecoded } : null,
      regionKey: base.regionKey,
      coordinates: { ...base.coordinates },
      condition: base.condition,
      damageTaken: base.damageTaken,
      maxHitPoints: base.maxHitPoints,
      hpRemaining,
      healthRatio: Math.round(healthRatio * 1_000) / 1_000,
      visible: base.visible,
      inCombat: base.inCombat,
      activated: base.activated,
      power: base.power,
      powerRate: base.powerRate,
      vulnerability: { ...vulnerability },
      defenses: {
        turrets: {
          ...base.defenses.turrets,
          items: base.defenses.turrets.items.map((it) => ({ ...it })),
        },
        minefields: {
          ...base.defenses.minefields,
          items: base.defenses.minefields.items.map((it) => ({ ...it })),
        },
        uplink: { ...base.defenses.uplink },
      },
      updatedAtMs: base.updatedAtMs,
    };
  }

  function buildSnapshot(nowMs = currentNowMs) {
    const effectiveNow = safeFinite(nowMs, currentNowMs);
    const imperialRank = computeFactionRank('imperial', standing.imperial);
    const rebelRank = computeFactionRank('rebel', standing.rebel);
    const pvpDecoded = safeDecodePvpFlags(standing.pvpFlagsRaw) ?? encodePvpFlagsFromStatus(standing.status, standing.faction);

    const npcList = Array.from(npcFactions, ([name, value]) => ({ name, value }))
      .sort((a, b) => compareText(a.name.toLowerCase(), b.name.toLowerCase()));

    const allBaseViews = Array.from(bases.values(), (b) => buildBaseView(b, effectiveNow))
      .sort((a, b) => compareText(a.planet, b.planet) || compareText(a.name.toLowerCase(), b.name.toLowerCase()));

    const filteredBases =
      planetFilter === 'all'
        ? allBaseViews
        : allBaseViews.filter((b) => b.planet === planetFilter);

    const allRegions = [];
    const planetSet = new Set(KNOWN_PLANETS);
    for (const def of regionDefs.values()) {
      planetSet.add(def.planet);
      const modelRegion = gcwStatus.getRegion(def.key);
      const impPct = modelRegion ? modelRegion.imperialPercent : 50;
      const rebPct = modelRegion ? modelRegion.rebelPercent : 50;
      const controller = modelRegion ? modelRegion.controller : 'neutral';
      const contested = modelRegion ? modelRegion.contested : true;
      allRegions.push({
        key: def.key,
        planet: def.planet,
        name: def.name,
        x: def.x,
        z: def.z,
        size: def.size,
        imperialPercent: impPct,
        rebelPercent: rebPct,
        controller,
        contested,
      });
    }
    for (const b of allBaseViews) planetSet.add(b.planet);
    allRegions.sort((a, b) => compareText(a.planet, b.planet) || compareText(a.name.toLowerCase(), b.name.toLowerCase()));

    const filteredRegions =
      planetFilter === 'all'
        ? allRegions
        : allRegions.filter((r) => r.planet === planetFilter);

    const planets = [];
    for (const planet of [...planetSet].sort(compareText)) {
      const summary = gcwStatus.getPlanetSummary(planet);
      const groupOverride = planetGroupControl.get(planet) ?? null;
      const imperialPercent = groupOverride ? groupOverride.imperialPercent : summary.imperialPercent;
      const rebelPercent = groupOverride ? groupOverride.rebelPercent : summary.rebelPercent;
      const controller = groupOverride ? groupOverride.controller : summary.controller;
      const planetBases = allBaseViews.filter((b) => b.planet === planet);
      const bonus = computePlanetaryBonus(imperialPercent, rebelPercent, controller);
      planets.push({
        planet,
        regionCount: summary.regionCount,
        contestedCount: summary.contestedCount,
        imperialPercent,
        rebelPercent,
        controller,
        baseCount: planetBases.length,
        openBaseCount: planetBases.filter((b) => b.vulnerability.state === 'open').length,
        bonus,
      });
    }

    const groupList = Array.from(groups.values(), (g) => ({
      key: g.key,
      group: g.group,
      rebel: g.rebel,
      imperial: g.imperial,
      rebelPercent: g.rebelPercent,
      imperialPercent: g.imperialPercent,
      controller: g.controller,
      scores: g.scores.map((s) => ({ ...s })),
    })).sort((a, b) => compareText(a.group.toLowerCase(), b.group.toLowerCase()));

    const vulnerabilityTimers = filteredBases
      .map((b) => ({
        baseId: b.id,
        name: b.name,
        planet: b.planet,
        faction: b.faction,
        objectTag: b.objectTag,
        ...b.vulnerability,
      }))
      .sort((a, b) => {
        const orderDiff = (VULNERABILITY_ORDER[a.state] ?? 9) - (VULNERABILITY_ORDER[b.state] ?? 9);
        if (orderDiff !== 0) return orderDiff;
        if (a.state === 'open') return a.remainingMs - b.remainingMs;
        if (a.state === 'upcoming') return (a.startsInMs ?? Infinity) - (b.startsInMs ?? Infinity);
        if (a.state === 'cooldown') return a.cooldownRemainingMs - b.cooldownRemainingMs;
        return compareText(a.name.toLowerCase(), b.name.toLowerCase());
      });

    const activePlanetSummary =
      planetFilter !== 'all'
        ? planets.find((p) => p.planet === planetFilter) ?? null
        : null;

    const selectedBase = selectedBaseId
      ? allBaseViews.find((b) => b.id === selectedBaseId) ?? null
      : null;

    const rangeSpan = pointMax - pointMin;
    const imperialRatio = rangeSpan > 0 ? clamp(standing.imperial / pointMax, 0, 1) : 0;
    const rebelRatio = rangeSpan > 0 ? clamp(standing.rebel / pointMax, 0, 1) : 0;

    return deepFreeze({
      nowMs: effectiveNow,
      planetFilter,
      selectedBaseId: selectedBase ? selectedBase.id : null,
      selectedBase,
      standing: {
        faction: standing.faction,
        status: standing.status,
        pvpFlags: { ...pvpDecoded },
        imperial: standing.imperial,
        rebel: standing.rebel,
        criminal: standing.criminal,
        pointMin,
        pointMax,
        imperialRank,
        rebelRank,
        imperialRatio: Math.round(imperialRatio * 1_000) / 1_000,
        rebelRatio: Math.round(rebelRatio * 1_000) / 1_000,
        npcFactions: npcList,
      },
      bases: filteredBases,
      allBaseCount: allBaseViews.length,
      regions: filteredRegions,
      planets,
      groups: groupList,
      vulnerabilityTimers,
      activePlanetBonus: activePlanetSummary ? activePlanetSummary.bonus : computePlanetaryBonus(50, 50, 'neutral'),
      stats: { ...stats },
    });
  }

  function applyPacket(bytes) {
    if (!isByteView(bytes)) {
      stats.packetsInvalid += 1;
      return fail('invalid_packet', 'Packet must be a non-detached Uint8Array.');
    }
    let parsed = undefined;
    try {
      parsed = parseParityObjectMessage(bytes);
      if (parsed === undefined) {
        parsed = parseParityMessage(bytes);
      }
    } catch {
      // Fall back to direct domain decoders only for malformed-routing checks
      try {
        parsed = parseExtObjectMessage(bytes) ?? undefined;
      } catch {
        parsed = undefined;
      }
      if (parsed === undefined) {
        try {
          parsed = parseCharacterMessage(bytes) ?? undefined;
        } catch {
          parsed = undefined;
        }
      }
      if (parsed === undefined) {
        try {
          parsed = parseGcwRegionsRsp(bytes);
        } catch {
          try {
            parsed = parseGcwGroupsRsp(bytes);
          } catch {
            stats.packetsInvalid += 1;
            return fail('protocol_error', 'Failed to decode packet.');
          }
        }
      }
    }
    if (!parsed) {
      stats.packetsIgnored += 1;
      return Object.freeze({ ok: true, handled: false, reason: 'unrecognized_opcode' });
    }
    const result = applyMessageInternal(parsed);
    if (result.handled) stats.packetsApplied += 1;
    else stats.packetsIgnored += 1;
    return result;
  }

  function applyMessage(msg) {
    return applyMessageInternal(msg);
  }

  function tick(nowMs) {
    const candidate = nowMs !== undefined ? safeFinite(nowMs, null) : readClock();
    if (candidate === null) {
      return Object.freeze({ ok: false, code: 'invalid_clock', nowMs: currentNowMs });
    }
    const prevNow = currentNowMs;
    currentNowMs = candidate;
    const transitioned = recordVulnStates(currentNowMs);
    if (transitioned || prevNow !== currentNowMs) {
      notify();
    }
    return Object.freeze({ ok: true, nowMs: currentNowMs, transitioned });
  }

  function upsertBase(base) {
    const updated = upsertBaseInternal(base);
    if (!updated) return Object.freeze({ ok: false, code: 'invalid_or_full_base' });
    notify();
    return Object.freeze({ ok: true, baseId: updated.id, base: deepFreeze(buildBaseView(updated, currentNowMs)) });
  }

  function setPlanetFilter(planet) {
    const next = normalizePlanetOrAll(planet);
    if (next !== planetFilter) {
      planetFilter = next;
      notify();
    }
    return Object.freeze({ ok: true, planetFilter });
  }

  function selectBase(baseId) {
    if (baseId === null || baseId === undefined || baseId === '') {
      selectedBaseId = null;
      notify();
      return Object.freeze({ ok: true, selectedBaseId: null });
    }
    const key = toSafeKey(baseId, 'base');
    if (!key || !bases.has(key)) {
      return Object.freeze({ ok: false, code: 'unknown_base', selectedBaseId });
    }
    selectedBaseId = key;
    notify();
    return Object.freeze({ ok: true, selectedBaseId });
  }

  function setFactionStatus(status) {
    let nextStatus = standing.status;
    let nextFaction = standing.faction;
    let nextPvpRaw = null;

    if (typeof status === 'string') {
      const lower = status.trim().toLowerCase();
      if (!FACTION_STATUS_SET.has(lower)) {
        return Object.freeze({ ok: false, code: 'invalid_status' });
      }
      nextStatus = lower;
    } else if (isPlainObject(status)) {
      if (status.faction !== undefined) {
        nextFaction = normalizeFaction(status.faction, standing.faction);
      }
      if (status.status !== undefined) {
        const lower = String(status.status).trim().toLowerCase();
        if (!FACTION_STATUS_SET.has(lower)) {
          return Object.freeze({ ok: false, code: 'invalid_status' });
        }
        nextStatus = lower;
      }
      if (status.pvpFlags !== undefined) {
        const decoded = safeDecodePvpFlags(status.pvpFlags);
        if (!decoded) return Object.freeze({ ok: false, code: 'invalid_pvp_flags' });
        nextPvpRaw = decoded.raw;
        if (status.status === undefined) {
          nextStatus = derivePvpStatusFromFlags(decoded, nextStatus);
        }
      }
    } else {
      return Object.freeze({ ok: false, code: 'invalid_status' });
    }

    standing.faction = nextFaction;
    standing.status = nextStatus;
    standing.pvpFlagsRaw =
      nextPvpRaw !== null ? nextPvpRaw : encodePvpFlagsFromStatus(nextStatus, nextFaction).raw;
    stats.factionUpdates += 1;
    notify();
    return Object.freeze({
      ok: true,
      faction: standing.faction,
      status: standing.status,
      pvpFlags: deepFreeze(safeDecodePvpFlags(standing.pvpFlagsRaw)),
    });
  }

  function recordFactionPoints(delta) {
    let clamped = false;
    const applyOne = (current, change, min, max) => {
      const raw = current + change;
      const next = clamp(raw, min, max);
      if (next !== raw) clamped = true;
      return next;
    };

    if (typeof delta === 'number') {
      if (!Number.isFinite(delta)) {
        return Object.freeze({ ok: false, code: 'non_finite_delta' });
      }
      if (standing.faction === 'imperial') {
        standing.imperial = applyOne(standing.imperial, delta, pointMin, pointMax);
      } else if (standing.faction === 'rebel') {
        standing.rebel = applyOne(standing.rebel, delta, pointMin, pointMax);
      } else {
        return Object.freeze({ ok: false, code: 'unaligned_faction' });
      }
    } else if (isPlainObject(delta)) {
      const hasImperial = delta.imperial !== undefined;
      const hasRebel = delta.rebel !== undefined;
      const hasCriminal = delta.criminal !== undefined;
      const hasNpc = isPlainObject(delta.npc);
      if (hasImperial && !Number.isFinite(delta.imperial)) {
        return Object.freeze({ ok: false, code: 'non_finite_delta' });
      }
      if (hasRebel && !Number.isFinite(delta.rebel)) {
        return Object.freeze({ ok: false, code: 'non_finite_delta' });
      }
      if (hasCriminal && !Number.isFinite(delta.criminal)) {
        return Object.freeze({ ok: false, code: 'non_finite_delta' });
      }
      let npcName = '';
      let npcVal = null;
      if (hasNpc) {
        npcName = sanitizeText(delta.npc.name, 64);
        npcVal = safeFinite(delta.npc.value, null);
        if (!npcName || isForbiddenKey(npcName) || npcVal === null) {
          return Object.freeze({ ok: false, code: 'invalid_npc_delta' });
        }
      }

      let applied = false;
      if (hasImperial) {
        standing.imperial = applyOne(standing.imperial, delta.imperial, pointMin, pointMax);
        applied = true;
      }
      if (hasRebel) {
        standing.rebel = applyOne(standing.rebel, delta.rebel, pointMin, pointMax);
        applied = true;
      }
      if (hasCriminal) {
        standing.criminal = applyOne(
          standing.criminal,
          delta.criminal,
          FACTION_GCW_LIMITS.minCriminalPoints,
          FACTION_GCW_LIMITS.maxCriminalPoints,
        );
        applied = true;
      }
      if (hasNpc && (npcFactions.has(npcName) || npcFactions.size < maxNpcFactions)) {
        const prev = npcFactions.get(npcName) ?? 0;
        npcFactions.set(
          npcName,
          applyOne(prev, npcVal, FACTION_GCW_LIMITS.minNpcStanding, FACTION_GCW_LIMITS.maxNpcStanding),
        );
        applied = true;
      }
      if (!applied) return Object.freeze({ ok: false, code: 'empty_delta' });
    } else {
      return Object.freeze({ ok: false, code: 'invalid_delta' });
    }

    stats.factionUpdates += 1;
    notify();
    return Object.freeze({
      ok: true,
      clamped,
      imperial: standing.imperial,
      rebel: standing.rebel,
      criminal: standing.criminal,
    });
  }

  function getSnapshot(nowMs) {
    const targetNow = nowMs !== undefined ? safeFinite(nowMs, currentNowMs) : currentNowMs;
    return buildSnapshot(targetNow);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) return () => {};
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    currentNowMs = safeFinite(options.initialNowMs, readClock());
    gcwStatus = new GcwStatusModel({
      maxHistory: SWG_GCW_LIMITS.maxHistoryEntries,
      clock: () => Math.max(0, currentNowMs),
    });
    bases.clear();
    regionDefs.clear();
    planetGroupControl.clear();
    groups.clear();
    npcFactions.clear();
    lastBaseVulnStates.clear();
    planetFilter = options.planetFilter ? normalizePlanetOrAll(options.planetFilter) : 'all';
    selectedBaseId = null;
    standing = createInitialStanding(options);
    stats = createInitialStats();
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    tick,
    upsertBase,
    setPlanetFilter,
    selectBase,
    setFactionStatus,
    recordFactionPoints,
    getSnapshot,
    subscribe,
    reset,
  });
}

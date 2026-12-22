// Live Guild War Diplomacy, Alliances & Enemy Killboard runtime.
// Reuses:
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage)
//   - lib/parity/object-baselines.js (OBJECT_TAGS, BASELINE_PACKAGE_IDS, mergeAutoDeltaSet)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS for GILD/DLIG)
//   - lib/parity/ui-mediators-wave2.js (GuildRosterModel, SWG_GUILD_PERMISSIONS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//
// Pure, zero-host-path ESM: zero Node built-in imports, zero Node binary globals, zero DOM globals.
import { parseParityMessage, parseParityObjectMessage } from './index.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  mergeAutoDeltaSet,
} from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import { GuildRosterModel, SWG_GUILD_PERMISSIONS } from './ui-mediators-wave2.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const DIPLOMACY_STATES = Object.freeze({
  NEUTRAL: 'neutral',
  WAR_PENDING: 'warPending',
  AT_WAR: 'atWar',
  PEACE_OFFERED: 'peaceOffered',
  ALLIED: 'allied',
});

export const DIPLOMACY_STATE_LIST = Object.freeze([
  DIPLOMACY_STATES.NEUTRAL,
  DIPLOMACY_STATES.WAR_PENDING,
  DIPLOMACY_STATES.AT_WAR,
  DIPLOMACY_STATES.PEACE_OFFERED,
  DIPLOMACY_STATES.ALLIED,
]);

export const DIPLOMACY_LIMITS = Object.freeze({
  defaultMaxGuilds: 128,
  maxGuildsCap: 1024,
  defaultMaxCombatants: 256,
  maxCombatantsCap: 2048,
  defaultMaxKillFeed: 200,
  maxKillFeedCap: 1000,
  defaultMaxAbbrevs: 256,
  maxAbbrevsCap: 2048,
  defaultMaxRosterMembers: 500,
  maxRosterMembersCap: 2000,
  defaultMaxSubscribers: 64,
  maxSubscribersCap: 256,
  maxNameLength: 48,
  maxSearchLength: 64,
  maxNowMs: 8_640_000_000_000_000,
});

export const DEFAULT_DIPLOMACY_FILTER = Object.freeze({
  search: '',
  state: 'all',
  activeOnly: false,
  warTag: '',
  sortBy: 'tag',
  sortDir: 'asc',
});

const VALID_STATE_SET = new Set(DIPLOMACY_STATE_LIST);
const VALID_FILTER_STATES = new Set(['all', ...DIPLOMACY_STATE_LIST]);
const VALID_SORT_KEYS = new Set(['tag', 'state', 'kills', 'duration', 'updatedAt']);
const VALID_DIRECTIONS = new Set(['outgoing', 'incoming']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const GILD_SCHEMA_READY = Boolean(
  EXT_OBJECT_SCHEMAS[OBJECT_TAGS.GILD]?.[BASELINE_PACKAGE_IDS.SHARED] &&
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.GILD]?.[BASELINE_PACKAGE_IDS.SHARED_NP],
);

const STATE_ORDER = Object.freeze({
  [DIPLOMACY_STATES.AT_WAR]: 0,
  [DIPLOMACY_STATES.PEACE_OFFERED]: 1,
  [DIPLOMACY_STATES.WAR_PENDING]: 2,
  [DIPLOMACY_STATES.ALLIED]: 3,
  [DIPLOMACY_STATES.NEUTRAL]: 4,
});

function isForbiddenKey(value) {
  if (typeof value !== 'string') return true;
  return FORBIDDEN_KEYS.has(value) || FORBIDDEN_KEYS.has(value.toLowerCase());
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function sanitizeText(input, maxLength = DIPLOMACY_LIMITS.maxNameLength) {
  if (typeof input !== 'string') return '';
  const cleaned = input
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizeGuildTag(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) {
    return null;
  }
  const upper = trimmed.toUpperCase();
  if (isForbiddenKey(upper)) return null;
  return upper;
}

function normalizeCombatantName(raw) {
  const cleaned = sanitizeText(raw, DIPLOMACY_LIMITS.maxNameLength);
  if (!cleaned || isForbiddenKey(cleaned)) return null;
  return cleaned;
}

function toCombatantKey(name) {
  const lower = name.toLowerCase();
  if (isForbiddenKey(lower)) return null;
  return `p:${lower}`;
}

function toBoundedCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  if (truncated < min) return min;
  if (truncated > max) return max;
  return truncated;
}

function toOptionalPositiveMs(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.trunc(value);
}

function isValidByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function computeKdRatio(kills, deaths) {
  if (deaths <= 0) return kills;
  return Math.round((kills / deaths) * 100) / 100;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]]);
    }
  }
  return Object.freeze(value);
}

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function createGuildWarDiplomacyRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  let lastNowMs = 0;
  const clockFn = typeof options.clock === 'function' ? options.clock : () => lastNowMs;

  const maxGuilds = toBoundedCap(
    options.maxGuilds,
    DIPLOMACY_LIMITS.defaultMaxGuilds,
    1,
    DIPLOMACY_LIMITS.maxGuildsCap,
  );
  const maxCombatants = toBoundedCap(
    options.maxCombatants,
    DIPLOMACY_LIMITS.defaultMaxCombatants,
    1,
    DIPLOMACY_LIMITS.maxCombatantsCap,
  );
  const maxKillFeed = toBoundedCap(
    options.maxKillFeed,
    DIPLOMACY_LIMITS.defaultMaxKillFeed,
    1,
    DIPLOMACY_LIMITS.maxKillFeedCap,
  );
  const maxAbbrevs = toBoundedCap(
    options.maxAbbrevs,
    DIPLOMACY_LIMITS.defaultMaxAbbrevs,
    1,
    DIPLOMACY_LIMITS.maxAbbrevsCap,
  );
  const maxRosterMembers = toBoundedCap(
    options.maxRosterMembers,
    DIPLOMACY_LIMITS.defaultMaxRosterMembers,
    1,
    DIPLOMACY_LIMITS.maxRosterMembersCap,
  );
  const maxSubscribers = toBoundedCap(
    options.maxSubscribers,
    DIPLOMACY_LIMITS.defaultMaxSubscribers,
    1,
    DIPLOMACY_LIMITS.maxSubscribersCap,
  );

  const warPendingTimeoutMs = toOptionalPositiveMs(options.warPendingTimeoutMs);
  const peaceOfferTimeoutMs = toOptionalPositiveMs(options.peaceOfferTimeoutMs);

  let initialOwnTag = normalizeGuildTag(options.ownGuildTag);
  let initialOwnName = sanitizeText(options.ownGuildName, DIPLOMACY_LIMITS.maxNameLength);

  let ownGuildTag = initialOwnTag;
  let ownGuildName = initialOwnName;
  let initializedClock = false;

  const roster = new GuildRosterModel({ maxMembers: maxRosterMembers });
  const guilds = new Map();
  const combatants = new Map();
  let killFeed = [];
  let gildAbbrevsState = { set: new Set(), revision: 0 };
  let killSeq = 0;
  let warSeq = 0;

  let filter = { ...DEFAULT_DIPLOMACY_FILTER };
  const subscribers = new Set();

  const stats = {
    packetsApplied: 0,
    packetsIgnored: 0,
    messagesApplied: 0,
    messagesRejected: 0,
    killsRecorded: 0,
    transitions: 0,
    invalidInputs: 0,
  };

  function readNow(explicitNowMs) {
    let raw;
    if (explicitNowMs !== undefined) {
      raw = explicitNowMs;
    } else {
      try {
        raw = clockFn();
      } catch {
        raw = lastNowMs;
      }
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw > DIPLOMACY_LIMITS.maxNowMs) {
      return lastNowMs;
    }
    const clamped = raw < 0 ? 0 : raw;
    if (!initializedClock) {
      initializedClock = true;
      lastNowMs = clamped;
      return lastNowMs;
    }
    if (clamped < lastNowMs) {
      return lastNowMs;
    }
    lastNowMs = clamped;
    return lastNowMs;
  }

  function peekNow(explicitNowMs) {
    if (explicitNowMs === undefined) {
      return readNow(undefined);
    }
    if (typeof explicitNowMs !== 'number' || !Number.isFinite(explicitNowMs) || explicitNowMs > DIPLOMACY_LIMITS.maxNowMs) {
      return lastNowMs;
    }
    const clamped = explicitNowMs < 0 ? 0 : explicitNowMs;
    return clamped < lastNowMs ? lastNowMs : clamped;
  }

  function makeGuildRecord(tag, now) {
    return {
      tag,
      name: tag,
      state: DIPLOMACY_STATES.NEUTRAL,
      pendingDirection: null,
      warId: null,
      warPendingAtMs: null,
      warStartedAtMs: null,
      peaceOfferedAtMs: null,
      lastPeaceAtMs: null,
      alliedSinceMs: null,
      totalWarDurationMs: 0,
      warsCompleted: 0,
      kills: 0,
      deaths: 0,
      updatedAtMs: now,
    };
  }

  function ensureGuild(tag, now, nameOverride = '') {
    const existing = guilds.get(tag);
    if (existing) {
      if (nameOverride && nameOverride !== existing.name) {
        existing.name = nameOverride;
        existing.updatedAtMs = now;
      }
      return existing;
    }
    if (guilds.size >= maxGuilds) return null;
    const record = makeGuildRecord(tag, now);
    if (nameOverride) record.name = nameOverride;
    guilds.set(tag, record);
    return record;
  }

  function ensureCombatant(name, now) {
    const key = toCombatantKey(name);
    if (!key) return null;
    const existing = combatants.get(key);
    if (existing) {
      existing.name = name;
      return existing;
    }
    if (combatants.size >= maxCombatants) {
      // Evict the oldest-updated combatant deterministically.
      let evictKey = null;
      let evictTs = Infinity;
      for (const [k, entry] of combatants) {
        if (entry.lastEventAtMs < evictTs) {
          evictTs = entry.lastEventAtMs;
          evictKey = k;
        }
      }
      if (evictKey !== null) {
        combatants.delete(evictKey);
      } else {
        return null;
      }
    }
    const created = {
      key,
      name,
      kills: 0,
      deaths: 0,
      currentStreak: 0,
      bestStreak: 0,
      lastWarTag: null,
      lastEventAtMs: now,
    };
    combatants.set(key, created);
    return created;
  }

  function finalizeActiveWar(entry, now) {
    if (entry.warStartedAtMs !== null) {
      entry.totalWarDurationMs += Math.max(0, now - entry.warStartedAtMs);
      entry.warsCompleted += 1;
    }
    entry.warId = null;
    entry.warPendingAtMs = null;
    entry.warStartedAtMs = null;
    entry.peaceOfferedAtMs = null;
    entry.pendingDirection = null;
    entry.lastPeaceAtMs = now;
  }

  function serializeGuildEntry(entry, now) {
    const warDurationMs =
      entry.warStartedAtMs !== null &&
      (entry.state === DIPLOMACY_STATES.AT_WAR || entry.state === DIPLOMACY_STATES.PEACE_OFFERED)
        ? Math.max(0, now - entry.warStartedAtMs)
        : 0;
    const warPendingDurationMs =
      entry.warPendingAtMs !== null && entry.state === DIPLOMACY_STATES.WAR_PENDING
        ? Math.max(0, now - entry.warPendingAtMs)
        : 0;
    const peaceOfferDurationMs =
      entry.peaceOfferedAtMs !== null && entry.state === DIPLOMACY_STATES.PEACE_OFFERED
        ? Math.max(0, now - entry.peaceOfferedAtMs)
        : 0;
    const allianceDurationMs =
      entry.alliedSinceMs !== null && entry.state === DIPLOMACY_STATES.ALLIED
        ? Math.max(0, now - entry.alliedSinceMs)
        : 0;

    return {
      tag: entry.tag,
      name: entry.name,
      state: entry.state,
      pendingDirection: entry.pendingDirection,
      warId: entry.warId,
      warPendingAtMs: entry.warPendingAtMs,
      warStartedAtMs: entry.warStartedAtMs,
      peaceOfferedAtMs: entry.peaceOfferedAtMs,
      lastPeaceAtMs: entry.lastPeaceAtMs,
      alliedSinceMs: entry.alliedSinceMs,
      warDurationMs,
      warPendingDurationMs,
      peaceOfferDurationMs,
      allianceDurationMs,
      totalWarDurationMs: entry.totalWarDurationMs + warDurationMs,
      warsCompleted: entry.warsCompleted,
      kills: entry.kills,
      deaths: entry.deaths,
      updatedAtMs: entry.updatedAtMs,
    };
  }

  function buildSnapshot(explicitNowMs) {
    const now = peekNow(explicitNowMs);

    const allEntries = [];
    let neutralCount = 0;
    let warPendingCount = 0;
    let atWarCount = 0;
    let peaceOfferedCount = 0;
    let alliedCount = 0;

    for (const entry of guilds.values()) {
      const view = serializeGuildEntry(entry, now);
      allEntries.push(view);
      if (view.state === DIPLOMACY_STATES.NEUTRAL) neutralCount += 1;
      else if (view.state === DIPLOMACY_STATES.WAR_PENDING) warPendingCount += 1;
      else if (view.state === DIPLOMACY_STATES.AT_WAR) atWarCount += 1;
      else if (view.state === DIPLOMACY_STATES.PEACE_OFFERED) peaceOfferedCount += 1;
      else if (view.state === DIPLOMACY_STATES.ALLIED) alliedCount += 1;
    }

    const searchLower = filter.search.toLowerCase();
    const filteredEntries = allEntries.filter((entry) => {
      if (filter.state !== 'all' && entry.state !== filter.state) return false;
      if (
        filter.activeOnly &&
        entry.state !== DIPLOMACY_STATES.WAR_PENDING &&
        entry.state !== DIPLOMACY_STATES.AT_WAR &&
        entry.state !== DIPLOMACY_STATES.PEACE_OFFERED
      ) {
        return false;
      }
      if (searchLower) {
        const hay = `${entry.tag} ${entry.name} ${entry.state}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const sortDir = filter.sortDir === 'desc' ? -1 : 1;
    filteredEntries.sort((a, b) => {
      let cmp = 0;
      if (filter.sortBy === 'state') cmp = STATE_ORDER[a.state] - STATE_ORDER[b.state];
      else if (filter.sortBy === 'kills') cmp = a.kills - b.kills;
      else if (filter.sortBy === 'duration') cmp = a.warDurationMs - b.warDurationMs;
      else if (filter.sortBy === 'updatedAt') cmp = a.updatedAtMs - b.updatedAtMs;
      else cmp = compareText(a.tag, b.tag);
      return (cmp || compareText(a.tag, b.tag)) * sortDir;
    });

    const wars = allEntries
      .filter(
        (e) =>
          e.state === DIPLOMACY_STATES.WAR_PENDING ||
          e.state === DIPLOMACY_STATES.AT_WAR ||
          e.state === DIPLOMACY_STATES.PEACE_OFFERED,
      )
      .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || compareText(a.tag, b.tag));

    const alliances = allEntries
      .filter((e) => e.state === DIPLOMACY_STATES.ALLIED)
      .sort((a, b) => compareText(a.tag, b.tag));

    const neutralGuilds = allEntries
      .filter((e) => e.state === DIPLOMACY_STATES.NEUTRAL)
      .sort((a, b) => compareText(a.tag, b.tag));

    const warTagFilter = filter.warTag;
    const filteredFeed = killFeed.filter((ev) => {
      if (warTagFilter && ev.warTag !== warTagFilter) return false;
      if (searchLower) {
        const hay = `${ev.warTag} ${ev.killer} ${ev.victim}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const combatantList = [];
    let totalDeaths = 0;
    for (const c of combatants.values()) {
      totalDeaths += c.deaths;
      if (warTagFilter && c.lastWarTag !== warTagFilter) continue;
      if (searchLower && !c.name.toLowerCase().includes(searchLower)) continue;
      combatantList.push({
        key: c.key,
        name: c.name,
        kills: c.kills,
        deaths: c.deaths,
        kdRatio: computeKdRatio(c.kills, c.deaths),
        currentStreak: c.currentStreak,
        bestStreak: c.bestStreak,
        lastWarTag: c.lastWarTag,
        lastEventAtMs: c.lastEventAtMs,
      });
    }
    combatantList.sort(
      (a, b) =>
        b.kills - a.kills ||
        a.deaths - b.deaths ||
        b.bestStreak - a.bestStreak ||
        compareText(a.name.toLowerCase(), b.name.toLowerCase()),
    );

    const byWarTag = {};
    for (const entry of allEntries) {
      if (entry.kills > 0 || entry.state !== DIPLOMACY_STATES.NEUTRAL) {
        if (!isForbiddenKey(entry.tag)) {
          byWarTag[entry.tag] = entry.kills;
        }
      }
    }

    const rosterMembers = roster.query({ sortBy: 'name', sortDir: 'asc' });
    const guildAbbrevs = [...gildAbbrevsState.set]
      .filter((raw) => Boolean(normalizeGuildTag(raw)))
      .sort(compareText);

    return deepFreeze({
      nowMs: now,
      ownGuildTag,
      ownGuildName,
      schema: {
        gildTag: OBJECT_TAGS.GILD,
        gildSchemaReady: GILD_SCHEMA_READY,
        safeKeyPattern: SAFE_KEY_RE.source,
      },
      diplomacy: filteredEntries,
      wars,
      alliances,
      neutralGuilds,
      killboard: {
        entries: filteredFeed.map((ev) => ({ ...ev })),
        combatants: combatantList,
        totalKills: killSeq,
        byWarTag,
      },
      guildAbbrevs,
      roster: {
        count: rosterMembers.length,
        members: rosterMembers.map((m) => ({
          ...m,
          canDeclareWar: (m.permissions & SWG_GUILD_PERMISSIONS.WAR) !== 0,
        })),
      },
      filter: { ...filter },
      summary: {
        totalGuilds: allEntries.length,
        neutralCount,
        warPendingCount,
        atWarCount,
        peaceOfferedCount,
        alliedCount,
        activeConflictCount: warPendingCount + atWarCount + peaceOfferedCount,
        totalKills: killSeq,
        totalDeaths,
        totalCombatants: combatants.size,
        abbrevCount: guildAbbrevs.length,
      },
      stats: { ...stats },
    });
  }

  function notify(now) {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(now);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber failures so runtime invariants remain intact.
      }
    }
  }

  function applyTimeouts(now) {
    let changed = false;
    for (const entry of guilds.values()) {
      if (
        warPendingTimeoutMs !== null &&
        entry.state === DIPLOMACY_STATES.WAR_PENDING &&
        entry.warPendingAtMs !== null &&
        now - entry.warPendingAtMs >= warPendingTimeoutMs
      ) {
        entry.state = DIPLOMACY_STATES.NEUTRAL;
        entry.warPendingAtMs = null;
        entry.pendingDirection = null;
        entry.updatedAtMs = now;
        stats.transitions += 1;
        changed = true;
      } else if (
        peaceOfferTimeoutMs !== null &&
        entry.state === DIPLOMACY_STATES.PEACE_OFFERED &&
        entry.peaceOfferedAtMs !== null &&
        now - entry.peaceOfferedAtMs >= peaceOfferTimeoutMs
      ) {
        entry.state = DIPLOMACY_STATES.AT_WAR;
        entry.peaceOfferedAtMs = null;
        entry.pendingDirection = null;
        entry.updatedAtMs = now;
        stats.transitions += 1;
        changed = true;
      }
    }
    return changed;
  }

  function declareWarInternal(rawTag, direction = 'outgoing', explicitNowMs) {
    const tag = normalizeGuildTag(rawTag);
    if (!tag || (ownGuildTag && tag === ownGuildTag)) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'invalid-guild-tag', tag: null });
    }
    const dir = VALID_DIRECTIONS.has(direction) ? direction : 'outgoing';
    const now = readNow(explicitNowMs);
    applyTimeouts(now);

    const entry = ensureGuild(tag, now);
    if (!entry) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'guild-cap-reached', tag });
    }

    if (entry.state === DIPLOMACY_STATES.AT_WAR) {
      return Object.freeze({ ok: false, reason: 'already-at-war', tag, state: entry.state });
    }

    if (entry.state === DIPLOMACY_STATES.WAR_PENDING) {
      // Mutual declaration from the opposite side immediately begins war.
      if (entry.pendingDirection && entry.pendingDirection !== dir) {
        warSeq += 1;
        entry.warId = `war_${warSeq}_${tag.toLowerCase()}`;
        entry.state = DIPLOMACY_STATES.AT_WAR;
        entry.warPendingAtMs = null;
        entry.warStartedAtMs = now;
        entry.pendingDirection = null;
        entry.updatedAtMs = now;
        stats.transitions += 1;
        notify(now);
        return Object.freeze({
          ok: true,
          tag,
          state: entry.state,
          warId: entry.warId,
          mutual: true,
        });
      }
      return Object.freeze({ ok: false, reason: 'war-already-pending', tag, state: entry.state });
    }

    if (entry.state === DIPLOMACY_STATES.PEACE_OFFERED) {
      // Re-declaring war cancels an open peace offer and returns to active war.
      entry.state = DIPLOMACY_STATES.AT_WAR;
      entry.peaceOfferedAtMs = null;
      entry.pendingDirection = null;
      entry.updatedAtMs = now;
      stats.transitions += 1;
      notify(now);
      return Object.freeze({ ok: true, tag, state: entry.state, warId: entry.warId });
    }

    const previousState = entry.state;
    if (entry.state === DIPLOMACY_STATES.ALLIED) {
      entry.alliedSinceMs = null;
    }
    entry.state = DIPLOMACY_STATES.WAR_PENDING;
    entry.pendingDirection = dir;
    entry.warPendingAtMs = now;
    entry.updatedAtMs = now;
    stats.transitions += 1;
    notify(now);
    return Object.freeze({
      ok: true,
      tag,
      previousState,
      state: entry.state,
      pendingDirection: dir,
    });
  }

  function acceptWarInternal(rawTag, explicitNowMs, authoritative = false) {
    const tag = normalizeGuildTag(rawTag);
    if (!tag) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'invalid-guild-tag', tag: null });
    }
    const now = readNow(explicitNowMs);
    applyTimeouts(now);

    const entry = guilds.get(tag);
    if (!entry || entry.state !== DIPLOMACY_STATES.WAR_PENDING) {
      return Object.freeze({
        ok: false,
        reason: 'war-not-pending',
        tag,
        state: entry?.state ?? DIPLOMACY_STATES.NEUTRAL,
      });
    }
    if (!authoritative && entry.pendingDirection === 'outgoing') {
      return Object.freeze({
        ok: false,
        reason: 'cannot-accept-own-offer',
        tag,
        state: entry.state,
      });
    }

    warSeq += 1;
    entry.warId = `war_${warSeq}_${tag.toLowerCase()}`;
    entry.state = DIPLOMACY_STATES.AT_WAR;
    entry.warPendingAtMs = null;
    entry.warStartedAtMs = now;
    entry.pendingDirection = null;
    entry.updatedAtMs = now;
    stats.transitions += 1;
    notify(now);
    return Object.freeze({ ok: true, tag, state: entry.state, warId: entry.warId });
  }

  function offerPeaceInternal(rawTag, direction = 'outgoing', explicitNowMs) {
    const tag = normalizeGuildTag(rawTag);
    if (!tag) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'invalid-guild-tag', tag: null });
    }
    const dir = VALID_DIRECTIONS.has(direction) ? direction : 'outgoing';
    const now = readNow(explicitNowMs);
    applyTimeouts(now);

    const entry = guilds.get(tag);
    if (!entry) {
      return Object.freeze({ ok: false, reason: 'not-at-war', tag, state: DIPLOMACY_STATES.NEUTRAL });
    }

    if (entry.state === DIPLOMACY_STATES.PEACE_OFFERED) {
      // Mutual peace offer from opposite side finalizes treaty immediately.
      if (entry.pendingDirection && entry.pendingDirection !== dir) {
        finalizeActiveWar(entry, now);
        entry.state = DIPLOMACY_STATES.NEUTRAL;
        entry.updatedAtMs = now;
        stats.transitions += 1;
        notify(now);
        return Object.freeze({ ok: true, tag, state: entry.state, mutual: true });
      }
      return Object.freeze({ ok: false, reason: 'peace-already-offered', tag, state: entry.state });
    }

    if (entry.state !== DIPLOMACY_STATES.AT_WAR) {
      return Object.freeze({ ok: false, reason: 'not-at-war', tag, state: entry.state });
    }

    entry.state = DIPLOMACY_STATES.PEACE_OFFERED;
    entry.peaceOfferedAtMs = now;
    entry.pendingDirection = dir;
    entry.updatedAtMs = now;
    stats.transitions += 1;
    notify(now);
    return Object.freeze({ ok: true, tag, state: entry.state, pendingDirection: dir });
  }

  function acceptPeaceInternal(rawTag, explicitNowMs, authoritative = false) {
    const tag = normalizeGuildTag(rawTag);
    if (!tag) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'invalid-guild-tag', tag: null });
    }
    const now = readNow(explicitNowMs);
    applyTimeouts(now);

    const entry = guilds.get(tag);
    if (!entry || entry.state !== DIPLOMACY_STATES.PEACE_OFFERED) {
      return Object.freeze({
        ok: false,
        reason: 'peace-not-offered',
        tag,
        state: entry?.state ?? DIPLOMACY_STATES.NEUTRAL,
      });
    }
    if (!authoritative && entry.pendingDirection === 'outgoing') {
      return Object.freeze({
        ok: false,
        reason: 'cannot-accept-own-offer',
        tag,
        state: entry.state,
      });
    }

    finalizeActiveWar(entry, now);
    entry.state = DIPLOMACY_STATES.NEUTRAL;
    entry.updatedAtMs = now;
    stats.transitions += 1;
    notify(now);
    return Object.freeze({ ok: true, tag, state: entry.state });
  }

  function setAllianceInternal(rawTag, active, explicitNowMs) {
    const tag = normalizeGuildTag(rawTag);
    if (!tag || (ownGuildTag && tag === ownGuildTag)) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'invalid-guild-tag', tag: null });
    }
    if (typeof active !== 'boolean') {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'invalid-alliance-flag', tag });
    }
    const now = readNow(explicitNowMs);
    applyTimeouts(now);

    const entry = active ? ensureGuild(tag, now) : guilds.get(tag);
    if (!entry) {
      if (!active) {
        return Object.freeze({
          ok: false,
          reason: 'not-allied',
          tag,
          state: DIPLOMACY_STATES.NEUTRAL,
        });
      }
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'guild-cap-reached', tag });
    }

    if (active) {
      if (entry.state === DIPLOMACY_STATES.ALLIED) {
        return Object.freeze({ ok: true, tag, state: entry.state, unchanged: true });
      }
      if (entry.state !== DIPLOMACY_STATES.NEUTRAL) {
        return Object.freeze({ ok: false, reason: 'active-conflict', tag, state: entry.state });
      }
      entry.state = DIPLOMACY_STATES.ALLIED;
      entry.alliedSinceMs = now;
      entry.updatedAtMs = now;
      stats.transitions += 1;
      notify(now);
      return Object.freeze({ ok: true, tag, state: entry.state });
    }

    if (entry.state !== DIPLOMACY_STATES.ALLIED) {
      return Object.freeze({ ok: false, reason: 'not-allied', tag, state: entry.state });
    }
    entry.state = DIPLOMACY_STATES.NEUTRAL;
    entry.alliedSinceMs = null;
    entry.updatedAtMs = now;
    stats.transitions += 1;
    notify(now);
    return Object.freeze({ ok: true, tag, state: entry.state });
  }

  function recordKillInternal(rawWarTag, rawKiller, rawVictim, explicitNowMs) {
    const warTag = normalizeGuildTag(rawWarTag);
    const killerName = normalizeCombatantName(rawKiller);
    const victimName = normalizeCombatantName(rawVictim);
    if (!warTag || !killerName || !victimName) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'invalid-kill-input' });
    }
    const killerKey = toCombatantKey(killerName);
    const victimKey = toCombatantKey(victimName);
    if (!killerKey || !victimKey || killerKey === victimKey) {
      stats.invalidInputs += 1;
      return Object.freeze({ ok: false, reason: 'self-kill' });
    }

    const now = readNow(explicitNowMs);
    applyTimeouts(now);

    const warEntry = guilds.get(warTag);
    if (
      !warEntry ||
      (warEntry.state !== DIPLOMACY_STATES.AT_WAR &&
        warEntry.state !== DIPLOMACY_STATES.PEACE_OFFERED)
    ) {
      return Object.freeze({
        ok: false,
        reason: 'not-at-war',
        warTag,
        state: warEntry?.state ?? DIPLOMACY_STATES.NEUTRAL,
      });
    }

    const killer = ensureCombatant(killerName, now);
    const victim = ensureCombatant(victimName, now);
    if (!killer || !victim) {
      return Object.freeze({ ok: false, reason: 'combatant-cap-reached', warTag });
    }

    killer.kills += 1;
    killer.currentStreak += 1;
    if (killer.currentStreak > killer.bestStreak) killer.bestStreak = killer.currentStreak;
    killer.lastWarTag = warTag;
    killer.lastEventAtMs = now;

    victim.deaths += 1;
    victim.currentStreak = 0;
    victim.lastWarTag = warTag;
    victim.lastEventAtMs = now;

    warEntry.kills += 1;
    warEntry.deaths += 1;
    warEntry.updatedAtMs = now;

    killSeq += 1;
    const event = {
      id: `kill_${killSeq}`,
      warTag,
      warId: warEntry.warId,
      killer: killer.name,
      victim: victim.name,
      killerStreak: killer.currentStreak,
      timestampMs: now,
    };

    killFeed.unshift(event);
    if (killFeed.length > maxKillFeed) {
      killFeed.length = maxKillFeed;
    }

    stats.killsRecorded += 1;
    notify(now);
    return Object.freeze({ ok: true, event: Object.freeze({ ...event }) });
  }

  function applyGildAbbrevs(update, now) {
    if (!update || typeof update !== 'object') return false;
    gildAbbrevsState = mergeAutoDeltaSet(gildAbbrevsState, update, { maxCount: maxAbbrevs });
    let changed = false;
    for (const rawAbbrev of gildAbbrevsState.set) {
      const tag = normalizeGuildTag(rawAbbrev);
      if (!tag || (ownGuildTag && tag === ownGuildTag)) continue;
      if (!guilds.has(tag)) {
        if (ensureGuild(tag, now)) {
          changed = true;
        }
      }
    }
    return changed;
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) {
      stats.messagesRejected += 1;
      return Object.freeze({ handled: false, reason: 'invalid-message' });
    }
    const type = Object.hasOwn(msg, 'type') ? msg.type : null;
    if (typeof type !== 'string' || isForbiddenKey(type)) {
      stats.messagesRejected += 1;
      return Object.freeze({ handled: false, reason: 'invalid-message-type' });
    }

    const explicitNow =
      Object.hasOwn(msg, 'nowMs') &&
      typeof msg.nowMs === 'number' &&
      Number.isFinite(msg.nowMs) &&
      msg.nowMs >= 0 &&
      msg.nowMs <= DIPLOMACY_LIMITS.maxNowMs
        ? msg.nowMs
        : undefined;
    const now = readNow(explicitNow);

    switch (type) {
      case 'GuildResponseMessage': {
        const name = Object.hasOwn(msg, 'guildName')
          ? sanitizeText(msg.guildName, DIPLOMACY_LIMITS.maxNameLength)
          : '';
        if (name) {
          ownGuildName = name;
        }
        const maybeTag = Object.hasOwn(msg, 'guildTag') ? normalizeGuildTag(msg.guildTag) : null;
        if (maybeTag) ownGuildTag = maybeTag;
        stats.messagesApplied += 1;
        notify(now);
        return Object.freeze({ handled: true, type });
      }

      case 'GuildWarDeclared':
      case 'GuildWarDeclare': {
        const tag = Object.hasOwn(msg, 'guildTag') ? msg.guildTag : msg.tag;
        const dir =
          Object.hasOwn(msg, 'direction') && VALID_DIRECTIONS.has(msg.direction)
            ? msg.direction
            : Object.hasOwn(msg, 'incoming') && msg.incoming === true
              ? 'incoming'
              : 'outgoing';
        const res = declareWarInternal(tag, dir, explicitNow);
        if (res.ok) stats.messagesApplied += 1;
        else stats.messagesRejected += 1;
        return Object.freeze({ handled: res.ok, type, result: res });
      }

      case 'GuildWarAccepted':
      case 'GuildWarAccept': {
        const tag = Object.hasOwn(msg, 'guildTag') ? msg.guildTag : msg.tag;
        const authoritative = type === 'GuildWarAccepted';
        const res = acceptWarInternal(tag, explicitNow, authoritative);
        if (res.ok) stats.messagesApplied += 1;
        else stats.messagesRejected += 1;
        return Object.freeze({ handled: res.ok, type, result: res });
      }

      case 'GuildPeaceOffered':
      case 'GuildPeaceOffer': {
        const tag = Object.hasOwn(msg, 'guildTag') ? msg.guildTag : msg.tag;
        const dir =
          Object.hasOwn(msg, 'direction') && VALID_DIRECTIONS.has(msg.direction)
            ? msg.direction
            : Object.hasOwn(msg, 'incoming') && msg.incoming === true
              ? 'incoming'
              : 'outgoing';
        const res = offerPeaceInternal(tag, dir, explicitNow);
        if (res.ok) stats.messagesApplied += 1;
        else stats.messagesRejected += 1;
        return Object.freeze({ handled: res.ok, type, result: res });
      }

      case 'GuildPeaceAccepted':
      case 'GuildPeaceAccept': {
        const tag = Object.hasOwn(msg, 'guildTag') ? msg.guildTag : msg.tag;
        const authoritative = type === 'GuildPeaceAccepted';
        const res = acceptPeaceInternal(tag, explicitNow, authoritative);
        if (res.ok) stats.messagesApplied += 1;
        else stats.messagesRejected += 1;
        return Object.freeze({ handled: res.ok, type, result: res });
      }

      case 'GuildAllianceUpdate':
      case 'GuildSetAlliance': {
        const tag = Object.hasOwn(msg, 'guildTag') ? msg.guildTag : msg.tag;
        const active = Object.hasOwn(msg, 'active') ? msg.active : undefined;
        const res = setAllianceInternal(tag, active, explicitNow);
        if (res.ok) stats.messagesApplied += 1;
        else stats.messagesRejected += 1;
        return Object.freeze({ handled: res.ok, type, result: res });
      }

      case 'GuildWarKill':
      case 'GuildKillRecorded': {
        const warTag = Object.hasOwn(msg, 'warTag') ? msg.warTag : msg.guildTag;
        const killer = Object.hasOwn(msg, 'killer') ? msg.killer : null;
        const victim = Object.hasOwn(msg, 'victim') ? msg.victim : null;
        const res = recordKillInternal(warTag, killer, victim, explicitNow);
        if (res.ok) stats.messagesApplied += 1;
        else stats.messagesRejected += 1;
        return Object.freeze({ handled: res.ok, type, result: res });
      }

      case 'GuildMemberUpdate': {
        const raw = Object.hasOwn(msg, 'member') ? msg.member : null;
        const added = isPlainObject(raw) ? roster.upsertMember(raw) : null;
        if (!added) {
          stats.messagesRejected += 1;
          return Object.freeze({ handled: false, type, reason: 'invalid-member' });
        }
        stats.messagesApplied += 1;
        notify(now);
        return Object.freeze({ handled: true, type, key: added.key });
      }

      case 'GuildMemberRemove': {
        const key = Object.hasOwn(msg, 'key') ? msg.key : null;
        const removed = typeof key === 'string' && !isForbiddenKey(key) && roster.removeMember(key);
        if (!removed) {
          stats.messagesRejected += 1;
          return Object.freeze({ handled: false, type, reason: 'member-not-found' });
        }
        stats.messagesApplied += 1;
        notify(now);
        return Object.freeze({ handled: true, type, key });
      }

      case 'BaselinesMessage':
      case 'DeltasMessage': {
        if (msg.wireTag !== OBJECT_TAGS.GILD || !isPlainObject(msg.fields)) {
          stats.messagesRejected += 1;
          return Object.freeze({ handled: false, type, reason: 'unsupported-object' });
        }
        if (Object.hasOwn(msg.fields, 'abbrevs')) {
          applyGildAbbrevs(msg.fields.abbrevs, now);
          stats.messagesApplied += 1;
          notify(now);
          return Object.freeze({ handled: true, type, wireTag: OBJECT_TAGS.GILD });
        }
        stats.messagesApplied += 1;
        return Object.freeze({ handled: true, type, wireTag: OBJECT_TAGS.GILD });
      }

      default:
        stats.messagesRejected += 1;
        return Object.freeze({ handled: false, type, reason: 'unhandled-message' });
    }
  }

  function applyPacket(bytes) {
    if (!isValidByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsIgnored += 1;
      return Object.freeze({ handled: false, reason: 'invalid-packet' });
    }
    const now = readNow(undefined);

    let objMsg;
    try {
      objMsg = parseParityObjectMessage(bytes);
    } catch {
      objMsg = undefined;
    }

    if (objMsg && objMsg.wireTag === OBJECT_TAGS.GILD && objMsg.supported && objMsg.fields) {
      let updated = false;
      if (Object.hasOwn(objMsg.fields, 'abbrevs')) {
        updated = applyGildAbbrevs(objMsg.fields.abbrevs, now) || true;
      }
      stats.packetsApplied += 1;
      if (updated) notify(now);
      return Object.freeze({ handled: true, type: objMsg.type, wireTag: OBJECT_TAGS.GILD });
    }

    let wireMsg;
    try {
      wireMsg = parseParityMessage(bytes);
    } catch {
      stats.packetsIgnored += 1;
      return Object.freeze({ handled: false, reason: 'parse-error' });
    }

    if (!wireMsg) {
      stats.packetsIgnored += 1;
      return Object.freeze({ handled: false, reason: 'unhandled-opcode' });
    }

    if (wireMsg.type === 'GuildResponseMessage') {
      stats.packetsApplied += 1;
      const res = applyMessage(wireMsg);
      return Object.freeze({ handled: res.handled, type: wireMsg.type });
    }

    stats.packetsIgnored += 1;
    return Object.freeze({ handled: false, reason: 'unhandled-opcode' });
  }

  function setFilter(nextFilter) {
    if (!isPlainObject(nextFilter)) {
      return Object.freeze({ ...filter });
    }
    const next = { ...filter };
    if (Object.hasOwn(nextFilter, 'search') && typeof nextFilter.search === 'string') {
      next.search = sanitizeText(nextFilter.search, DIPLOMACY_LIMITS.maxSearchLength);
    }
    if (Object.hasOwn(nextFilter, 'state') && VALID_FILTER_STATES.has(nextFilter.state)) {
      next.state = nextFilter.state;
    }
    if (Object.hasOwn(nextFilter, 'activeOnly') && typeof nextFilter.activeOnly === 'boolean') {
      next.activeOnly = nextFilter.activeOnly;
    }
    if (Object.hasOwn(nextFilter, 'warTag')) {
      if (nextFilter.warTag === '' || nextFilter.warTag === null) {
        next.warTag = '';
      } else {
        const tag = normalizeGuildTag(nextFilter.warTag);
        if (tag) next.warTag = tag;
      }
    }
    if (Object.hasOwn(nextFilter, 'sortBy') && VALID_SORT_KEYS.has(nextFilter.sortBy)) {
      next.sortBy = nextFilter.sortBy;
    }
    if (
      Object.hasOwn(nextFilter, 'sortDir') &&
      (nextFilter.sortDir === 'asc' || nextFilter.sortDir === 'desc')
    ) {
      next.sortDir = nextFilter.sortDir;
    }

    filter = next;
    notify(lastNowMs);
    return Object.freeze({ ...filter });
  }

  function tick(nowMs) {
    const prevNowMs = lastNowMs;
    const now = readNow(nowMs);
    const changed = applyTimeouts(now);
    const hasActiveTimers = guilds.size > 0 && now > prevNowMs;
    if (changed || hasActiveTimers) notify(now);
    return buildSnapshot(now);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscriber must be a function');
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError(`subscriber cap (${maxSubscribers}) exceeded`);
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
    ownGuildTag = initialOwnTag;
    ownGuildName = initialOwnName;
    guilds.clear();
    combatants.clear();
    killFeed = [];
    gildAbbrevsState = { set: new Set(), revision: 0 };
    killSeq = 0;
    warSeq = 0;
    filter = { ...DEFAULT_DIPLOMACY_FILTER };
    stats.packetsApplied = 0;
    stats.packetsIgnored = 0;
    stats.messagesApplied = 0;
    stats.messagesRejected = 0;
    stats.killsRecorded = 0;
    stats.transitions = 0;
    stats.invalidInputs = 0;
    const members = roster.query();
    for (const m of members) {
      roster.removeMember(m.key);
    }
    notify(lastNowMs);
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    declareWar(guildTag) {
      return declareWarInternal(guildTag, 'outgoing');
    },
    acceptWar(guildTag) {
      return acceptWarInternal(guildTag);
    },
    offerPeace(guildTag) {
      return offerPeaceInternal(guildTag, 'outgoing');
    },
    acceptPeace(guildTag) {
      return acceptPeaceInternal(guildTag);
    },
    setAlliance(guildTag, active) {
      return setAllianceInternal(guildTag, active);
    },
    recordKill(warTag, killer, victim) {
      return recordKillInternal(warTag, killer, victim);
    },
    setFilter,
    tick,
    getSnapshot(nowMs) {
      return buildSnapshot(nowMs);
    },
    subscribe,
    reset,
  });
}

// Live LFG, Community Friends/Ignore & Search runtime wired directly to:
//   - CommunitySocialModel (lib/parity/ui-mediators-tier6.js)
//   - chat-social-messages.js wire codecs (friend/ignore status & chat status)
//   - controller-wave7.js CM_characterMatchRetrieved (487) codec
//   - Unified parity dispatchers (lib/parity/index.js)
//
// Browser/Node-safe ESM: pure Uint8Array/DataView, zero node:* imports,
// zero Node binary globals, zero host paths, zero DOM globals.

import { opcode } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
} from './index.js';
import { CommunitySocialModel } from './ui-mediators-tier6.js';
import {
  CHAT_SOCIAL_MESSAGE_NAMES,
  parseChatSocialMessage,
} from './chat-social-messages.js';
import {
  CONTROLLER_WAVE7_CODES,
  parseCharacterMatchRetrieved,
} from './controller-wave7.js';

export const LFG_COMMUNITY_LIMITS = Object.freeze({
  maxListSize: 500,
  maxHistoryEntries: 64,
  maxMatches: 200,
  maxNameLength: 48,
  maxNoteLength: 64,
  maxBioLength: 512,
  maxQueryLength: 64,
  maxPlanetLength: 32,
  maxRegionLength: 48,
  maxGuildLength: 64,
  maxActivities: 16,
  maxGalaxies: 16,
  maxGroupMembers: 20,
  minLevel: 1,
  maxLevel: 90,
  maxSubscribers: 64,
});

export const LFG_ROLES = Object.freeze([
  'any',
  'tank',
  'damage',
  'healer',
  'support',
  'entertainer',
  'crafter',
  'spy',
  'leader',
]);

const ROLE_SET = new Set(LFG_ROLES);

export const LFG_FLAG_DEFAULTS = Object.freeze({
  active: false,
  role: 'any',
  minLevel: 1,
  maxLevel: 90,
  helper: false,
  roleplay: false,
  pvp: false,
  anonymous: false,
  planet: '',
  region: '',
  activities: Object.freeze([]),
});

export const LFG_SEARCH_DEFAULTS = Object.freeze({
  query: '',
  minLevel: 1,
  maxLevel: 90,
  profession: '',
  planet: '',
  role: 'any',
  faction: '',
  activity: '',
  matchAll: false,
  helperOnly: false,
  roleplayOnly: false,
  pvpOnly: false,
  includeAnonymous: false,
  onlineFriendsOnly: false,
});

const PROFESSION_BY_CODE = Object.freeze({
  0: 'unknown',
  1: 'bounty_hunter',
  2: 'commando',
  3: 'domestic_trader',
  4: 'engineering_trader',
  5: 'entertainer',
  6: 'jedi',
  7: 'medic',
  8: 'munitions_trader',
  9: 'officer',
  10: 'smuggler',
  11: 'spy',
  12: 'structures_trader',
});

// Common LFG interest bit indices aligned to boolean profile flags.
const INTEREST_BITS = Object.freeze({
  HELPER: 0,
  ROLEPLAY: 1,
  PVP: 2,
  ANONYMOUS: 3,
});

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26; // u16(2) + u32(4) + u32(4) + i32(4) + i64(8) + f32(4)
const CM_CHARACTER_MATCH_RETRIEVED = CONTROLLER_WAVE7_CODES.CM_characterMatchRetrieved;

const CHAT_SOCIAL_OPCODES = new Set(CHAT_SOCIAL_MESSAGE_NAMES.map((name) => opcode(name)));
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const ownNames = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < ownNames.length; i += 1) {
    if (FORBIDDEN_KEYS.has(ownNames[i])) return true;
  }
  return false;
}

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return FORBIDDEN_KEYS.has(trimmed) || FORBIDDEN_KEYS.has(trimmed.toLowerCase());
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

function sanitizeLine(input, maxLength = 64) {
  if (typeof input !== 'string') return '';
  const wellFormed = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function sanitizeName(input, maxLength = LFG_COMMUNITY_LIMITS.maxNameLength) {
  if (typeof input !== 'string') return '';
  const raw = input.trim();
  if (!raw || isForbiddenKey(raw)) return '';
  const clean = sanitizeLine(raw, maxLength);
  if (!clean || isForbiddenKey(clean)) return '';
  return clean;
}

function sanitizeKey(input, fallbackPrefix = 'item') {
  const raw = typeof input === 'string' || typeof input === 'number' || typeof input === 'bigint'
    ? String(input).trim()
    : '';
  if (!raw || isForbiddenKey(raw)) return '';
  if (SAFE_KEY_RE.test(raw)) return raw;
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (!cleaned || isForbiddenKey(cleaned)) return `${fallbackPrefix}_entry`;
  return cleaned;
}

function normalizeId(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return '0';
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return /^-?\d{1,20}$/.test(trimmed) ? trimmed : '';
  }
  return '0';
}

function extractAvatarName(avatar) {
  if (typeof avatar === 'string') return sanitizeName(avatar);
  if (!avatar || typeof avatar !== 'object' || Array.isArray(avatar)) return '';
  if (hasForbiddenOwnKey(avatar)) return '';
  return sanitizeName(avatar.name ?? avatar.characterName ?? '');
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  if (truncated < min) return min;
  if (truncated > max) return max;
  return truncated;
}

function isStrictFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function defaultClock() {
  return 0;
}

function createMonotonicClock(clockFn) {
  const fn = typeof clockFn === 'function' ? clockFn : defaultClock;
  let last = 0;
  let initialized = false;
  return (explicitNow) => {
    const candidate = explicitNow !== undefined ? explicitNow : fn();
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      return last;
    }
    if (!initialized) {
      initialized = true;
      last = candidate;
      return last;
    }
    if (candidate < last) return last;
    last = candidate;
    return last;
  };
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value)) return value;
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

function readBit(bitArray, index) {
  if (!bitArray || typeof bitArray !== 'object') return false;
  const bytes = bitArray.bytes;
  if (!Array.isArray(bytes) && !(bytes instanceof Uint8Array)) return false;
  const byteIdx = index >>> 3;
  const bitMask = 1 << (index & 7);
  if (byteIdx < 0 || byteIdx >= bytes.length) return false;
  return (bytes[byteIdx] & bitMask) !== 0;
}

function normalizeProfession(profession) {
  if (typeof profession === 'number' && Number.isInteger(profession)) {
    return Object.hasOwn(PROFESSION_BY_CODE, profession)
      ? PROFESSION_BY_CODE[profession]
      : `prof_${profession}`;
  }
  if (typeof profession === 'string') {
    const clean = sanitizeLine(profession, 32).toLowerCase();
    return clean && !isForbiddenKey(clean) ? clean : '';
  }
  return '';
}

function normalizeFaction(faction) {
  if (typeof faction === 'string') {
    const clean = sanitizeLine(faction, 32).toLowerCase();
    return clean && !isForbiddenKey(clean) ? clean : '';
  }
  if (typeof faction === 'number' && Number.isFinite(faction)) {
    return String(Math.trunc(faction) >>> 0);
  }
  return '';
}

function normalizeRole(role, fallback = 'any') {
  if (typeof role !== 'string') return fallback;
  const clean = sanitizeLine(role, 24).toLowerCase();
  return ROLE_SET.has(clean) ? clean : fallback;
}

function sanitizeStringList(list, maxItems, maxItemLen, lower = true) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < list.length && out.length < maxItems; i += 1) {
    const raw = list[i];
    if (typeof raw !== 'string') continue;
    const cleaned = sanitizeLine(raw, maxItemLen);
    const val = lower ? cleaned.toLowerCase() : cleaned;
    if (!val || isForbiddenKey(val) || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function makeEmptyStats() {
  return {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    messagesApplied: 0,
    messagesIgnored: 0,
    matchBatches: 0,
    historyEvicted: 0,
    lastMessageType: null,
  };
}

export function createLfgCommunitySearchRuntime(opts = {}) {
  const safeOpts = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const maxListSize = clampInt(safeOpts.maxListSize, LFG_COMMUNITY_LIMITS.maxListSize, 1, 2000);
  const maxHistoryEntries = clampInt(safeOpts.maxHistoryEntries, LFG_COMMUNITY_LIMITS.maxHistoryEntries, 1, 500);
  const maxMatches = clampInt(safeOpts.maxMatches, LFG_COMMUNITY_LIMITS.maxMatches, 1, 1000);
  const readNow = createMonotonicClock(safeOpts.clock);

  let social = new CommunitySocialModel({ maxListSize });
  let friendsMeta = new Map(); // lowerName -> { name, online, planet, note, addedAtMs, updatedAtMs }
  let matchesById = new Map(); // characterId -> normalized match record
  let history = [];
  let historySeq = 0;
  let hasMoreMatches = false;
  let chatConnected = false;
  let chatServerOnline = null;
  let lfgFlags = {
    ...LFG_FLAG_DEFAULTS,
    activities: [],
  };
  let searchCriteria = { ...LFG_SEARCH_DEFAULTS };
  let stats = makeEmptyStats();
  const listeners = new Set();

  function pushHistory(playerName, action, detail = '', planet = '', source = 'local', explicitTimestamp) {
    const cleanName = sanitizeName(playerName);
    const cleanAction = sanitizeLine(action, 32).toLowerCase();
    if (!cleanName || !cleanAction || isForbiddenKey(cleanAction)) return null;
    historySeq += 1;
    const entry = {
      seq: historySeq,
      playerName: cleanName,
      action: cleanAction,
      detail: sanitizeLine(detail, 128),
      planet: sanitizeLine(planet, LFG_COMMUNITY_LIMITS.maxPlanetLength).toLowerCase(),
      source: sanitizeLine(source, 24).toLowerCase() || 'local',
      timestampMs: readNow(explicitTimestamp),
    };
    if (history.length >= maxHistoryEntries) {
      history.shift();
      stats.historyEvicted += 1;
    }
    history.push(entry);
    return entry;
  }

  function addFriendInternal(rawName, noteOrOpts, source = 'local', explicitNow) {
    let note = '';
    let online;
    let planet = null;
    if (typeof noteOrOpts === 'string') {
      note = noteOrOpts;
    } else if (isPlainObject(noteOrOpts)) {
      if (hasForbiddenOwnKey(noteOrOpts)) {
        return fail('forbidden_key', 'Forbidden property key in friend options.');
      }
      if (noteOrOpts.note !== undefined) note = typeof noteOrOpts.note === 'string' ? noteOrOpts.note : '';
      if (noteOrOpts.online !== undefined) online = Boolean(noteOrOpts.online);
      if (typeof noteOrOpts.planet === 'string') planet = noteOrOpts.planet;
    }

    const clean = sanitizeName(rawName);
    if (!clean) {
      return fail('invalid_name', 'Friend name must be a non-empty valid player name.');
    }
    const key = clean.toLowerCase();
    const existing = friendsMeta.get(key);
    const effectiveOnline = online !== undefined ? online : (existing?.online ?? false);
    const effectivePlanet = planet !== null
      ? sanitizeLine(planet, LFG_COMMUNITY_LIMITS.maxPlanetLength).toLowerCase()
      : (existing?.planet ?? '');
    const effectiveNote = note !== '' ? sanitizeLine(note, LFG_COMMUNITY_LIMITS.maxNoteLength) : (existing?.note ?? '');

    const res = social.addFriend(clean, {
      online: effectiveOnline,
      planet: effectivePlanet || null,
      note: effectiveNote,
    });
    if (!res.ok) return res;

    const now = readNow(explicitNow);
    friendsMeta.set(key, {
      name: res.friend.name,
      online: res.friend.online,
      planet: res.friend.planet ?? '',
      note: res.friend.note,
      addedAtMs: existing ? existing.addedAtMs : now,
      updatedAtMs: now,
    });
    pushHistory(res.friend.name, existing ? 'friend_updated' : 'friend_added', effectiveNote, effectivePlanet, source, now);
    return ok({
      friend: deepFreeze({ ...friendsMeta.get(key) }),
    });
  }

  function removeFriendInternal(rawName, source = 'local') {
    const clean = sanitizeName(rawName);
    if (!clean) {
      return fail('invalid_name', 'Friend name must be a non-empty valid player name.');
    }
    const key = clean.toLowerCase();
    const removed = social.removeFriend(clean);
    if (removed) {
      friendsMeta.delete(key);
      pushHistory(clean, 'friend_removed', '', '', source);
    }
    return ok({ name: clean, removed });
  }

  function addIgnoreInternal(rawName, source = 'local') {
    const clean = sanitizeName(rawName);
    if (!clean) {
      return fail('invalid_name', 'Ignore name must be a non-empty valid player name.');
    }
    const key = clean.toLowerCase();
    const wasFriend = friendsMeta.has(key);
    const res = social.addIgnore(clean);
    if (!res.ok) return res;
    if (wasFriend) {
      friendsMeta.delete(key);
    }
    pushHistory(res.ignored, 'ignore_added', wasFriend ? 'removed from friends' : '', '', source);
    return ok({ ignored: res.ignored, removedFromFriends: wasFriend });
  }

  function removeIgnoreInternal(rawName, source = 'local') {
    const clean = sanitizeName(rawName);
    if (!clean) {
      return fail('invalid_name', 'Ignore name must be a non-empty valid player name.');
    }
    const removed = social.removeIgnore(clean);
    if (removed) {
      pushHistory(clean, 'ignore_removed', '', '', source);
    }
    return ok({ name: clean, removed });
  }

  function filterMatches() {
    const q = searchCriteria.query.toLowerCase();
    const profFilter = searchCriteria.profession.toLowerCase();
    const planetFilter = searchCriteria.planet.toLowerCase();
    const roleFilter = searchCriteria.role;
    const factionFilter = searchCriteria.faction.toLowerCase();
    const activityFilter = searchCriteria.activity.toLowerCase();
    const onlineFriends = new Set();
    if (searchCriteria.onlineFriendsOnly) {
      for (const f of friendsMeta.values()) {
        if (f.online) onlineFriends.add(f.name.toLowerCase());
      }
    }

    const out = [];
    for (const m of matchesById.values()) {
      if (social.isIgnored(m.characterName)) continue;
      if (m.anonymous && !searchCriteria.includeAnonymous) continue;
      if (m.level < searchCriteria.minLevel || m.level > searchCriteria.maxLevel) continue;
      if (profFilter && m.profession !== profFilter) continue;
      if (planetFilter && m.locationPlanet !== planetFilter) continue;
      if (roleFilter !== 'any' && m.role !== roleFilter) continue;
      if (factionFilter && m.faction !== factionFilter) continue;
      if (searchCriteria.helperOnly && !m.helper) continue;
      if (searchCriteria.roleplayOnly && !m.roleplay) continue;
      if (searchCriteria.pvpOnly && !m.pvp) continue;
      if (searchCriteria.onlineFriendsOnly && !onlineFriends.has(m.characterName.toLowerCase())) continue;
      if (activityFilter) {
        const hit = m.activities.some((a) => a === activityFilter);
        if (!hit) continue;
      }
      if (q) {
        const haystack = [
          m.characterName,
          m.guildName,
          m.guildAbbrev,
          m.profession,
          m.locationPlanet,
          m.locationRegion,
          m.locationPlayerCity,
          m.biography,
        ].join(' ').toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      out.push(m);
    }

    out.sort((a, b) => (
      b.level - a.level
      || compareText(a.characterName.toLowerCase(), b.characterName.toLowerCase())
      || compareText(a.characterId, b.characterId)
    ));
    return out;
  }

  function cloneFriendList() {
    const list = [];
    for (const f of social.getFriends()) {
      const meta = friendsMeta.get(f.name.toLowerCase());
      list.push({
        name: f.name,
        online: f.online,
        planet: f.planet ?? meta?.planet ?? '',
        note: f.note || meta?.note || '',
        addedAtMs: meta?.addedAtMs ?? 0,
        updatedAtMs: meta?.updatedAtMs ?? 0,
      });
    }
    return list;
  }

  function cloneMatch(m) {
    return {
      characterId: m.characterId,
      characterName: m.characterName,
      species: m.species,
      professionCode: m.professionCode,
      profession: m.profession,
      role: m.role,
      level: m.level,
      faction: m.faction,
      guildName: m.guildName,
      guildAbbrev: m.guildAbbrev,
      groupId: m.groupId,
      locationPlanet: m.locationPlanet,
      locationRegion: m.locationRegion,
      locationPlayerCity: m.locationPlayerCity,
      ctsSourceGalaxy: [...m.ctsSourceGalaxy],
      activities: [...m.activities],
      helper: m.helper,
      roleplay: m.roleplay,
      pvp: m.pvp,
      anonymous: m.anonymous,
      biography: m.biography,
      groupMembers: m.groupMembers.map((gm) => ({ ...gm })),
    };
  }

  function getSnapshot() {
    const friends = cloneFriendList();
    const onlineFriendsCount = friends.reduce((n, f) => n + (f.online ? 1 : 0), 0);
    const ignored = social.getIgnored().map((entry) => ({ name: entry.name }));
    const matches = [...matchesById.values()]
      .sort((a, b) => (
        b.level - a.level
        || compareText(a.characterName.toLowerCase(), b.characterName.toLowerCase())
        || compareText(a.characterId, b.characterId)
      ))
      .map(cloneMatch);
    const searchResults = filterMatches().map(cloneMatch);

    return deepFreeze({
      friends,
      onlineFriendsCount,
      ignored,
      lfgFlags: {
        ...lfgFlags,
        activities: [...lfgFlags.activities],
      },
      searchCriteria: { ...searchCriteria },
      matches,
      searchResults,
      hasMoreMatches,
      history: history.map((entry) => ({ ...entry })),
      chatConnected,
      chatServerOnline,
      stats: { ...stats },
      limits: {
        maxListSize,
        maxHistoryEntries,
        maxMatches,
      },
    });
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function addFriend(name, noteOrOpts) {
    const res = addFriendInternal(name, noteOrOpts, 'local');
    if (res.ok) emit();
    return res;
  }

  function removeFriend(name) {
    const res = removeFriendInternal(name, 'local');
    if (res.ok && res.removed) emit();
    return res;
  }

  function addIgnore(name) {
    const res = addIgnoreInternal(name, 'local');
    if (res.ok) emit();
    return res;
  }

  function removeIgnore(name) {
    const res = removeIgnoreInternal(name, 'local');
    if (res.ok && res.removed) emit();
    return res;
  }

  function setLfgFlags(flags) {
    if (!isPlainObject(flags)) {
      return fail('invalid_flags', 'LFG flags must be a plain object.');
    }
    if (hasForbiddenOwnKey(flags)) {
      return fail('forbidden_key', 'Forbidden property key in LFG flags.');
    }
    if (flags.minLevel !== undefined && !isStrictFiniteNumber(flags.minLevel)) {
      return fail('invalid_number', 'minLevel must be a finite number.');
    }
    if (flags.maxLevel !== undefined && !isStrictFiniteNumber(flags.maxLevel)) {
      return fail('invalid_number', 'maxLevel must be a finite number.');
    }

    const nextMinRaw = flags.minLevel !== undefined
      ? clampInt(flags.minLevel, lfgFlags.minLevel, LFG_COMMUNITY_LIMITS.minLevel, LFG_COMMUNITY_LIMITS.maxLevel)
      : lfgFlags.minLevel;
    const nextMaxRaw = flags.maxLevel !== undefined
      ? clampInt(flags.maxLevel, lfgFlags.maxLevel, LFG_COMMUNITY_LIMITS.minLevel, LFG_COMMUNITY_LIMITS.maxLevel)
      : lfgFlags.maxLevel;

    let nextMin = nextMinRaw;
    let nextMax = nextMaxRaw;
    if (flags.minLevel !== undefined && flags.maxLevel !== undefined) {
      if (nextMin > nextMax) {
        return fail('invalid_level_range', 'minLevel cannot exceed maxLevel.');
      }
    } else if (nextMin > nextMax) {
      if (flags.minLevel !== undefined) nextMax = nextMin;
      else nextMin = nextMax;
    }

    if (flags.role !== undefined) {
      const normalized = normalizeRole(flags.role, '');
      if (!normalized) {
        return fail('invalid_role', 'Unsupported LFG role.');
      }
    }

    lfgFlags = {
      active: flags.active !== undefined ? Boolean(flags.active) : lfgFlags.active,
      role: flags.role !== undefined ? normalizeRole(flags.role, lfgFlags.role) : lfgFlags.role,
      minLevel: nextMin,
      maxLevel: nextMax,
      helper: flags.helper !== undefined ? Boolean(flags.helper) : lfgFlags.helper,
      roleplay: flags.roleplay !== undefined ? Boolean(flags.roleplay) : lfgFlags.roleplay,
      pvp: flags.pvp !== undefined ? Boolean(flags.pvp) : lfgFlags.pvp,
      anonymous: flags.anonymous !== undefined ? Boolean(flags.anonymous) : lfgFlags.anonymous,
      planet: flags.planet !== undefined
        ? sanitizeLine(flags.planet, LFG_COMMUNITY_LIMITS.maxPlanetLength).toLowerCase()
        : lfgFlags.planet,
      region: flags.region !== undefined
        ? sanitizeLine(flags.region, LFG_COMMUNITY_LIMITS.maxRegionLength)
        : lfgFlags.region,
      activities: flags.activities !== undefined
        ? sanitizeStringList(flags.activities, LFG_COMMUNITY_LIMITS.maxActivities, 32, true)
        : [...lfgFlags.activities],
    };

    emit();
    return ok({
      lfgFlags: deepFreeze({
        ...lfgFlags,
        activities: [...lfgFlags.activities],
      }),
    });
  }

  function setSearchCriteria(criteria) {
    if (!isPlainObject(criteria)) {
      return fail('invalid_criteria', 'Search criteria must be a plain object.');
    }
    if (hasForbiddenOwnKey(criteria)) {
      return fail('forbidden_key', 'Forbidden property key in search criteria.');
    }
    if (criteria.minLevel !== undefined && !isStrictFiniteNumber(criteria.minLevel)) {
      return fail('invalid_number', 'minLevel must be a finite number.');
    }
    if (criteria.maxLevel !== undefined && !isStrictFiniteNumber(criteria.maxLevel)) {
      return fail('invalid_number', 'maxLevel must be a finite number.');
    }

    const nextMinRaw = criteria.minLevel !== undefined
      ? clampInt(criteria.minLevel, searchCriteria.minLevel, LFG_COMMUNITY_LIMITS.minLevel, LFG_COMMUNITY_LIMITS.maxLevel)
      : searchCriteria.minLevel;
    const nextMaxRaw = criteria.maxLevel !== undefined
      ? clampInt(criteria.maxLevel, searchCriteria.maxLevel, LFG_COMMUNITY_LIMITS.minLevel, LFG_COMMUNITY_LIMITS.maxLevel)
      : searchCriteria.maxLevel;

    let nextMin = nextMinRaw;
    let nextMax = nextMaxRaw;
    if (criteria.minLevel !== undefined && criteria.maxLevel !== undefined) {
      if (nextMin > nextMax) {
        return fail('invalid_level_range', 'minLevel cannot exceed maxLevel.');
      }
    } else if (nextMin > nextMax) {
      if (criteria.minLevel !== undefined) nextMax = nextMin;
      else nextMin = nextMax;
    }

    if (criteria.role !== undefined) {
      const normalized = normalizeRole(criteria.role, '');
      if (!normalized) {
        return fail('invalid_role', 'Unsupported search role filter.');
      }
    }

    searchCriteria = {
      query: criteria.query !== undefined
        ? sanitizeLine(criteria.query, LFG_COMMUNITY_LIMITS.maxQueryLength)
        : searchCriteria.query,
      minLevel: nextMin,
      maxLevel: nextMax,
      profession: criteria.profession !== undefined
        ? normalizeProfession(criteria.profession)
        : searchCriteria.profession,
      planet: criteria.planet !== undefined
        ? sanitizeLine(criteria.planet, LFG_COMMUNITY_LIMITS.maxPlanetLength).toLowerCase()
        : searchCriteria.planet,
      role: criteria.role !== undefined
        ? normalizeRole(criteria.role, searchCriteria.role)
        : searchCriteria.role,
      faction: criteria.faction !== undefined
        ? normalizeFaction(criteria.faction)
        : searchCriteria.faction,
      activity: criteria.activity !== undefined
        ? sanitizeLine(criteria.activity, 32).toLowerCase()
        : searchCriteria.activity,
      matchAll: criteria.matchAll !== undefined ? Boolean(criteria.matchAll) : searchCriteria.matchAll,
      helperOnly: criteria.helperOnly !== undefined ? Boolean(criteria.helperOnly) : searchCriteria.helperOnly,
      roleplayOnly: criteria.roleplayOnly !== undefined ? Boolean(criteria.roleplayOnly) : searchCriteria.roleplayOnly,
      pvpOnly: criteria.pvpOnly !== undefined ? Boolean(criteria.pvpOnly) : searchCriteria.pvpOnly,
      includeAnonymous: criteria.includeAnonymous !== undefined
        ? Boolean(criteria.includeAnonymous)
        : searchCriteria.includeAnonymous,
      onlineFriendsOnly: criteria.onlineFriendsOnly !== undefined
        ? Boolean(criteria.onlineFriendsOnly)
        : searchCriteria.onlineFriendsOnly,
    };

    emit();
    return ok({
      searchCriteria: deepFreeze({ ...searchCriteria }),
      resultCount: filterMatches().length,
    });
  }

  function recordPlayerHistory(entry) {
    if (typeof entry === 'string') {
      const item = pushHistory(entry, 'interaction', '', '', 'local');
      if (!item) return fail('invalid_name', 'History player name is invalid.');
      emit();
      return ok({ entry: deepFreeze({ ...item }) });
    }
    if (!isPlainObject(entry)) {
      return fail('invalid_entry', 'History entry must be an object or player name string.');
    }
    if (hasForbiddenOwnKey(entry)) {
      return fail('forbidden_key', 'Forbidden property key in history entry.');
    }
    if (entry.timestampMs !== undefined && !isStrictFiniteNumber(entry.timestampMs)) {
      return fail('invalid_timestamp', 'History timestampMs must be a finite number.');
    }
    const cleanName = sanitizeName(entry.playerName ?? entry.name ?? '');
    if (!cleanName) {
      return fail('invalid_name', 'History player name is invalid.');
    }
    const cleanAction = sanitizeLine(entry.action ?? 'interaction', 32).toLowerCase();
    if (!cleanAction || isForbiddenKey(cleanAction)) {
      return fail('invalid_action', 'History action is invalid.');
    }
    const item = pushHistory(
      cleanName,
      cleanAction,
      entry.detail ?? '',
      entry.planet ?? '',
      entry.source ?? 'local',
      entry.timestampMs,
    );
    if (!item) return fail('invalid_entry', 'Unable to record history entry.');
    emit();
    return ok({ entry: deepFreeze({ ...item }) });
  }

  function applyCharacterMatchRetrieved(msg) {
    const data = Array.isArray(msg.matchingCharacterData) ? msg.matchingCharacterData : [];
    const bios = Array.isArray(msg.matchingCharacterBiography) ? msg.matchingCharacterBiography : [];
    const groups = Array.isArray(msg.matchingCharacterGroup) ? msg.matchingCharacterGroup : [];

    const bioById = new Map();
    for (let i = 0; i < bios.length; i += 1) {
      const b = bios[i];
      if (!b || typeof b !== 'object' || hasForbiddenOwnKey(b)) continue;
      const id = normalizeId(b.characterId);
      if (!id) continue;
      bioById.set(id, sanitizeLine(b.biography ?? '', LFG_COMMUNITY_LIMITS.maxBioLength));
    }

    const groupById = new Map();
    for (let i = 0; i < groups.length; i += 1) {
      const g = groups[i];
      if (!g || typeof g !== 'object' || hasForbiddenOwnKey(g)) continue;
      const id = normalizeId(g.characterId);
      if (!id) continue;
      const members = Array.isArray(g.members) ? g.members : [];
      const cleanMembers = [];
      for (let j = 0; j < members.length && cleanMembers.length < LFG_COMMUNITY_LIMITS.maxGroupMembers; j += 1) {
        const m = members[j];
        if (!m || typeof m !== 'object' || hasForbiddenOwnKey(m)) continue;
        const memberName = sanitizeName(m.groupMemberName ?? '');
        if (!memberName) continue;
        cleanMembers.push({
          groupMemberId: normalizeId(m.groupMemberId),
          groupMemberName: memberName,
          groupMemberLevel: clampInt(m.groupMemberLevel, 1, LFG_COMMUNITY_LIMITS.minLevel, LFG_COMMUNITY_LIMITS.maxLevel),
          groupMemberProfession: normalizeProfession(m.groupMemberProfession),
        });
      }
      groupById.set(id, cleanMembers);
    }

    let applied = 0;
    for (let i = 0; i < data.length; i += 1) {
      const raw = data[i];
      if (!raw || typeof raw !== 'object' || hasForbiddenOwnKey(raw)) continue;
      const characterId = normalizeId(raw.characterId);
      const characterName = sanitizeName(raw.characterName ?? '');
      if (!characterId || !characterName) continue;
      if (raw.level !== undefined && !isStrictFiniteNumber(raw.level)) continue;

      const existing = matchesById.get(characterId);
      const profCode = typeof raw.profession === 'number' && Number.isInteger(raw.profession)
        ? raw.profession
        : (existing?.professionCode ?? 0);
      const profession = normalizeProfession(raw.profession ?? existing?.profession ?? '');
      const interests = raw.characterInterests;
      const helper = raw.helper !== undefined ? Boolean(raw.helper) : readBit(interests, INTEREST_BITS.HELPER);
      const roleplay = raw.roleplay !== undefined ? Boolean(raw.roleplay) : readBit(interests, INTEREST_BITS.ROLEPLAY);
      const pvp = raw.pvp !== undefined ? Boolean(raw.pvp) : readBit(interests, INTEREST_BITS.PVP);
      const anonymous = raw.anonymous !== undefined ? Boolean(raw.anonymous) : readBit(interests, INTEREST_BITS.ANONYMOUS);

      const activities = Array.isArray(raw.activities)
        ? sanitizeStringList(raw.activities, LFG_COMMUNITY_LIMITS.maxActivities, 32, true)
        : [];
      if (helper && !activities.includes('helper')) activities.push('helper');
      if (roleplay && !activities.includes('roleplay')) activities.push('roleplay');
      if (pvp && !activities.includes('pvp')) activities.push('pvp');

      const record = {
        characterId,
        characterName,
        species: clampInt(raw.species, 0, 0, 0xffff),
        professionCode: clampInt(profCode, 0, 0, 0xff),
        profession,
        role: normalizeRole(raw.role, 'any'),
        level: clampInt(raw.level, 1, LFG_COMMUNITY_LIMITS.minLevel, LFG_COMMUNITY_LIMITS.maxLevel),
        faction: normalizeFaction(raw.faction),
        guildName: sanitizeLine(raw.guildName ?? '', LFG_COMMUNITY_LIMITS.maxGuildLength),
        guildAbbrev: sanitizeLine(raw.guildAbbrev ?? '', 16),
        groupId: normalizeId(raw.groupId),
        locationPlanet: sanitizeLine(raw.locationPlanet ?? '', LFG_COMMUNITY_LIMITS.maxPlanetLength).toLowerCase(),
        locationRegion: sanitizeLine(raw.locationRegion ?? '', LFG_COMMUNITY_LIMITS.maxRegionLength),
        locationPlayerCity: sanitizeLine(raw.locationPlayerCity ?? '', LFG_COMMUNITY_LIMITS.maxRegionLength),
        ctsSourceGalaxy: sanitizeStringList(raw.ctsSourceGalaxy, LFG_COMMUNITY_LIMITS.maxGalaxies, 32, false),
        activities,
        helper,
        roleplay,
        pvp,
        anonymous,
        biography: bioById.has(characterId) ? bioById.get(characterId) : (existing?.biography ?? ''),
        groupMembers: groupById.has(characterId) ? groupById.get(characterId) : (existing?.groupMembers ?? []),
      };

      if (!matchesById.has(characterId) && matchesById.size >= maxMatches) {
        const oldestKey = matchesById.keys().next().value;
        if (oldestKey !== undefined) matchesById.delete(oldestKey);
      }
      matchesById.set(characterId, record);

      const safeKey = sanitizeKey(`match_${characterId}`, 'match');
      if (safeKey) {
        social.upsertLfgProfile({
          key: safeKey,
          name: record.characterName,
          level: record.level,
          profession: record.profession,
          planet: record.locationPlanet,
          activities: record.activities,
          lfg: !record.anonymous,
        });
      }
      applied += 1;
    }

    // Apply orphan biographies / groups to already-stored matches.
    for (const [id, bio] of bioById.entries()) {
      const existing = matchesById.get(id);
      if (existing) existing.biography = bio;
    }
    for (const [id, members] of groupById.entries()) {
      const existing = matchesById.get(id);
      if (existing) existing.groupMembers = members;
    }

    hasMoreMatches = Boolean(msg.hasMoreMatches);
    stats.matchBatches += 1;
    return applied;
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || hasForbiddenOwnKey(msg)) {
      stats.messagesIgnored += 1;
      return fail('invalid_message', 'Message must be a non-null object without forbidden keys.');
    }

    const type = typeof msg.type === 'string'
      ? msg.type
      : (msg.code === CM_CHARACTER_MATCH_RETRIEVED ? 'CM_characterMatchRetrieved' : '');

    if (!type || isForbiddenKey(type)) {
      stats.messagesIgnored += 1;
      return fail('unknown_message', 'Message type is missing or unsupported.');
    }

    let handled = false;
    switch (type) {
      case 'CM_characterMatchRetrieved': {
        applyCharacterMatchRetrieved(msg);
        handled = true;
        break;
      }
      case 'ChatOnChangeFriendStatus': {
        const resultCode = msg.resultCode ?? 0;
        const name = extractAvatarName(msg.friendName);
        if (resultCode === 0 && name) {
          if (msg.add === true) addFriendInternal(name, '', 'wire');
          else if (msg.add === false) removeFriendInternal(name, 'wire');
        }
        handled = true;
        break;
      }
      case 'ChatChangeFriendStatus': {
        const name = extractAvatarName(msg.friendName);
        if (name) {
          if (msg.add === true) addFriendInternal(name, '', 'wire');
          else if (msg.add === false) removeFriendInternal(name, 'wire');
        }
        handled = true;
        break;
      }
      case 'ChatOnChangeIgnoreStatus': {
        const resultCode = msg.resultCode ?? 0;
        const name = extractAvatarName(msg.ignoreName ?? msg.friendName);
        if (resultCode === 0 && name) {
          if (msg.ignore === true) addIgnoreInternal(name, 'wire');
          else if (msg.ignore === false) removeIgnoreInternal(name, 'wire');
        }
        handled = true;
        break;
      }
      case 'ChatChangeIgnoreStatus': {
        const name = extractAvatarName(msg.friendName ?? msg.ignoreName);
        if (name) {
          if (msg.ignore === true) addIgnoreInternal(name, 'wire');
          else if (msg.ignore === false) removeIgnoreInternal(name, 'wire');
        }
        handled = true;
        break;
      }
      case 'ChatFriendsListUpdate': {
        const name = extractAvatarName(msg.characterName);
        if (name && typeof msg.isOnline === 'boolean') {
          const updated = social.setFriendOnline(name, msg.isOnline);
          if (updated) {
            const meta = friendsMeta.get(name.toLowerCase());
            if (meta) {
              meta.online = msg.isOnline;
              meta.updatedAtMs = readNow();
            }
            pushHistory(name, msg.isOnline ? 'friend_online' : 'friend_offline', '', meta?.planet ?? '', 'wire');
          } else if (!social.isIgnored(name)) {
            addFriendInternal(name, { online: msg.isOnline }, 'wire');
          }
        }
        handled = true;
        break;
      }
      case 'ChatOnGetFriendsList': {
        const list = Array.isArray(msg.friends) ? msg.friends : [];
        for (let i = 0; i < list.length; i += 1) {
          const name = extractAvatarName(list[i]);
          if (name && !social.isIgnored(name)) {
            addFriendInternal(name, '', 'wire');
          }
        }
        handled = true;
        break;
      }
      case 'ChatOnGetIgnoreList': {
        const list = Array.isArray(msg.ignores) ? msg.ignores : [];
        for (let i = 0; i < list.length; i += 1) {
          const name = extractAvatarName(list[i]);
          if (name) {
            addIgnoreInternal(name, 'wire');
          }
        }
        handled = true;
        break;
      }
      case 'ChatOnConnectAvatar': {
        chatConnected = true;
        handled = true;
        break;
      }
      case 'ChatServerStatus': {
        if (typeof msg.status === 'boolean') {
          chatServerOnline = msg.status;
        }
        handled = true;
        break;
      }
      default:
        break;
    }

    if (!handled) {
      stats.messagesIgnored += 1;
      return ok({ applied: false, type });
    }

    stats.messagesApplied += 1;
    stats.lastMessageType = type;
    emit();
    return ok({ applied: true, type });
  }

  function applyPacket(bytes) {
    if (!isByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsInvalid += 1;
      return fail('invalid_packet', 'Packet must be a non-detached Uint8Array of at least 6 bytes.');
    }

    const viewBytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);

    try {
      if (cmd === OPCODE_OBJ_CONTROLLER) {
        if (memberCount !== 5 || viewBytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          stats.packetsInvalid += 1;
          return fail('invalid_packet', 'Malformed ObjControllerMessage envelope.');
        }
        const messageCode = dv.getInt32(10, true);
        if (messageCode !== CM_CHARACTER_MATCH_RETRIEVED) {
          stats.packetsIgnored += 1;
          return ok({ applied: false, code: messageCode });
        }
        const payload = viewBytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);
        const decoded = parseParityControllerPayload(CM_CHARACTER_MATCH_RETRIEVED, payload)
          ?? parseCharacterMatchRetrieved(payload);
        if (!decoded) {
          stats.packetsInvalid += 1;
          return fail('invalid_packet', 'Failed to decode CM_characterMatchRetrieved payload.');
        }
        const msgRes = applyMessage(decoded);
        if (msgRes.ok && msgRes.applied) {
          stats.packetsApplied += 1;
        } else if (msgRes.ok) {
          stats.packetsIgnored += 1;
        }
        return msgRes;
      }

      const decoded = CHAT_SOCIAL_OPCODES.has(cmd)
        ? parseChatSocialMessage(viewBytes)
        : parseParityMessage(viewBytes);

      if (!decoded) {
        stats.packetsIgnored += 1;
        return ok({ applied: false, opcode: cmd });
      }
      const msgRes = applyMessage(decoded);
      if (msgRes.ok && msgRes.applied) {
        stats.packetsApplied += 1;
      } else if (msgRes.ok) {
        stats.packetsIgnored += 1;
      }
      return msgRes;
    } catch {
      stats.packetsInvalid += 1;
      return fail('invalid_packet', 'Failed to decode network packet.');
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= LFG_COMMUNITY_LIMITS.maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${LFG_COMMUNITY_LIMITS.maxSubscribers})`);
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    social = new CommunitySocialModel({ maxListSize });
    friendsMeta = new Map();
    matchesById = new Map();
    history = [];
    historySeq = 0;
    hasMoreMatches = false;
    chatConnected = false;
    chatServerOnline = null;
    lfgFlags = {
      ...LFG_FLAG_DEFAULTS,
      activities: [],
    };
    searchCriteria = { ...LFG_SEARCH_DEFAULTS };
    stats = makeEmptyStats();
    emit();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    addFriend,
    removeFriend,
    addIgnore,
    removeIgnore,
    setLfgFlags,
    setSearchCriteria,
    recordPlayerHistory,
    getSnapshot,
    subscribe,
    reset,
  });
}

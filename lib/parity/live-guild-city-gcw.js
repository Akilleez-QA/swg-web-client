// Live Guild, City & GCW War Map runtime.
// Wires GuildRosterModel (ui-mediators-wave2.js), GcwStatusModel (ui-mediators-tier6.js),
// GILD object baselines/deltas (object-baselines-ext.js), galaxy-messages.js
// (GuildResponseMessage, GcwRegionsRsp, GcwGroupsRsp), and lib/parity/index.js
// into a single reactive, browser/Node-safe state runtime.
//
// Zero DOM globals, zero external deps, ESM-safe.
import { opcode } from '../login.js';
import { parseParityMessage, parseParityObjectMessage } from './index.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  mergeAutoDeltaMap,
  mergeAutoDeltaSet,
} from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import {
  GALAXY_MESSAGE_NAMES,
  parseGcwGroupsRsp,
  parseGcwRegionsRsp,
  parseGuildResponseMessage,
} from './galaxy-messages.js';
import { GuildRosterModel, SWG_GUILD_PERMISSIONS } from './ui-mediators-wave2.js';
import { GcwStatusModel, SWG_GCW_LIMITS } from './ui-mediators-tier6.js';

const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OPCODE_GUILD_RESPONSE = opcode('GuildResponseMessage');
const OPCODE_GCW_REGIONS_RSP = opcode('GcwRegionsRsp');
const OPCODE_GCW_GROUPS_RSP = opcode('GcwGroupsRsp');

const DEFAULT_PLANET = 'tatooine';
const DEFAULT_MAX_RESPONSES = 512;
const DEFAULT_MAX_SPONSORED = 256;
const DEFAULT_MAX_REGIONS = 512;
const DEFAULT_MAX_REGION_ALIASES = 2048;
const DEFAULT_MAX_GCW_GROUPS = 256;
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const KNOWN_PLANETS = Object.freeze([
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
const KNOWN_PLANET_SET = new Set(KNOWN_PLANETS);

const HANDLED_GALAXY_TYPES = new Set(
  GALAXY_MESSAGE_NAMES.filter(
    (name) =>
      name === 'GuildResponseMessage' ||
      name === 'GcwRegionsRsp' ||
      name === 'GcwGroupsRsp',
  ),
);

const GILD_SCHEMA_READY = Boolean(
  EXT_OBJECT_SCHEMAS[OBJECT_TAGS.GILD]?.[BASELINE_PACKAGE_IDS.SHARED] &&
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.GILD]?.[BASELINE_PACKAGE_IDS.SHARED_NP],
);

const GUILD_PERMISSION_ENTRIES = Object.freeze(
  Object.entries(SWG_GUILD_PERMISSIONS).filter(([, bit]) => bit > 0),
);
const ALL_GUILD_PERMISSION_BITS = GUILD_PERMISSION_ENTRIES.reduce(
  (acc, [, bit]) => acc | bit,
  0,
);
const GUILD_SORT_KEYS = new Set(['name', 'rank', 'level', 'online', 'lastSeen']);
const SPONSOR_STATUSES = new Set(['sponsored', 'pending', 'approved', 'declined']);

function sanitizeText(input, maxLength = 64) {
  if (input === null || input === undefined) return '';
  let raw = '';
  if (typeof input === 'string') raw = input;
  else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  } else {
    return '';
  }
  const cleaned = raw
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function toPlainKey(raw, prefix = 'k') {
  const cleaned = sanitizeText(raw, 128)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const bounded = (cleaned || `${prefix}_0`).slice(0, 64);
  if (!SAFE_KEY_RE.test(bounded) || FORBIDDEN_KEYS.has(bounded)) {
    return `${prefix}_item`;
  }
  return bounded;
}

function clamp(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function readEnvelopeOpcode(bytes) {
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(2, true);
}

function decodePermissionNames(mask) {
  const bits = (Number.isInteger(mask) ? mask : Math.trunc(Number(mask) || 0)) & ALL_GUILD_PERMISSION_BITS;
  if (bits === 0) return Object.freeze([]);
  const names = [];
  for (const [name, bit] of GUILD_PERMISSION_ENTRIES) {
    if ((bits & bit) === bit) names.push(name);
  }
  return Object.freeze(names);
}

function resolvePermissionMask(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return Math.trunc(input) & ALL_GUILD_PERMISSION_BITS;
  }
  if (Array.isArray(input)) {
    let mask = 0;
    for (const item of input) {
      if (typeof item === 'number' && Number.isFinite(item)) {
        mask |= Math.trunc(item);
      } else if (typeof item === 'string') {
        const upper = item.trim().toUpperCase();
        if (Object.hasOwn(SWG_GUILD_PERMISSIONS, upper)) {
          mask |= SWG_GUILD_PERMISSIONS[upper];
        }
      }
    }
    return mask & ALL_GUILD_PERMISSION_BITS;
  }
  if (typeof input === 'string' && input.trim()) {
    const upper = input.trim().toUpperCase();
    if (Object.hasOwn(SWG_GUILD_PERMISSIONS, upper)) {
      return SWG_GUILD_PERMISSIONS[upper];
    }
  }
  return 0;
}

function parseAbbrevEntry(raw) {
  const text = sanitizeText(raw, 64);
  if (!text) return null;
  const sep = text.indexOf(':');
  if (sep > 0) {
    return Object.freeze({
      raw: text,
      guildId: text.slice(0, sep),
      abbrev: text.slice(sep + 1),
    });
  }
  return Object.freeze({
    raw: text,
    guildId: null,
    abbrev: text,
  });
}

function inferPlanet(rawKey, fallback) {
  const lower = sanitizeText(rawKey, 64).toLowerCase();
  if (KNOWN_PLANET_SET.has(lower)) return lower;
  for (const planet of KNOWN_PLANETS) {
    if (lower.startsWith(`${planet}_`) || lower.startsWith(`${planet}:`) || lower.startsWith(`${planet}/`)) {
      return planet;
    }
  }
  return fallback;
}

function splitFactionScores(entryMap) {
  let rebel = null;
  let imperial = null;
  const scores = [];
  for (const [k, v] of entryMap) {
    const cleanKey = sanitizeText(k, 64);
    const num = typeof v === 'number' && Number.isFinite(v) ? v : 0;
    scores.push(Object.freeze({ key: cleanKey, score: num }));
    const lower = cleanKey.toLowerCase();
    if (lower.includes('rebel')) rebel = (rebel ?? 0) + Math.max(0, num);
    else if (lower.includes('imperial')) imperial = (imperial ?? 0) + Math.max(0, num);
  }
  scores.sort((a, b) => a.key.localeCompare(b.key));
  return { rebel, imperial, scores };
}

function computeBalance(rebel, imperial) {
  const r = Math.max(0, typeof rebel === 'number' && Number.isFinite(rebel) ? rebel : 0);
  const imp = Math.max(0, typeof imperial === 'number' && Number.isFinite(imperial) ? imperial : 0);
  const total = r + imp;
  const rebelPercent = total > 0 ? Math.round((r / total) * 1000) / 10 : 50;
  const imperialPercent = total > 0 ? Math.round((imp / total) * 1000) / 10 : 50;
  const controller = rebelPercent > imperialPercent
    ? 'rebel'
    : imperialPercent > rebelPercent
      ? 'imperial'
      : 'neutral';
  const contested = Math.abs(rebelPercent - imperialPercent) <= 5;
  return { rebel: r, imperial: imp, rebelPercent, imperialPercent, controller, contested };
}

function createInitialFilter(defaultPlanet) {
  return {
    search: '',
    onlineOnly: false,
    minRank: 0,
    maxRank: 10,
    requiredPermissions: 0,
    sortBy: 'name',
    sortDir: 'asc',
    planet: defaultPlanet || null,
    contestedOnly: false,
    includeSponsored: true,
  };
}

function normalizeCity(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = sanitizeText(raw.name ?? raw.cityName, 64);
  if (!name) return null;
  const planet = sanitizeText(raw.planet, 32).toLowerCase() || DEFAULT_PLANET;
  const rank = clamp(Math.trunc(Number(raw.rank) || 1), 1, 5);
  const citizens = Math.max(0, Math.trunc(Number(raw.citizens) || 0));
  const radius = Math.max(0, Number.isFinite(Number(raw.radius)) ? Number(raw.radius) : 0);
  const taxRate = clamp(Number.isFinite(Number(raw.taxRate)) ? Number(raw.taxRate) : 0, 0, 100);
  const treasury = Math.max(0, Math.trunc(Number(raw.treasury) || 0));
  const mayor = sanitizeText(raw.mayor, 48);
  const x = Number.isFinite(Number(raw.x)) ? Number(raw.x) : 0;
  const z = Number.isFinite(Number(raw.z)) ? Number(raw.z) : 0;
  return Object.freeze({
    name,
    planet,
    rank,
    citizens,
    radius,
    taxRate,
    treasury,
    mayor,
    x,
    z,
  });
}

function setBoundedMap(map, key, value, maxSize) {
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

export function createGuildCityGcwRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const defaultPlanet = sanitizeText(options.planet, 32).toLowerCase() || DEFAULT_PLANET;
  const maxMembers = Number.isInteger(options.maxMembers) && options.maxMembers > 0 ? options.maxMembers : 1000;
  const maxRank = Number.isInteger(options.maxRank) && options.maxRank >= 0 ? options.maxRank : 10;
  const clock = typeof options.clock === 'function' ? options.clock : undefined;

  const listeners = new Set();

  let guildRoster = new GuildRosterModel({ maxMembers, maxRank });
  let gcwStatus = new GcwStatusModel({ maxHistory: SWG_GCW_LIMITS.maxHistoryEntries, clock });

  let filter = createInitialFilter(null);
  let activePlanet = defaultPlanet;
  let guildName = sanitizeText(options.guildName, 64) || '';
  let cityState = normalizeCity(options.city);
  let selectedRegionKey = null;

  // AutoDelta state accumulators for GILD (DLIG) packages 3 & 6
  let gildAbbrevsState = null;
  let gildImpRegionState = null;
  let gildImpGroupState = null;
  let gildImpHistoryState = null;
  let gildGroupHistoryState = null;
  let gildImpOtherState = null;
  let gildGroupOtherState = null;
  let gildTargetId = null;

  // Side tables keyed cleanly by opaque keys (Maps prevent prototype pollution)
  let guildResponses = new Map();
  let memberMeta = new Map();
  let sponsoredMap = new Map();
  let regionDefs = new Map(); // regionKey -> { key, planet, name, x, z, size }
  let regionScoreKeys = new Map(); // raw/normalized lookup -> regionKey
  let gcwGroupsRaw = new Map(); // groupName -> Map<key, score>
  let groupStandings = new Map(); // groupKey -> standing object

  let stats = {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    messagesApplied: 0,
    gildUpdates: 0,
    lastMessageType: null,
    gildSchemaLoaded: GILD_SCHEMA_READY,
  };

  function resolveRegionKey(rawKey) {
    if (typeof rawKey !== 'string') return null;
    const trimmed = sanitizeText(rawKey, 64);
    if (!trimmed) return null;
    if (regionDefs.has(trimmed)) return trimmed;
    if (gcwStatus.getRegion(trimmed)) return trimmed;
    const lower = trimmed.toLowerCase();
    if (regionScoreKeys.has(lower)) return regionScoreKeys.get(lower);
    const plain = toPlainKey(trimmed, 'reg');
    if (regionDefs.has(plain)) return plain;
    if (gcwStatus.getRegion(plain)) return plain;
    if (regionScoreKeys.has(plain)) return regionScoreKeys.get(plain);
    // Fallback unique match by region name
    for (const def of regionDefs.values()) {
      if (def.name.toLowerCase() === lower) return def.key;
    }
    return null;
  }

  function setRegionDef(key, value) {
    regionDefs.set(key, value);
    while (regionDefs.size > DEFAULT_MAX_REGIONS) {
      const oldestKey = regionDefs.keys().next().value;
      regionDefs.delete(oldestKey);
      for (const [alias, target] of regionScoreKeys) {
        if (target === oldestKey) regionScoreKeys.delete(alias);
      }
    }
  }

  function registerRegionScoreAliases(key, planet, name) {
    setBoundedMap(regionScoreKeys, key.toLowerCase(), key, DEFAULT_MAX_REGION_ALIASES);
    if (name) {
      const lowerName = name.toLowerCase();
      if (!regionScoreKeys.has(lowerName)) {
        setBoundedMap(regionScoreKeys, lowerName, key, DEFAULT_MAX_REGION_ALIASES);
      }
      setBoundedMap(regionScoreKeys, `${planet}:${lowerName}`, key, DEFAULT_MAX_REGION_ALIASES);
      setBoundedMap(regionScoreKeys, `${planet}_${lowerName}`, key, DEFAULT_MAX_REGION_ALIASES);
    }
  }

  function syncGcwImperialRegionScores() {
    if (!gildImpRegionState?.map) return;
    for (const [rawKey, rawPct] of gildImpRegionState.map) {
      const imp = clamp(typeof rawPct === 'number' ? rawPct : Number(rawPct), 0, 100);
      const reb = Math.round((100 - imp) * 10) / 10;
      const existingKey = resolveRegionKey(rawKey);
      const planet = existingKey
        ? (regionDefs.get(existingKey)?.planet ?? gcwStatus.getRegion(existingKey)?.planet ?? inferPlanet(rawKey, activePlanet))
        : inferPlanet(rawKey, activePlanet);
      const key = existingKey ?? toPlainKey(rawKey, 'reg');
      if (!regionDefs.has(key)) {
        setRegionDef(key, {
          key,
          planet,
          name: sanitizeText(rawKey, 64) || key,
          x: null,
          z: null,
          size: null,
        });
      }
      registerRegionScoreAliases(key, planet, sanitizeText(rawKey, 64) || key);
      gcwStatus.updateRegion(key, {
        planet,
        rebel: reb,
        imperial: imp,
      });
    }
  }

  function rebuildGroupStandings() {
    const next = new Map();
    // 1. From GILD package 6 gcwGroupImperialScorePercentileThisGalaxy
    if (gildImpGroupState?.map) {
      for (const [rawGroup, rawPct] of gildImpGroupState.map) {
        const cleanGroup = sanitizeText(rawGroup, 64);
        if (!cleanGroup) continue;
        const key = toPlainKey(cleanGroup, 'grp');
        const imp = clamp(typeof rawPct === 'number' ? rawPct : Number(rawPct), 0, 100);
        const reb = Math.round((100 - imp) * 10) / 10;
        const bal = computeBalance(reb, imp);
        next.set(key, {
          key,
          group: cleanGroup,
          source: 'GILD',
          ...bal,
          scores: Object.freeze([
            Object.freeze({ key: 'imperial', score: imp }),
            Object.freeze({ key: 'rebel', score: reb }),
          ]),
        });
      }
    }
    // 2. From GcwGroupsRsp (enriches or adds group entries with live scores)
    for (const [rawGroup, innerMap] of gcwGroupsRaw) {
      const cleanGroup = sanitizeText(rawGroup, 64);
      if (!cleanGroup || !(innerMap instanceof Map)) continue;
      const key = toPlainKey(cleanGroup, 'grp');
      const { rebel, imperial, scores } = splitFactionScores(innerMap);
      const existing = next.get(key);
      if (rebel !== null || imperial !== null) {
        const bal = computeBalance(rebel ?? 0, imperial ?? 0);
        next.set(key, {
          key,
          group: cleanGroup,
          source: 'GcwGroupsRsp',
          ...bal,
          scores: Object.freeze(scores),
        });
      } else if (existing) {
        next.set(key, {
          ...existing,
          scores: Object.freeze(scores),
        });
      } else {
        next.set(key, {
          key,
          group: cleanGroup,
          source: 'GcwGroupsRsp',
          rebel: 0,
          imperial: 0,
          rebelPercent: 50,
          imperialPercent: 50,
          controller: 'neutral',
          contested: true,
          scores: Object.freeze(scores),
        });
      }
    }
    groupStandings = next;
  }

  function applyGildMessage(msg) {
    if (!msg || msg.wireTag !== OBJECT_TAGS.GILD || !msg.supported || !msg.fields) {
      return false;
    }
    const fields = msg.fields;
    let changed = false;
    if (typeof msg.target === 'string' && msg.target) {
      gildTargetId = msg.target;
    }

    if (msg.packageId === BASELINE_PACKAGE_IDS.SHARED) {
      if (fields.abbrevs) {
        gildAbbrevsState = mergeAutoDeltaSet(gildAbbrevsState, fields.abbrevs);
        changed = true;
      }
    } else if (msg.packageId === BASELINE_PACKAGE_IDS.SHARED_NP) {
      if (fields.gcwImperialScorePercentileThisGalaxy) {
        gildImpRegionState = mergeAutoDeltaMap(
          gildImpRegionState,
          fields.gcwImperialScorePercentileThisGalaxy,
        );
        syncGcwImperialRegionScores();
        changed = true;
      }
      if (fields.gcwGroupImperialScorePercentileThisGalaxy) {
        gildImpGroupState = mergeAutoDeltaMap(
          gildImpGroupState,
          fields.gcwGroupImperialScorePercentileThisGalaxy,
        );
        rebuildGroupStandings();
        changed = true;
      }
      if (fields.gcwImperialScorePercentileHistoryThisGalaxy) {
        gildImpHistoryState = mergeAutoDeltaMap(
          gildImpHistoryState,
          fields.gcwImperialScorePercentileHistoryThisGalaxy,
        );
        changed = true;
      }
      if (fields.gcwGroupImperialScorePercentileHistoryThisGalaxy) {
        gildGroupHistoryState = mergeAutoDeltaMap(
          gildGroupHistoryState,
          fields.gcwGroupImperialScorePercentileHistoryThisGalaxy,
        );
        changed = true;
      }
      if (fields.gcwImperialScorePercentileOtherGalaxies) {
        gildImpOtherState = mergeAutoDeltaMap(
          gildImpOtherState,
          fields.gcwImperialScorePercentileOtherGalaxies,
        );
        changed = true;
      }
      if (fields.gcwGroupImperialScorePercentileOtherGalaxies) {
        gildGroupOtherState = mergeAutoDeltaMap(
          gildGroupOtherState,
          fields.gcwGroupImperialScorePercentileOtherGalaxies,
        );
        changed = true;
      }
    }

    if (changed) {
      stats.gildUpdates += 1;
      stats.lastMessageType = `${msg.type}:GILD:${msg.packageId}`;
    }
    return changed;
  }

  function upsertSponsored(raw) {
    if (!raw || typeof raw !== 'object') return false;
    const rawKey = raw.key ?? raw.targetId ?? raw.name;
    if (!rawKey) return false;
    const key = toPlainKey(rawKey, 'sp');
    const name = sanitizeText(raw.name ?? raw.memberTitle ?? rawKey, 48) || key;
    const statusRaw = sanitizeText(raw.status, 16).toLowerCase();
    const status = SPONSOR_STATUSES.has(statusRaw) ? statusRaw : 'pending';
    setBoundedMap(
      sponsoredMap,
      key,
      Object.freeze({
        key,
        targetId: raw.targetId !== undefined ? sanitizeText(raw.targetId, 32) : '',
        name,
        title: sanitizeText(raw.title ?? raw.memberTitle, 48),
        guildName: sanitizeText(raw.guildName ?? guildName, 64),
        sponsorName: sanitizeText(raw.sponsorName ?? raw.sponsor, 48),
        status,
      }),
      DEFAULT_MAX_SPONSORED,
    );
    return true;
  }

  function applyGuildResponse(msg) {
    const id = sanitizeText(msg.targetId, 32);
    const gName = sanitizeText(msg.guildName, 64);
    const mTitle = sanitizeText(msg.memberTitle, 48);
    if (!id) return false;
    if (gName && !guildName) guildName = gName;
    setBoundedMap(
      guildResponses,
      id,
      Object.freeze({
        targetId: id,
        guildName: gName,
        memberTitle: mTitle,
      }),
      DEFAULT_MAX_RESPONSES,
    );
    const key = toPlainKey(`g_${id}`, 'g');
    const existing = guildRoster.getMember(key);
    const meta = memberMeta.get(key) ?? {};
    setBoundedMap(
      memberMeta,
      key,
      {
        ...meta,
        targetId: id,
        guildName: gName || meta.guildName || guildName,
      },
      maxMembers,
    );
    guildRoster.upsertMember({
      key,
      name: existing?.name || mTitle || id,
      title: mTitle || existing?.title || gName,
      profession: existing?.profession ?? '',
      rank: existing?.rank ?? 0,
      permissions: existing?.permissions ?? 0,
      online: existing ? existing.online : true,
      level: existing?.level ?? 1,
      lastSeenMs: existing?.lastSeenMs ?? 0,
    });
    return true;
  }

  function applyGcwRegions(msg) {
    if (!(msg.regions instanceof Map)) return false;
    for (const [rawPlanet, inner] of msg.regions) {
      if (!(inner instanceof Map)) continue;
      const planet = sanitizeText(rawPlanet, 32).toLowerCase() || activePlanet;
      for (const [rawName, geom] of inner) {
        const name = sanitizeText(rawName, 64);
        if (!name) continue;
        const key = toPlainKey(`${planet}_${name}`, 'reg');
        const x = Number.isFinite(geom?.x) ? geom.x : 0;
        const z = Number.isFinite(geom?.z) ? geom.z : 0;
        const size = Number.isFinite(geom?.size) ? geom.size : 0;
        setRegionDef(key, { key, planet, name, x, z, size });
        registerRegionScoreAliases(key, planet, name);

        // Apply matching GILD percentile if already known, else seed neutral 50/50 only if absent.
        const gildPct =
          gildImpRegionState?.map?.get(name) ??
          gildImpRegionState?.map?.get(`${planet}_${name}`) ??
          gildImpRegionState?.map?.get(planet);
        if (typeof gildPct === 'number' && Number.isFinite(gildPct)) {
          const imp = clamp(gildPct, 0, 100);
          gcwStatus.updateRegion(key, {
            planet,
            rebel: Math.round((100 - imp) * 10) / 10,
            imperial: imp,
          });
        } else if (!gcwStatus.getRegion(key)) {
          gcwStatus.updateRegion(key, {
            planet,
            rebel: 50,
            imperial: 50,
          });
        }
      }
    }
    return true;
  }

  function applyGcwGroups(msg) {
    if (!(msg.groups instanceof Map)) return false;
    for (const [rawGroup, inner] of msg.groups) {
      if (!(inner instanceof Map)) continue;
      const cleanGroup = sanitizeText(rawGroup, 64);
      if (!cleanGroup) continue;
      const cloned = new Map();
      for (const [k, v] of inner) {
        cloned.set(sanitizeText(k, 64), typeof v === 'number' && Number.isFinite(v) ? v : 0);
      }
      setBoundedMap(gcwGroupsRaw, cleanGroup, cloned, DEFAULT_MAX_GCW_GROUPS);
      const { rebel, imperial } = splitFactionScores(cloned);
      if (rebel !== null || imperial !== null) {
        const matchKey = resolveRegionKey(cleanGroup);
        if (matchKey) {
          const planet = regionDefs.get(matchKey)?.planet ?? gcwStatus.getRegion(matchKey)?.planet ?? activePlanet;
          gcwStatus.updateRegion(matchKey, { planet, rebel: rebel ?? 0, imperial: imperial ?? 0 });
        }
      }
    }
    rebuildGroupStandings();
    return true;
  }

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return false;
    const type = msg.type;
    let handled = false;

    if (HANDLED_GALAXY_TYPES.has(type)) {
      if (type === 'GuildResponseMessage') handled = applyGuildResponse(msg);
      else if (type === 'GcwRegionsRsp') handled = applyGcwRegions(msg);
      else if (type === 'GcwGroupsRsp') handled = applyGcwGroups(msg);
    } else if (
      (type === 'BaselinesMessage' || type === 'DeltasMessage') &&
      msg.wireTag === OBJECT_TAGS.GILD
    ) {
      handled = applyGildMessage(msg);
    } else {
      switch (type) {
        case 'GuildMemberUpdate': {
          const raw = msg.member && typeof msg.member === 'object' ? msg.member : msg;
          const key = raw.key !== undefined ? toPlainKey(raw.key, 'm') : (raw.targetId !== undefined ? toPlainKey(`g_${raw.targetId}`, 'g') : null);
          if (!key) return false;
          const perms = raw.permissions !== undefined ? resolvePermissionMask(raw.permissions) : 0;
          const upserted = guildRoster.upsertMember({
            key,
            name: raw.name ?? key,
            title: raw.title ?? '',
            profession: raw.profession ?? '',
            rank: raw.rank ?? 0,
            permissions: perms,
            online: Boolean(raw.online),
            level: raw.level ?? 1,
            lastSeenMs: raw.lastSeenMs ?? 0,
          });
          if (!upserted) return false;
          setBoundedMap(
            memberMeta,
            key,
            {
              ...(memberMeta.get(key) ?? {}),
              targetId: raw.targetId !== undefined ? sanitizeText(raw.targetId, 32) : (memberMeta.get(key)?.targetId ?? ''),
              guildName: sanitizeText(raw.guildName ?? guildName, 64),
            },
            maxMembers,
          );
          if (raw.guildName && !guildName) guildName = sanitizeText(raw.guildName, 64);
          if (raw.sponsored || raw.pending) {
            upsertSponsored({
              key,
              targetId: raw.targetId,
              name: upserted.name,
              title: upserted.title,
              guildName: raw.guildName ?? guildName,
              sponsorName: raw.sponsorName,
              status: raw.pending ? 'pending' : 'sponsored',
            });
          }
          handled = true;
          break;
        }
        case 'GuildMemberRemove': {
          const key = msg.key !== undefined ? toPlainKey(msg.key, 'm') : null;
          if (!key) return false;
          const removedRoster = guildRoster.removeMember(key);
          const removedMeta = memberMeta.delete(key);
          const removedSp = sponsoredMap.delete(key);
          handled = removedRoster || removedMeta || removedSp;
          break;
        }
        case 'GuildSponsorUpdate':
        case 'GuildSponsor': {
          handled = upsertSponsored(msg.entry ?? msg);
          break;
        }
        case 'GuildSponsoredList': {
          if (!Array.isArray(msg.entries)) return false;
          sponsoredMap.clear();
          for (const entry of msg.entries) upsertSponsored(entry);
          handled = true;
          break;
        }
        case 'GuildCityUpdate':
        case 'CityUpdate': {
          const nextCity = normalizeCity(msg.city ?? msg);
          if (!nextCity) return false;
          cityState = nextCity;
          activePlanet = nextCity.planet;
          handled = true;
          break;
        }
        case 'GcwRegionUpdate': {
          const rawKey = msg.regionKey ?? msg.key ?? msg.name;
          if (!rawKey) return false;
          const planet = sanitizeText(msg.planet, 32).toLowerCase() || activePlanet;
          const key = resolveRegionKey(rawKey) ?? toPlainKey(rawKey, 'reg');
          if (!regionDefs.has(key)) {
            setRegionDef(key, {
              key,
              planet,
              name: sanitizeText(msg.name ?? rawKey, 64) || key,
              x: Number.isFinite(msg.x) ? msg.x : null,
              z: Number.isFinite(msg.z) ? msg.z : null,
              size: Number.isFinite(msg.size) ? msg.size : null,
            });
          }
          registerRegionScoreAliases(key, planet, sanitizeText(msg.name ?? rawKey, 64) || key);
          handled = Boolean(
            gcwStatus.updateRegion(key, {
              planet,
              rebel: msg.rebel ?? 0,
              imperial: msg.imperial ?? 0,
              contested: Boolean(msg.contested),
            }),
          );
          break;
        }
        default:
          handled = false;
      }
    }

    if (handled) {
      stats.messagesApplied += 1;
      stats.lastMessageType = type === 'BaselinesMessage' || type === 'DeltasMessage'
        ? `${type}:GILD:${msg.packageId}`
        : type;
    }
    return handled;
  }

  function applyPacket(bytes) {
    if (!isByteView(bytes)) {
      stats.packetsInvalid += 1;
      return false;
    }
    const cmd = readEnvelopeOpcode(bytes);
    if (cmd === null) {
      stats.packetsInvalid += 1;
      return false;
    }

    let decoded;
    try {
      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        decoded = parseParityObjectMessage(bytes);
        if (!decoded || decoded.wireTag !== OBJECT_TAGS.GILD) {
          stats.packetsIgnored += 1;
          return false;
        }
      } else if (cmd === OPCODE_GUILD_RESPONSE) {
        decoded = parseParityMessage(bytes) ?? parseGuildResponseMessage(bytes);
      } else if (cmd === OPCODE_GCW_REGIONS_RSP) {
        decoded = parseParityMessage(bytes) ?? parseGcwRegionsRsp(bytes);
      } else if (cmd === OPCODE_GCW_GROUPS_RSP) {
        decoded = parseParityMessage(bytes) ?? parseGcwGroupsRsp(bytes);
      } else {
        decoded = parseParityMessage(bytes);
        if (!decoded || !HANDLED_GALAXY_TYPES.has(decoded.type)) {
          stats.packetsIgnored += 1;
          return false;
        }
      }
    } catch {
      stats.packetsInvalid += 1;
      return false;
    }

    if (!decoded) {
      stats.packetsIgnored += 1;
      return false;
    }

    const applied = applyMessageInternal(decoded);
    if (applied) {
      stats.packetsApplied += 1;
      notify();
    } else {
      stats.packetsIgnored += 1;
    }
    return applied;
  }

  function applyMessage(msg) {
    const applied = applyMessageInternal(msg);
    if (applied) notify();
    return applied;
  }

  function buildAbbrevLists() {
    const raw = gildAbbrevsState?.set ? [...gildAbbrevsState.set].sort() : [];
    const parsed = raw.map(parseAbbrevEntry).filter(Boolean);
    return {
      abbrevs: Object.freeze(raw),
      parsedAbbrevs: Object.freeze(parsed),
    };
  }

  function enrichMember(member) {
    const meta = memberMeta.get(member.key);
    return Object.freeze({
      ...member,
      permissionNames: decodePermissionNames(member.permissions),
      guildName: meta?.guildName ?? guildName,
      targetId: meta?.targetId ?? '',
    });
  }

  function getFilteredRoster() {
    return Object.freeze(
      guildRoster
        .query({
          onlineOnly: filter.onlineOnly,
          minRank: filter.minRank,
          maxRank: filter.maxRank,
          requiredPermissions: filter.requiredPermissions,
          search: filter.search,
          sortBy: filter.sortBy,
          sortDir: filter.sortDir,
        })
        .map(enrichMember),
    );
  }

  function getGuildSummary() {
    const allMembers = guildRoster.query();
    const filteredMembers = getFilteredRoster();
    let onlineCount = 0;
    const rankCounts = Object.create(null);
    for (const m of allMembers) {
      if (m.online) onlineCount += 1;
      const rk = String(m.rank);
      rankCounts[rk] = (rankCounts[rk] ?? 0) + 1;
    }
    let pendingCount = 0;
    for (const sp of sponsoredMap.values()) {
      if (sp.status === 'pending') pendingCount += 1;
    }
    const { abbrevs, parsedAbbrevs } = buildAbbrevLists();
    return Object.freeze({
      guildName,
      gildTargetId,
      abbrevCount: abbrevs.length,
      abbrevs,
      parsedAbbrevs,
      memberCount: allMembers.length,
      filteredMemberCount: filteredMembers.length,
      onlineCount,
      sponsoredCount: sponsoredMap.size,
      pendingCount,
      rankCounts: Object.freeze(rankCounts),
      guildRecordsCount: guildResponses.size,
      city: cityState,
    });
  }

  function buildRegionEntry(def) {
    const status = gcwStatus.getRegion(def.key);
    const bal = status
      ? {
          rebel: status.rebel,
          imperial: status.imperial,
          rebelPercent: status.rebelPercent,
          imperialPercent: status.imperialPercent,
          controller: status.controller,
          contested: status.contested,
          timestampMs: status.timestampMs,
        }
      : {
          rebel: 50,
          imperial: 50,
          rebelPercent: 50,
          imperialPercent: 50,
          controller: 'neutral',
          contested: true,
          timestampMs: 0,
        };
    return Object.freeze({
      key: def.key,
      planet: def.planet,
      name: def.name,
      x: def.x,
      z: def.z,
      size: def.size,
      selected: def.key === selectedRegionKey,
      ...bal,
    });
  }

  function getGcwStanding() {
    const allRegions = [];
    let rebSum = 0;
    let impSum = 0;
    let contestedTotal = 0;
    for (const def of regionDefs.values()) {
      const entry = buildRegionEntry(def);
      allRegions.push(entry);
      rebSum += entry.rebelPercent;
      impSum += entry.imperialPercent;
      if (entry.contested) contestedTotal += 1;
    }

    const filterPlanet = filter.planet;
    const filteredRegions = allRegions.filter((r) => {
      if (filterPlanet && r.planet !== filterPlanet) return false;
      if (filter.contestedOnly && !r.contested) return false;
      return true;
    });
    filteredRegions.sort(
      (a, b) => a.planet.localeCompare(b.planet) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
    );

    const targetPlanet = filterPlanet || activePlanet;
    const summary = gcwStatus.getPlanetSummary(targetPlanet);
    const galaxyAverage = allRegions.length > 0
      ? Object.freeze({
          regionCount: allRegions.length,
          contestedCount: contestedTotal,
          rebelPercent: Math.round((rebSum / allRegions.length) * 10) / 10,
          imperialPercent: Math.round((impSum / allRegions.length) * 10) / 10,
          controller: rebSum > impSum ? 'rebel' : impSum > rebSum ? 'imperial' : 'neutral',
        })
      : Object.freeze({
          regionCount: 0,
          contestedCount: 0,
          rebelPercent: 50,
          imperialPercent: 50,
          controller: 'neutral',
        });

    const selectedDef = selectedRegionKey ? regionDefs.get(selectedRegionKey) : null;
    const selectedRegion = selectedDef ? buildRegionEntry(selectedDef) : null;

    const groups = [...groupStandings.values()]
      .sort((a, b) => a.group.localeCompare(b.group))
      .map((g) => Object.freeze({ ...g }));

    const imperialHistory = gildImpHistoryState?.map
      ? [...gildImpHistoryState.map.entries()].map(([k, v]) =>
          Object.freeze({ key: sanitizeText(k?.key, 64), index: Number(k?.value) || 0, imperialPercent: v }),
        )
      : [];
    const groupHistory = gildGroupHistoryState?.map
      ? [...gildGroupHistoryState.map.entries()].map(([k, v]) =>
          Object.freeze({ key: sanitizeText(k?.key, 64), index: Number(k?.value) || 0, imperialPercent: v }),
        )
      : [];
    const otherGalaxies = gildImpOtherState?.map
      ? [...gildImpOtherState.map.entries()].map(([k, v]) =>
          Object.freeze({ galaxy: sanitizeText(k?.first, 48), region: sanitizeText(k?.second, 64), imperialPercent: v }),
        )
      : [];
    const groupOtherGalaxies = gildGroupOtherState?.map
      ? [...gildGroupOtherState.map.entries()].map(([k, v]) =>
          Object.freeze({ galaxy: sanitizeText(k?.first, 48), group: sanitizeText(k?.second, 64), imperialPercent: v }),
        )
      : [];

    return Object.freeze({
      planet: targetPlanet,
      summary,
      galaxyAverage,
      selectedRegionKey,
      selectedRegion,
      regions: Object.freeze(filteredRegions),
      allRegionCount: allRegions.length,
      groups: Object.freeze(groups),
      groupCount: groups.length,
      history: gcwStatus.getHistory(selectedRegionKey),
      imperialHistory: Object.freeze(imperialHistory),
      groupHistory: Object.freeze(groupHistory),
      otherGalaxies: Object.freeze(otherGalaxies),
      groupOtherGalaxies: Object.freeze(groupOtherGalaxies),
    });
  }

  function getSnapshot() {
    const sponsored = filter.includeSponsored
      ? [...sponsoredMap.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
      : [];
    const summary = getGuildSummary();
    return Object.freeze({
      filter: Object.freeze({ ...filter }),
      guild: Object.freeze({
        summary,
        roster: getFilteredRoster(),
        sponsored: Object.freeze(sponsored),
        responses: Object.freeze([...guildResponses.values()]),
        abbrevs: summary.abbrevs,
        city: cityState,
      }),
      gcw: getGcwStanding(),
      stats: Object.freeze({ ...stats }),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      fn(snap);
    }
  }

  function selectRegion(regionKey) {
    if (regionKey === null || regionKey === undefined || regionKey === '') {
      if (selectedRegionKey !== null) {
        selectedRegionKey = null;
        notify();
      }
      return null;
    }
    const resolved = resolveRegionKey(String(regionKey));
    if (!resolved) return null;
    selectedRegionKey = resolved;
    const def = regionDefs.get(resolved) ?? {
      key: resolved,
      planet: gcwStatus.getRegion(resolved)?.planet ?? activePlanet,
      name: resolved,
      x: null,
      z: null,
      size: null,
    };
    const standing = buildRegionEntry(def);
    notify();
    return standing;
  }

  function setFilter(next) {
    if (!next || typeof next !== 'object') {
      return Object.freeze({ ...filter });
    }
    const updated = { ...filter };
    if (Object.hasOwn(next, 'search')) {
      updated.search = sanitizeText(next.search, 64);
    }
    if (Object.hasOwn(next, 'onlineOnly')) {
      updated.onlineOnly = Boolean(next.onlineOnly);
    }
    if (Object.hasOwn(next, 'minRank')) {
      updated.minRank = clamp(Math.trunc(Number(next.minRank) || 0), 0, maxRank);
    }
    if (Object.hasOwn(next, 'maxRank')) {
      const mr = Number(next.maxRank);
      updated.maxRank = Number.isFinite(mr) ? clamp(Math.trunc(mr), 0, maxRank) : maxRank;
    }
    if (updated.minRank > updated.maxRank) {
      const swap = updated.minRank;
      updated.minRank = updated.maxRank;
      updated.maxRank = swap;
    }
    if (Object.hasOwn(next, 'requiredPermissions')) {
      updated.requiredPermissions = resolvePermissionMask(next.requiredPermissions);
    }
    if (Object.hasOwn(next, 'sortBy') && GUILD_SORT_KEYS.has(next.sortBy)) {
      updated.sortBy = next.sortBy;
    }
    if (Object.hasOwn(next, 'sortDir')) {
      updated.sortDir = next.sortDir === 'desc' ? 'desc' : 'asc';
    }
    if (Object.hasOwn(next, 'planet')) {
      const p = sanitizeText(next.planet, 32).toLowerCase();
      updated.planet = p || null;
    }
    if (Object.hasOwn(next, 'contestedOnly')) {
      updated.contestedOnly = Boolean(next.contestedOnly);
    }
    if (Object.hasOwn(next, 'includeSponsored')) {
      updated.includeSponsored = Boolean(next.includeSponsored);
    }
    filter = updated;
    notify();
    return Object.freeze({ ...filter });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function reset() {
    guildRoster = new GuildRosterModel({ maxMembers, maxRank });
    gcwStatus = new GcwStatusModel({ maxHistory: SWG_GCW_LIMITS.maxHistoryEntries, clock });
    filter = createInitialFilter(null);
    activePlanet = defaultPlanet;
    guildName = sanitizeText(options.guildName, 64) || '';
    cityState = normalizeCity(options.city);
    selectedRegionKey = null;
    gildAbbrevsState = null;
    gildImpRegionState = null;
    gildImpGroupState = null;
    gildImpHistoryState = null;
    gildGroupHistoryState = null;
    gildImpOtherState = null;
    gildGroupOtherState = null;
    gildTargetId = null;
    guildResponses = new Map();
    memberMeta = new Map();
    sponsoredMap = new Map();
    regionDefs = new Map();
    regionScoreKeys = new Map();
    gcwGroupsRaw = new Map();
    groupStandings = new Map();
    stats = {
      packetsApplied: 0,
      packetsIgnored: 0,
      packetsInvalid: 0,
      messagesApplied: 0,
      gildUpdates: 0,
      lastMessageType: null,
      gildSchemaLoaded: GILD_SCHEMA_READY,
    };
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectRegion,
    setFilter,
    getGuildSummary,
    getGcwStanding,
    getSnapshot,
    subscribe,
    reset,
  });
}

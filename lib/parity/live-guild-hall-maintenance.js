// Live Guild Hall, Structure Lots, Maintenance & Permissions Ledger runtime.
// Reuses SWG parity object schemas (BUIO/GILD from object-baselines-ext.js),
// SAFE_KEY_RE (ui-mediators.js), and the unified object dispatcher (index.js).
//
// Pure browser/Node-safe ESM: zero node:* imports, zero host paths, zero node globals.

import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, parseParityObjectMessage } from './index.js';

const HOUR_MS = 3_600_000;

export const GUILD_HALL_PERMISSION_LISTS = Object.freeze([
  'admin',
  'entry',
  'vendor',
  'hopper',
  'ban',
]);

export const GUILD_HALL_STRUCTURE_KINDS = Object.freeze([
  'guild_hall',
  'player_house',
  'vendor_hall',
  'harvester',
  'factory',
  'civic',
]);

export const GUILD_HALL_LIMITS = Object.freeze({
  defaultMaxLots: 10,
  maxLotsCap: 100,
  defaultItemCap: 250,
  maxItemCap: 1000,
  maxStructures: 256,
  maxPermissionMembers: 128,
  maxCredits: 1_000_000_000,
  maxRatePerHour: 1_000_000,
  maxDecayPerTick: 100,
  defaultDecayRatePerHour: 5,
  lowRunwayHours: 24,
  maxLedgerEntries: 256,
});

const DEFAULT_LOTS_BY_KIND = Object.freeze({
  guild_hall: 5,
  player_house: 1,
  vendor_hall: 2,
  harvester: 1,
  factory: 1,
  civic: 0,
});

const PERMISSION_LIST_SET = new Set(GUILD_HALL_PERMISSION_LISTS);
const STRUCTURE_KIND_SET = new Set(GUILD_HALL_STRUCTURE_KINDS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const STRUCTURE_TAG_SCHEMA_STATUS = Object.freeze({
  BUIO: Boolean(
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO]?.[BASELINE_PACKAGE_IDS.SHARED] &&
      EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO]?.[BASELINE_PACKAGE_IDS.SHARED_NP],
  ),
  GILD: Boolean(
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.GILD]?.[BASELINE_PACKAGE_IDS.SHARED] &&
      EXT_OBJECT_SCHEMAS[OBJECT_TAGS.GILD]?.[BASELINE_PACKAGE_IDS.SHARED_NP],
  ),
  buioWireTag: OBJECT_TAGS.BUIO,
  gildWireTag: OBJECT_TAGS.GILD,
  indexIncludesBuio: PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.BUIO),
  indexIncludesGild: PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.GILD),
  safeKeyPattern: SAFE_KEY_RE.source,
});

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

function isForbiddenKey(raw) {
  return FORBIDDEN_KEYS.has(String(raw ?? '').trim().toLowerCase());
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampFinite(value, min, max, fallback) {
  if (!isFiniteNumber(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function sanitizeText(raw, maxLength = 64) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return '';
  }
  const normalized = String(raw)
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .trim();
  return normalized.length > maxLength ? normalized.slice(0, maxLength) : normalized;
}

function normalizeKeyId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return null;
  }
  const s = String(raw).trim();
  if (!s || isForbiddenKey(s) || !SAFE_KEY_RE.test(s)) return null;
  return s;
}

function normalizeListName(raw) {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  if (!lower || isForbiddenKey(lower)) return null;
  return PERMISSION_LIST_SET.has(lower) ? lower : null;
}

function sanitizePlayerName(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return null;
  }
  const rawStr = String(raw);
  if (rawStr.includes('\0')) return null;
  const clean = sanitizeText(rawStr, 64);
  if (!clean || isForbiddenKey(clean)) return null;
  return clean;
}

function normalizeKind(raw) {
  if (typeof raw !== 'string') return 'guild_hall';
  const lower = raw.trim().toLowerCase();
  return STRUCTURE_KIND_SET.has(lower) ? lower : 'guild_hall';
}

function defaultLotsForKind(kind) {
  return Object.hasOwn(DEFAULT_LOTS_BY_KIND, kind) ? DEFAULT_LOTS_BY_KIND[kind] : 1;
}

function createEmptyPermissionSets() {
  const map = new Map();
  for (const list of GUILD_HALL_PERMISSION_LISTS) {
    map.set(list, new Map());
  }
  return map;
}

function snapshotPermissions(permSets) {
  const out = {};
  for (const list of GUILD_HALL_PERMISSION_LISTS) {
    const members = permSets.get(list);
    out[list] = members ? [...members.values()] : [];
  }
  return out;
}

function isValidByteView(packet) {
  if (!(packet instanceof Uint8Array)) return false;
  try {
    return !packet.buffer?.detached;
  } catch {
    return false;
  }
}

function tryDecodeObjectPacket(packet) {
  if (!isValidByteView(packet)) return null;
  try {
    return parseParityObjectMessage(packet) ?? null;
  } catch {
    return null;
  }
}

export function computeGuildHallRunway(
  balance,
  hourlyRate,
  nowMs = 0,
  lowRunwayHours = GUILD_HALL_LIMITS.lowRunwayHours,
) {
  const safeBalance = clampFinite(balance, 0, GUILD_HALL_LIMITS.maxCredits, 0);
  const safeRate = clampFinite(hourlyRate, 0, GUILD_HALL_LIMITS.maxRatePerHour, 0);
  const safeNow = isFiniteNumber(nowMs) ? nowMs : 0;
  const safeLowHours = clampFinite(lowRunwayHours, 1, 720, GUILD_HALL_LIMITS.lowRunwayHours);
  const ratePerDay = safeRate * 24;

  if (safeRate === 0) {
    return deepFreeze({
      balance: safeBalance,
      hourlyRate: 0,
      dailyRate: 0,
      hoursRemaining: Infinity,
      daysRemaining: Infinity,
      depleted: false,
      low: false,
      depletedAtMs: null,
    });
  }

  if (safeBalance <= 0) {
    return deepFreeze({
      balance: 0,
      hourlyRate: safeRate,
      dailyRate: ratePerDay,
      hoursRemaining: 0,
      daysRemaining: 0,
      depleted: true,
      low: true,
      depletedAtMs: safeNow,
    });
  }

  const hoursRemaining = safeBalance / safeRate;
  const daysRemaining = hoursRemaining / 24;
  return deepFreeze({
    balance: safeBalance,
    hourlyRate: safeRate,
    dailyRate: ratePerDay,
    hoursRemaining,
    daysRemaining,
    depleted: false,
    low: hoursRemaining <= safeLowHours,
    depletedAtMs: safeNow + Math.round(hoursRemaining * HOUR_MS),
  });
}

function computeStatus(struct, runway) {
  if (struct.packed) return 'packed';
  if (struct.condition <= 0) return 'condemned';
  if (runway.depleted) return 'decaying';
  if (runway.low) return 'low_funds';
  return 'active';
}

function projectStructure(struct, nowMs, lowRunwayHours) {
  let balance = struct.maintenanceBalance;
  let condition = struct.condition;

  if (!struct.packed && isFiniteNumber(nowMs)) {
    if (struct.hourlyRate > 0) {
      if (balance > 0 && nowMs > struct.lastTickAtMs) {
        const elapsedHours = (nowMs - struct.lastTickAtMs) / HOUR_MS;
        const burnNeeded = elapsedHours * struct.hourlyRate;
        if (balance >= burnNeeded) {
          balance -= burnNeeded;
          if (balance <= 1e-9) balance = 0;
        } else {
          const fundedHours = balance / struct.hourlyRate;
          balance = 0;
          const unfundedHours = Math.max(0, elapsedHours - fundedHours);
          if (unfundedHours > 0 && condition > 0) {
            condition = Math.max(0, condition - unfundedHours * struct.decayRatePerHour);
          }
        }
      } else if (balance === 0 && condition > 0) {
        const decayBaseMs =
          struct.lastDecayAtMs !== null
            ? Math.max(struct.lastTickAtMs, struct.lastDecayAtMs)
            : struct.lastTickAtMs;
        if (nowMs > decayBaseMs) {
          const unfundedHours = (nowMs - decayBaseMs) / HOUR_MS;
          condition = Math.max(0, condition - unfundedHours * struct.decayRatePerHour);
        }
      }
    }
  }

  const runway = computeGuildHallRunway(balance, struct.packed ? 0 : struct.hourlyRate, nowMs, lowRunwayHours);
  const status = computeStatus({ ...struct, condition }, runway);
  const lotsUsed = struct.packed ? 0 : struct.lots;

  return {
    id: struct.id,
    name: struct.name,
    kind: struct.kind,
    planet: struct.planet,
    owner: struct.owner,
    guildId: struct.guildId,
    guildAbbrev: struct.guildAbbrev,
    wireTag: struct.wireTag,
    tagName: struct.tagName,
    lots: struct.lots,
    lotsUsed,
    packed: struct.packed,
    packedAtMs: struct.packedAtMs,
    status,
    maintenanceBalance: balance,
    hourlyRate: struct.hourlyRate,
    dailyRate: struct.hourlyRate * 24,
    runway,
    condition,
    maxCondition: struct.maxCondition,
    decayRatePerHour: struct.decayRatePerHour,
    itemCap: struct.itemCap,
    itemCount: struct.itemCount,
    overCap: struct.itemCount > struct.itemCap,
    permissions: snapshotPermissions(struct.permissions),
    accessList: [...struct.accessList],
    guildAccessList: [...struct.guildAccessList],
    lastTickAtMs: struct.lastTickAtMs,
    lastDecayAtMs: struct.lastDecayAtMs,
    createdAtMs: struct.createdAtMs,
  };
}

export function createGuildHallMaintenanceRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const hasClockFn = typeof options.clock === 'function';
  const initialNowMs = isFiniteNumber(options.nowMs)
    ? options.nowMs
    : hasClockFn
      ? (() => {
          const v = options.clock();
          return isFiniteNumber(v) ? v : 0;
        })()
      : 0;

  const initialMaxLots = Math.trunc(
    clampFinite(
      options.maxLots,
      0,
      GUILD_HALL_LIMITS.maxLotsCap,
      GUILD_HALL_LIMITS.defaultMaxLots,
    ),
  );
  const maxStructures = Math.trunc(
    clampFinite(
      options.maxStructures,
      1,
      GUILD_HALL_LIMITS.maxStructures,
      GUILD_HALL_LIMITS.maxStructures,
    ),
  );
  const maxPermissionMembers = Math.trunc(
    clampFinite(
      options.maxPermissionMembers,
      1,
      GUILD_HALL_LIMITS.maxPermissionMembers,
      GUILD_HALL_LIMITS.maxPermissionMembers,
    ),
  );
  const defaultDecayRatePerHour = clampFinite(
    options.decayRatePerHour,
    0,
    GUILD_HALL_LIMITS.maxDecayPerTick,
    GUILD_HALL_LIMITS.defaultDecayRatePerHour,
  );
  const lowRunwayHours = clampFinite(
    options.lowRunwayHours,
    1,
    720,
    GUILD_HALL_LIMITS.lowRunwayHours,
  );
  const maxLedgerEntries = Math.trunc(
    clampFinite(
      options.maxLedgerEntries,
      1,
      GUILD_HALL_LIMITS.maxLedgerEntries,
      GUILD_HALL_LIMITS.maxLedgerEntries,
    ),
  );
  const baseGuildAbbrev = sanitizeText(options.guildAbbrev ?? '', 16);

  const structures = new Map();
  const listeners = new Set();
  const guildAbbrevs = new Set();
  if (baseGuildAbbrev) guildAbbrevs.add(baseGuildAbbrev);
  let ledger = [];
  let maxLots = initialMaxLots;
  let currentNowMs = initialNowMs;
  let ledgerSeq = 0;

  function resolveNowMs(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      return isFiniteNumber(explicitNowMs) ? explicitNowMs : null;
    }
    if (hasClockFn) {
      const val = options.clock();
      return isFiniteNumber(val) ? val : currentNowMs;
    }
    return currentNowMs;
  }

  function computeUsedLots(excludeId = null) {
    let total = 0;
    for (const struct of structures.values()) {
      if (struct.id === excludeId || struct.packed) continue;
      total += struct.lots;
    }
    return total;
  }

  function pushLedger(type, payload, atMs) {
    ledgerSeq += 1;
    ledger.push({
      seq: ledgerSeq,
      type,
      atMs: isFiniteNumber(atMs) ? atMs : currentNowMs,
      ...payload,
    });
    if (ledger.length > maxLedgerEntries) {
      ledger = ledger.slice(ledger.length - maxLedgerEntries);
    }
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      fn(snap);
    }
  }

  function registerStructure(input) {
    if (!input || typeof input !== 'object') {
      return deepFreeze({ ok: false, reason: 'invalid_structure' });
    }
    const id = normalizeKeyId(input.id);
    if (!id) {
      return deepFreeze({ ok: false, reason: 'invalid_id' });
    }

    const existing = structures.get(id);
    if (!existing && structures.size >= maxStructures) {
      return deepFreeze({ ok: false, reason: 'structure_limit_reached', maxStructures });
    }

    let decoded = null;
    if (input.baselinePacket !== undefined) {
      decoded = tryDecodeObjectPacket(input.baselinePacket);
      if (!decoded) {
        return deepFreeze({ ok: false, reason: 'invalid_baseline_packet' });
      }
      if (decoded.wireTag === OBJECT_TAGS.GILD && Array.isArray(decoded.fields?.abbrevs?.values)) {
        for (const abbrev of decoded.fields.abbrevs.values) {
          const cleanAbbrev = sanitizeText(abbrev, 16);
          if (cleanAbbrev && guildAbbrevs.size < 64) guildAbbrevs.add(cleanAbbrev);
        }
      }
    }

    const kind = normalizeKind(input.kind ?? existing?.kind ?? 'guild_hall');
    const lotsRaw = input.lots !== undefined ? input.lots : existing?.lots ?? defaultLotsForKind(kind);
    if (input.lots !== undefined && !isFiniteNumber(input.lots)) {
      return deepFreeze({ ok: false, reason: 'invalid_lots' });
    }
    const lots = Math.trunc(clampFinite(lotsRaw, 0, GUILD_HALL_LIMITS.maxLotsCap, 0));
    const packed = Boolean(input.packed ?? false);

    const usedExcludingSelf = computeUsedLots(id);
    const projectedUsed = usedExcludingSelf + (packed ? 0 : lots);
    if (!packed && projectedUsed > maxLots) {
      return deepFreeze({
        ok: false,
        reason: 'lot_limit_exceeded',
        usedLots: usedExcludingSelf,
        maxLots,
        requiredLots: lots,
      });
    }

    const balanceRaw =
      input.maintenanceBalance !== undefined
        ? input.maintenanceBalance
        : input.credits !== undefined
          ? input.credits
          : existing?.maintenanceBalance ?? 0;
    if (!isFiniteNumber(balanceRaw) || balanceRaw < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_balance' });
    }
    const maintenanceBalance = clampFinite(balanceRaw, 0, GUILD_HALL_LIMITS.maxCredits, 0);

    let hourlyRate = existing?.hourlyRate ?? 0;
    if (input.hourlyRate !== undefined) {
      if (!isFiniteNumber(input.hourlyRate) || input.hourlyRate < 0) {
        return deepFreeze({ ok: false, reason: 'invalid_rate' });
      }
      hourlyRate = clampFinite(input.hourlyRate, 0, GUILD_HALL_LIMITS.maxRatePerHour, 0);
    } else if (input.dailyRate !== undefined) {
      if (!isFiniteNumber(input.dailyRate) || input.dailyRate < 0) {
        return deepFreeze({ ok: false, reason: 'invalid_rate' });
      }
      hourlyRate = clampFinite(input.dailyRate / 24, 0, GUILD_HALL_LIMITS.maxRatePerHour, 0);
    }

    const maxConditionRaw = input.maxCondition !== undefined ? input.maxCondition : existing?.maxCondition ?? 100;
    if (!isFiniteNumber(maxConditionRaw) || maxConditionRaw <= 0) {
      return deepFreeze({ ok: false, reason: 'invalid_condition' });
    }
    const maxCondition = clampFinite(maxConditionRaw, 1, 10_000, 100);

    let conditionRaw = input.condition !== undefined ? input.condition : existing?.condition ?? maxCondition;
    if (decoded?.wireTag === OBJECT_TAGS.BUIO && decoded.fields) {
      if (isFiniteNumber(decoded.fields.maxHitPoints) && decoded.fields.maxHitPoints > 0 && isFiniteNumber(decoded.fields.damageTaken)) {
        const pct = Math.max(0, 1 - decoded.fields.damageTaken / decoded.fields.maxHitPoints) * maxCondition;
        if (input.condition === undefined) conditionRaw = pct;
      }
    }
    if (!isFiniteNumber(conditionRaw) || conditionRaw < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_condition' });
    }
    const condition = clampFinite(conditionRaw, 0, maxCondition, maxCondition);

    const decayRateRaw =
      input.decayRatePerHour !== undefined
        ? input.decayRatePerHour
        : existing?.decayRatePerHour ?? defaultDecayRatePerHour;
    if (!isFiniteNumber(decayRateRaw) || decayRateRaw < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_decay_rate' });
    }
    const decayRatePerHour = clampFinite(
      decayRateRaw,
      0,
      GUILD_HALL_LIMITS.maxDecayPerTick,
      defaultDecayRatePerHour,
    );

    const itemCapRaw =
      input.itemCap !== undefined
        ? input.itemCap
        : existing?.itemCap ?? GUILD_HALL_LIMITS.defaultItemCap;
    if (!isFiniteNumber(itemCapRaw) || itemCapRaw < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_item_cap' });
    }
    const itemCap = Math.trunc(clampFinite(itemCapRaw, 0, GUILD_HALL_LIMITS.maxItemCap, GUILD_HALL_LIMITS.defaultItemCap));

    const itemCountRaw = input.itemCount !== undefined ? input.itemCount : existing?.itemCount ?? 0;
    if (!isFiniteNumber(itemCountRaw) || itemCountRaw < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_item_count' });
    }
    const itemCount = Math.trunc(clampFinite(itemCountRaw, 0, GUILD_HALL_LIMITS.maxItemCap * 10, 0));

    const decodedName =
      decoded?.wireTag === OBJECT_TAGS.BUIO && typeof decoded.fields?.objectName === 'string'
        ? decoded.fields.objectName
        : '';
    const name = sanitizeText(input.name ?? existing?.name ?? (decodedName || id), 64) || id;
    const planet = sanitizeText(input.planet ?? existing?.planet ?? 'tatooine', 32).toLowerCase() || 'tatooine';
    const owner = sanitizeText(input.owner ?? existing?.owner ?? '', 64);
    const guildId = input.guildId !== undefined ? normalizeKeyId(input.guildId) : existing?.guildId ?? null;
    const guildAbbrev = sanitizeText(
      input.guildAbbrev ?? existing?.guildAbbrev ?? baseGuildAbbrev,
      16,
    );
    if (guildAbbrev && guildAbbrevs.size < 64) guildAbbrevs.add(guildAbbrev);

    const wireTag =
      decoded?.wireTag === OBJECT_TAGS.BUIO || decoded?.wireTag === OBJECT_TAGS.GILD
        ? decoded.wireTag
        : input.wireTag === OBJECT_TAGS.GILD
          ? OBJECT_TAGS.GILD
          : OBJECT_TAGS.BUIO;
    const tagName = wireTag === OBJECT_TAGS.GILD ? 'GILD' : 'BUIO';

    const permSets = existing ? existing.permissions : createEmptyPermissionSets();
    if (input.permissions && typeof input.permissions === 'object') {
      for (const list of GUILD_HALL_PERMISSION_LISTS) {
        if (!Object.hasOwn(input.permissions, list)) continue;
        const arr = input.permissions[list];
        if (!Array.isArray(arr)) continue;
        const targetSet = new Map();
        for (let i = 0; i < arr.length && targetSet.size < maxPermissionMembers; i += 1) {
          const cleanPlayer = sanitizePlayerName(arr[i]);
          if (!cleanPlayer) continue;
          targetSet.set(cleanPlayer.toLowerCase(), cleanPlayer);
        }
        permSets.set(list, targetSet);
      }
    }

    const accessList = new Set(existing?.accessList ?? []);
    const guildAccessList = new Set(existing?.guildAccessList ?? []);
    if (decoded?.wireTag === OBJECT_TAGS.BUIO && decoded.fields) {
      if (Array.isArray(decoded.fields.accessList?.values)) {
        for (const item of decoded.fields.accessList.values) accessList.add(String(item));
      }
      if (Array.isArray(decoded.fields.guildAccessList?.values)) {
        for (const item of decoded.fields.guildAccessList.values) guildAccessList.add(String(item));
      }
    }

    const atMs = resolveNowMs(input.createdAtMs);
    const createdAtMs = atMs !== null ? atMs : currentNowMs;

    const record = {
      id,
      name,
      kind,
      planet,
      owner,
      guildId,
      guildAbbrev,
      wireTag,
      tagName,
      lots,
      packed,
      packedAtMs: packed ? createdAtMs : null,
      maintenanceBalance,
      hourlyRate,
      condition,
      maxCondition,
      decayRatePerHour,
      itemCap,
      itemCount,
      permissions: permSets,
      accessList,
      guildAccessList,
      lastTickAtMs: createdAtMs,
      lastDecayAtMs: null,
      createdAtMs,
    };

    structures.set(id, record);
    const usedLots = computeUsedLots();
    pushLedger('register', { structId: id, lots, kind, packed }, createdAtMs);
    notify();

    return deepFreeze({
      ok: true,
      id,
      structure: projectStructure(record, createdAtMs, lowRunwayHours),
      usedLots,
      remainingLots: Math.max(0, maxLots - usedLots),
    });
  }

  function setLotLimit(nextMaxLots) {
    if (!isFiniteNumber(nextMaxLots) || nextMaxLots < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_lot_limit' });
    }
    maxLots = Math.trunc(clampFinite(nextMaxLots, 0, GUILD_HALL_LIMITS.maxLotsCap, maxLots));
    const usedLots = computeUsedLots();
    const overLimit = usedLots > maxLots;
    const atMs = resolveNowMs();
    pushLedger('lot_limit', { maxLots, usedLots, overLimit }, atMs);
    notify();
    return deepFreeze({
      ok: true,
      maxLots,
      usedLots,
      remainingLots: Math.max(0, maxLots - usedLots),
      overLimit,
    });
  }

  function depositMaintenance(structId, credits) {
    const id = normalizeKeyId(structId);
    const struct = id ? structures.get(id) : null;
    if (!struct) {
      return deepFreeze({ ok: false, reason: 'not_found' });
    }
    if (struct.packed) {
      return deepFreeze({ ok: false, reason: 'structure_packed' });
    }
    if (!isFiniteNumber(credits) || credits <= 0) {
      return deepFreeze({ ok: false, reason: 'invalid_amount' });
    }
    const previous = struct.maintenanceBalance;
    const nextBalance = clampFinite(
      previous + credits,
      0,
      GUILD_HALL_LIMITS.maxCredits,
      previous,
    );
    const deposited = nextBalance - previous;
    struct.maintenanceBalance = nextBalance;
    if (nextBalance > 0) {
      struct.lastDecayAtMs = null;
    }
    const atMs = resolveNowMs();
    const runway = computeGuildHallRunway(nextBalance, struct.hourlyRate, atMs ?? currentNowMs, lowRunwayHours);
    pushLedger('deposit', { structId: id, deposited, balance: nextBalance }, atMs);
    notify();
    return deepFreeze({
      ok: true,
      id,
      deposited,
      balance: nextBalance,
      runway,
    });
  }

  function setPermission(structId, list, player, allow) {
    const id = normalizeKeyId(structId);
    const struct = id ? structures.get(id) : null;
    if (!struct) {
      return deepFreeze({ ok: false, reason: 'not_found' });
    }
    const normList = normalizeListName(list);
    if (!normList) {
      return deepFreeze({ ok: false, reason: 'invalid_list' });
    }
    const cleanPlayer = sanitizePlayerName(player);
    if (!cleanPlayer) {
      return deepFreeze({ ok: false, reason: 'invalid_player' });
    }
    const allowed = Boolean(allow);
    const memberMap = struct.permissions.get(normList);
    const folded = cleanPlayer.toLowerCase();

    if (allowed) {
      if (!memberMap.has(folded) && memberMap.size >= maxPermissionMembers) {
        return deepFreeze({
          ok: false,
          reason: 'list_full',
          list: normList,
          maxMembers: maxPermissionMembers,
        });
      }
      memberMap.set(folded, cleanPlayer);
    } else {
      memberMap.delete(folded);
    }

    const atMs = resolveNowMs();
    const members = [...memberMap.values()];
    pushLedger('permission', { structId: id, list: normList, player: cleanPlayer, allow: allowed }, atMs);
    notify();
    return deepFreeze({
      ok: true,
      id,
      list: normList,
      player: cleanPlayer,
      allow: allowed,
      members,
    });
  }

  function setItemCap(structId, count) {
    const id = normalizeKeyId(structId);
    const struct = id ? structures.get(id) : null;
    if (!struct) {
      return deepFreeze({ ok: false, reason: 'not_found' });
    }
    if (!isFiniteNumber(count) || count < 0) {
      return deepFreeze({ ok: false, reason: 'invalid_item_cap' });
    }
    const nextCap = Math.trunc(clampFinite(count, 0, GUILD_HALL_LIMITS.maxItemCap, struct.itemCap));
    struct.itemCap = nextCap;
    const overCap = struct.itemCount > struct.itemCap;
    const atMs = resolveNowMs();
    pushLedger('item_cap', { structId: id, itemCap: nextCap, itemCount: struct.itemCount }, atMs);
    notify();
    return deepFreeze({
      ok: true,
      id,
      itemCap: nextCap,
      itemCount: struct.itemCount,
      overCap,
    });
  }

  function recordDecayTick(nowMs) {
    const safeNow = resolveNowMs(nowMs);
    if (safeNow === null) {
      return deepFreeze({ ok: false, reason: 'invalid_time' });
    }

    const decayedIds = [];
    let condemnedCount = 0;

    for (const struct of structures.values()) {
      if (struct.packed || struct.maintenanceBalance > 0 || struct.condition <= 0) continue;

      const baseMs = Math.max(
        struct.createdAtMs ?? 0,
        struct.lastTickAtMs ?? 0,
        struct.lastDecayAtMs ?? 0,
      );
      if (safeNow <= baseMs) continue;
      const hours = (safeNow - baseMs) / HOUR_MS;

      const loss = Math.min(struct.condition, hours * struct.decayRatePerHour);
      if (loss > 0) {
        struct.condition = Math.max(0, struct.condition - loss);
        struct.lastDecayAtMs = safeNow;
        decayedIds.push(struct.id);
        if (struct.condition === 0) condemnedCount += 1;
      }
    }

    if (safeNow > currentNowMs) currentNowMs = safeNow;

    if (decayedIds.length > 0) {
      pushLedger(
        'decay_tick',
        { decayedCount: decayedIds.length, condemnedCount, decayedIds: [...decayedIds] },
        safeNow,
      );
      notify();
    }

    return deepFreeze({
      ok: true,
      nowMs: safeNow,
      decayedCount: decayedIds.length,
      condemnedCount,
      decayedIds,
    });
  }

  function packStructure(structId) {
    const id = normalizeKeyId(structId);
    const struct = id ? structures.get(id) : null;
    if (!struct) {
      return deepFreeze({ ok: false, reason: 'not_found' });
    }
    if (struct.packed) {
      const usedLots = computeUsedLots();
      return deepFreeze({
        ok: true,
        id,
        alreadyPacked: true,
        lotsReleased: 0,
        usedLots,
        remainingLots: Math.max(0, maxLots - usedLots),
      });
    }
    const atMs = resolveNowMs() ?? currentNowMs;
    struct.packed = true;
    struct.packedAtMs = atMs;
    const lotsReleased = struct.lots;
    const usedLots = computeUsedLots();
    pushLedger('pack', { structId: id, lotsReleased }, atMs);
    notify();
    return deepFreeze({
      ok: true,
      id,
      alreadyPacked: false,
      lotsReleased,
      usedLots,
      remainingLots: Math.max(0, maxLots - usedLots),
    });
  }

  function tick(nowMs) {
    const safeNow = resolveNowMs(nowMs);
    if (safeNow === null) {
      return deepFreeze({ ok: false, reason: 'invalid_time' });
    }
    const elapsedMs = Math.max(0, safeNow - currentNowMs);
    let burnedCredits = 0;
    let decayedCount = 0;
    let condemnedCount = 0;
    let changed = false;

    for (const struct of structures.values()) {
      if (struct.packed) continue;
      if (safeNow <= struct.lastTickAtMs) continue;
      const elapsedHours = (safeNow - struct.lastTickAtMs) / HOUR_MS;
      if (struct.hourlyRate > 0) {
        if (struct.maintenanceBalance > 0) {
          const burnNeeded = elapsedHours * struct.hourlyRate;
          if (struct.maintenanceBalance >= burnNeeded) {
            struct.maintenanceBalance -= burnNeeded;
            if (struct.maintenanceBalance <= 1e-9) {
              struct.maintenanceBalance = 0;
              struct.lastDecayAtMs = safeNow;
            } else {
              struct.lastDecayAtMs = null;
            }
            burnedCredits += burnNeeded;
            changed = true;
          } else {
            const fundedHours = struct.maintenanceBalance / struct.hourlyRate;
            burnedCredits += struct.maintenanceBalance;
            struct.maintenanceBalance = 0;
            changed = true;
            const unfundedHours = Math.max(0, elapsedHours - fundedHours);
            if (unfundedHours > 0 && struct.condition > 0) {
              const before = struct.condition;
              struct.condition = Math.max(0, struct.condition - unfundedHours * struct.decayRatePerHour);
              if (struct.condition < before) {
                decayedCount += 1;
                if (struct.condition === 0) condemnedCount += 1;
              }
            }
            struct.lastDecayAtMs = safeNow;
          }
        } else if (struct.condition > 0) {
          const decayBaseMs =
            struct.lastDecayAtMs !== null
              ? Math.max(struct.lastTickAtMs, struct.lastDecayAtMs)
              : struct.lastTickAtMs;
          if (safeNow > decayBaseMs) {
            const unfundedHours = (safeNow - decayBaseMs) / HOUR_MS;
            const before = struct.condition;
            struct.condition = Math.max(0, struct.condition - unfundedHours * struct.decayRatePerHour);
            if (struct.condition < before) {
              decayedCount += 1;
              changed = true;
              if (struct.condition === 0) condemnedCount += 1;
            }
            struct.lastDecayAtMs = safeNow;
          }
        }
      }
      struct.lastTickAtMs = safeNow;
    }

    if (safeNow > currentNowMs) {
      currentNowMs = safeNow;
    }

    if (changed) {
      pushLedger('tick', { elapsedMs, burnedCredits, decayedCount, condemnedCount }, safeNow);
      notify();
    }

    return deepFreeze({
      ok: true,
      nowMs: safeNow,
      elapsedMs,
      burnedCredits,
      decayedCount,
      condemnedCount,
    });
  }

  function getSnapshot(nowMs) {
    const safeNow = resolveNowMs(nowMs) ?? currentNowMs;
    const sorted = [...structures.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const projected = sorted.map((s) => projectStructure(s, safeNow, lowRunwayHours));

    let usedLots = 0;
    let activeCount = 0;
    let packedCount = 0;
    let decayingCount = 0;
    let condemnedCount = 0;
    let lowFundsCount = 0;
    let totalBalance = 0;
    let totalHourlyBurn = 0;

    for (const s of projected) {
      usedLots += s.lotsUsed;
      totalBalance += s.maintenanceBalance;
      if (!s.packed) totalHourlyBurn += s.hourlyRate;
      if (s.status === 'packed') packedCount += 1;
      else if (s.status === 'condemned') condemnedCount += 1;
      else if (s.status === 'decaying') decayingCount += 1;
      else if (s.status === 'low_funds') lowFundsCount += 1;
      else activeCount += 1;
    }

    const remainingLots = Math.max(0, maxLots - usedLots);
    const lotUtilization = maxLots > 0 ? Math.min(1, usedLots / maxLots) : usedLots > 0 ? 1 : 0;

    return deepFreeze({
      nowMs: safeNow,
      maxLots,
      usedLots,
      remainingLots,
      lotUtilization,
      overLimit: usedLots > maxLots,
      structureCount: projected.length,
      activeCount,
      packedCount,
      decayingCount,
      condemnedCount,
      lowFundsCount,
      totalBalance,
      totalHourlyBurn,
      totalDailyBurn: totalHourlyBurn * 24,
      guildAbbrev: baseGuildAbbrev,
      guildAbbrevs: [...guildAbbrevs].sort(),
      schemaStatus: STRUCTURE_TAG_SCHEMA_STATUS,
      structures: projected,
      ledger: ledger.slice(),
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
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
    structures.clear();
    guildAbbrevs.clear();
    if (baseGuildAbbrev) guildAbbrevs.add(baseGuildAbbrev);
    ledger = [];
    maxLots = initialMaxLots;
    currentNowMs = initialNowMs;
    ledgerSeq = 0;
    notify();
    return getSnapshot();
  }

  if (Array.isArray(options.initialStructures)) {
    for (const s of options.initialStructures) {
      registerStructure(s);
    }
  }

  return Object.freeze({
    registerStructure,
    setLotLimit,
    depositMaintenance,
    setPermission,
    setItemCap,
    recordDecayTick,
    packStructure,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

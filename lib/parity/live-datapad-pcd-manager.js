// Live Datapad, Data Storage & PCD Manager runtime.
// Pure, zero-host-path ESM (no node:* imports, no Node globals, no DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/object-baselines.js (OBJECT_TAGS: TANO, CREO, WAYP, MSCO)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS for WAYP)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, parseParityObjectMessage)

import { PARITY_OBJECT_TAGS, parseParityObjectMessage } from './index.js';
import { OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const PCD_CATEGORIES = Object.freeze([
  'ship',
  'vehicle',
  'pet',
  'droid',
  'schematic',
  'waypoint',
  'token',
  'data',
]);

export const CALLABLE_PCD_CATEGORIES = Object.freeze([
  'ship',
  'vehicle',
  'pet',
  'droid',
]);

export const DATAPAD_CATEGORY_TABS = Object.freeze([
  Object.freeze({ id: 'all', label: 'All Data', categories: PCD_CATEGORIES }),
  Object.freeze({ id: 'vehicles-ships', label: 'Vehicles & Ships', categories: Object.freeze(['vehicle', 'ship']) }),
  Object.freeze({ id: 'pets-droids', label: 'Pets & Droids', categories: Object.freeze(['pet', 'droid']) }),
  Object.freeze({ id: 'schematics', label: 'Schematics', categories: Object.freeze(['schematic']) }),
]);

export const PCD_OBJECT_TAGS = Object.freeze({
  ship: OBJECT_TAGS.TANO,
  vehicle: OBJECT_TAGS.TANO,
  pet: OBJECT_TAGS.CREO,
  droid: OBJECT_TAGS.CREO,
  schematic: OBJECT_TAGS.MSCO,
  waypoint: OBJECT_TAGS.WAYP,
  token: OBJECT_TAGS.TANO,
  data: OBJECT_TAGS.TANO,
});

export const DATAPAD_WIRED_TAGS = Object.freeze({
  TANO: OBJECT_TAGS.TANO,
  CREO: OBJECT_TAGS.CREO,
  WAYP: OBJECT_TAGS.WAYP,
  MSCO: OBJECT_TAGS.MSCO,
  hasWaypointSchema: Object.hasOwn(EXT_OBJECT_SCHEMAS, OBJECT_TAGS.WAYP),
  hasIndexWaypointTag: PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.WAYP),
});

export const DATAPAD_LIMITS = Object.freeze({
  defaultCapacity: 100,
  minCapacity: 1,
  maxCapacity: 500,
  maxPcds: 500,
  defaultCooldownMs: 5000,
  minCooldownMs: 0,
  maxCooldownMs: 300000,
  maxSlotCost: 100,
  maxNameLength: 96,
  maxTemplateLength: 160,
  maxDescriptionLength: 256,
  maxPlanetLength: 48,
  maxSearchLength: 96,
  maxSubscribers: 64,
});

const CATEGORY_SET = new Set(PCD_CATEGORIES);
const CALLABLE_SET = new Set(CALLABLE_PCD_CATEGORIES);
const TAB_MAP = new Map(DATAPAD_CATEGORY_TABS.map((tab) => [tab.id, tab]));
const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function isSafeId(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  return wellFormed.replace(CONTROL_AND_BIDI_RE, '').trim().slice(0, maxLen);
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

function fail(code, error, extra = null) {
  const result = extra ? { ok: false, code, error, ...extra } : { ok: false, code, error };
  return deepFreeze(result);
}

function normalizeCategory(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (isForbiddenKey(trimmed) || !CATEGORY_SET.has(trimmed)) return null;
  return trimmed;
}

function normalizeCategoryFilter(raw) {
  if (raw === undefined || raw === null || raw === '') return 'all';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (isForbiddenKey(trimmed)) return null;
  if (trimmed === 'all' || TAB_MAP.has(trimmed) || CATEGORY_SET.has(trimmed)) {
    return trimmed;
  }
  return null;
}

function matchesCategoryFilter(category, filter) {
  if (filter === 'all') return true;
  const tab = TAB_MAP.get(filter);
  if (tab) return tab.categories.includes(category);
  return category === filter;
}

function matchesSearch(record, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    record.id.toLowerCase().includes(q)
    || record.name.toLowerCase().includes(q)
    || record.category.toLowerCase().includes(q)
    || record.template.toLowerCase().includes(q)
    || record.description.toLowerCase().includes(q)
    || record.planet.toLowerCase().includes(q)
  );
}

function normalizeLocation(raw) {
  if (raw === undefined || raw === null) return { ok: true, location: null };
  if (!isPlainObject(raw)) {
    return { ok: false, code: 'invalid-location', error: 'location must be an object with finite x, y, z' };
  }
  const { x, y, z } = raw;
  if (!isFiniteNum(x) || !isFiniteNum(y) || !isFiniteNum(z)) {
    return { ok: false, code: 'invalid-number', error: 'location coordinates must be finite numbers' };
  }
  return {
    ok: true,
    location: {
      x: x === 0 ? 0 : x,
      y: y === 0 ? 0 : y,
      z: z === 0 ? 0 : z,
    },
  };
}

function comparePcds(a, b) {
  if (a.category !== b.category) {
    return PCD_CATEGORIES.indexOf(a.category) - PCD_CATEGORIES.indexOf(b.category);
  }
  const nameCmp = a.name.localeCompare(b.name);
  if (nameCmp !== 0) return nameCmp;
  return a.id.localeCompare(b.id);
}

function projectRecord(rec, now) {
  const remainingCooldownMs = rec.cooldownUntilMs > now ? rec.cooldownUntilMs - now : 0;
  return {
    id: rec.id,
    name: rec.name,
    category: rec.category,
    objectTag: rec.objectTag,
    template: rec.template,
    description: rec.description,
    planet: rec.planet,
    location: rec.location ? { x: rec.location.x, y: rec.location.y, z: rec.location.z } : null,
    slotCost: rec.slotCost,
    condition: rec.condition,
    maxCondition: rec.maxCondition,
    level: rec.level,
    callable: rec.callable,
    active: rec.active,
    cooldownMs: rec.cooldownMs,
    cooldownUntilMs: rec.cooldownUntilMs,
    remainingCooldownMs,
    onCooldown: remainingCooldownMs > 0,
    lastCalledAtMs: rec.lastCalledAtMs,
    lastStoredAtMs: rec.lastStoredAtMs,
    updatedAtMs: rec.updatedAtMs,
  };
}

export function pcdFromObjectPacket(packet) {
  const decoded = parseParityObjectMessage(packet);
  if (!decoded || decoded.wireTag !== OBJECT_TAGS.WAYP) return null;
  if (!Object.hasOwn(EXT_OBJECT_SCHEMAS, decoded.wireTag)) return null;

  const fields = decoded.fields ?? {};
  const idRaw = String(decoded.target ?? '');
  const safeId = isSafeId(idRaw) ? `wp_${idRaw}` : null;
  if (!safeId || !isSafeId(safeId)) return null;

  const name = sanitizeText(
    typeof fields.regionName === 'string' && fields.regionName
      ? fields.regionName
      : (typeof fields.objectName === 'string' ? fields.objectName : safeId),
    DATAPAD_LIMITS.maxNameLength,
  );
  const planet = sanitizeText(
    typeof fields.planetName === 'string' ? fields.planetName : '',
    DATAPAD_LIMITS.maxPlanetLength,
  );
  const locCheck = normalizeLocation(fields.location);
  const location = locCheck.ok ? locCheck.location : null;

  return deepFreeze({
    id: safeId,
    name: name || safeId,
    category: 'waypoint',
    objectTag: OBJECT_TAGS.WAYP,
    template: 'object/waypoint/waypoint.iff',
    description: planet ? `Waypoint on ${planet}` : 'Waypoint',
    planet,
    location,
    slotCost: 1,
    active: false,
  });
}

export function createDatapadPcdManagerRuntime(opts = {}) {
  if (opts !== undefined && opts !== null && !isPlainObject(opts)) {
    throw new TypeError('opts must be a plain object');
  }
  const options = opts ?? {};
  const clockFn = typeof options.nowMs === 'function'
    ? options.nowMs
    : (typeof options.now === 'function' ? options.now : null);

  const initialNowMs = isFiniteNum(options.initialNowMs) && options.initialNowMs >= 0
    ? options.initialNowMs
    : 0;

  const initialCapacity = isFiniteNum(options.capacity)
    ? Math.max(DATAPAD_LIMITS.minCapacity, Math.min(DATAPAD_LIMITS.maxCapacity, Math.floor(options.capacity)))
    : DATAPAD_LIMITS.defaultCapacity;

  const defaultCooldownMs = isFiniteNum(options.cooldownMs)
    ? Math.max(DATAPAD_LIMITS.minCooldownMs, Math.min(DATAPAD_LIMITS.maxCooldownMs, Math.floor(options.cooldownMs)))
    : DATAPAD_LIMITS.defaultCooldownMs;

  const maxPcds = isFiniteNum(options.maxPcds)
    ? Math.max(1, Math.min(DATAPAD_LIMITS.maxPcds, Math.floor(options.maxPcds)))
    : DATAPAD_LIMITS.maxPcds;

  const strictMutualExclusion = Boolean(options.strictMutualExclusion);

  let capacity = initialCapacity;
  let lastNowMs = initialNowMs;
  if (clockFn) {
    const sample = clockFn();
    if (isFiniteNum(sample) && sample >= 0) {
      lastNowMs = sample;
    }
  }
  let categoryFilter = 'all';
  let searchQuery = '';
  let lastError = null;
  let version = 0;

  const pcds = new Map();
  const subscribers = new Set();

  function resolveNow(overrideNowMs) {
    if (overrideNowMs !== undefined) {
      if (!isFiniteNum(overrideNowMs) || overrideNowMs < 0) {
        return { ok: false, nowMs: lastNowMs };
      }
      return { ok: true, nowMs: Math.max(lastNowMs, overrideNowMs) };
    }
    if (clockFn) {
      const sample = clockFn();
      if (isFiniteNum(sample) && sample >= 0) {
        if (sample > lastNowMs) lastNowMs = sample;
      }
    }
    return { ok: true, nowMs: lastNowMs };
  }

  function computeUsedSlots() {
    let total = 0;
    for (const rec of pcds.values()) {
      total += rec.slotCost;
    }
    return total;
  }

  function recordError(code, error) {
    lastError = { code, error };
  }

  function buildSnapshot(nowOverride) {
    const nowRes = resolveNow(nowOverride);
    const now = nowRes.ok ? nowRes.nowMs : lastNowMs;
    const allRecords = [...pcds.values()].sort(comparePcds);

    const countsByCategory = {};
    for (let i = 0; i < PCD_CATEGORIES.length; i += 1) {
      countsByCategory[PCD_CATEGORIES[i]] = 0;
    }

    const activeByCategory = {};
    for (let i = 0; i < CALLABLE_PCD_CATEGORIES.length; i += 1) {
      activeByCategory[CALLABLE_PCD_CATEGORIES[i]] = null;
    }

    const allItems = [];
    const items = [];
    const cooldowns = [];
    let usedSlots = 0;

    for (let i = 0; i < allRecords.length; i += 1) {
      const rec = allRecords[i];
      usedSlots += rec.slotCost;
      countsByCategory[rec.category] += 1;
      if (rec.active && CALLABLE_SET.has(rec.category)) {
        activeByCategory[rec.category] = rec.id;
      }
      const projected = projectRecord(rec, now);
      allItems.push(projected);
      if (projected.remainingCooldownMs > 0) {
        cooldowns.push({
          id: projected.id,
          category: projected.category,
          remainingMs: projected.remainingCooldownMs,
          cooldownUntilMs: projected.cooldownUntilMs,
        });
      }
      if (matchesCategoryFilter(rec.category, categoryFilter) && matchesSearch(rec, searchQuery)) {
        items.push(projected);
      }
    }

    return deepFreeze({
      nowMs: now,
      capacity,
      usedSlots,
      availableSlots: Math.max(0, capacity - usedSlots),
      utilization: capacity > 0 ? Math.min(1, usedSlots / capacity) : 0,
      totalCount: pcds.size,
      categoryFilter,
      search: searchQuery,
      categories: [...PCD_CATEGORIES],
      tabs: DATAPAD_CATEGORY_TABS.map((t) => ({
        id: t.id,
        label: t.label,
        categories: [...t.categories],
      })),
      wiredTags: { ...DATAPAD_WIRED_TAGS },
      countsByCategory,
      activeByCategory,
      items,
      allItems,
      cooldowns,
      lastError: lastError ? { code: lastError.code, error: lastError.error } : null,
      version,
    });
  }

  function notify() {
    version += 1;
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not corrupt runtime state.
      }
    }
  }

  function upsertPcd(raw) {
    if (!isPlainObject(raw)) {
      const err = fail('invalid-pcd', 'pcd must be a plain object');
      recordError(err.code, err.error);
      return err;
    }

    if (isForbiddenKey(raw.id) || !isSafeId(raw.id)) {
      const err = fail('invalid-id', 'pcd.id must match SAFE_KEY_RE and not be a forbidden key');
      recordError(err.code, err.error);
      return err;
    }

    const category = normalizeCategory(raw.category);
    if (!category) {
      const err = fail('invalid-category', 'pcd.category must be a supported datapad category');
      recordError(err.code, err.error);
      return err;
    }

    let slotCost = 1;
    if (raw.slotCost !== undefined) {
      if (!isFiniteNum(raw.slotCost) || !Number.isInteger(raw.slotCost) || raw.slotCost < 1 || raw.slotCost > DATAPAD_LIMITS.maxSlotCost) {
        const err = fail('invalid-number', `pcd.slotCost must be a finite integer between 1 and ${DATAPAD_LIMITS.maxSlotCost}`);
        recordError(err.code, err.error);
        return err;
      }
      slotCost = raw.slotCost;
    }

    let cooldownMs = defaultCooldownMs;
    if (raw.cooldownMs !== undefined) {
      if (!isFiniteNum(raw.cooldownMs) || raw.cooldownMs < DATAPAD_LIMITS.minCooldownMs || raw.cooldownMs > DATAPAD_LIMITS.maxCooldownMs) {
        const err = fail('invalid-number', `pcd.cooldownMs must be a finite number between ${DATAPAD_LIMITS.minCooldownMs} and ${DATAPAD_LIMITS.maxCooldownMs}`);
        recordError(err.code, err.error);
        return err;
      }
      cooldownMs = Math.floor(raw.cooldownMs);
    }

    let condition = null;
    if (raw.condition !== undefined && raw.condition !== null) {
      if (!isFiniteNum(raw.condition) || raw.condition < 0) {
        const err = fail('invalid-number', 'pcd.condition must be a finite non-negative number');
        recordError(err.code, err.error);
        return err;
      }
      condition = raw.condition === 0 ? 0 : raw.condition;
    }

    let maxCondition = null;
    if (raw.maxCondition !== undefined && raw.maxCondition !== null) {
      if (!isFiniteNum(raw.maxCondition) || raw.maxCondition < 0) {
        const err = fail('invalid-number', 'pcd.maxCondition must be a finite non-negative number');
        recordError(err.code, err.error);
        return err;
      }
      maxCondition = raw.maxCondition === 0 ? 0 : raw.maxCondition;
    }

    let level = 0;
    if (raw.level !== undefined && raw.level !== null) {
      if (!isFiniteNum(raw.level) || raw.level < 0) {
        const err = fail('invalid-number', 'pcd.level must be a finite non-negative number');
        recordError(err.code, err.error);
        return err;
      }
      level = Math.floor(raw.level);
    }

    const locCheck = normalizeLocation(raw.location);
    if (!locCheck.ok) {
      const err = fail(locCheck.code, locCheck.error);
      recordError(err.code, err.error);
      return err;
    }

    const existing = pcds.get(raw.id) ?? null;
    if (!existing && pcds.size >= maxPcds) {
      const err = fail('max-pcds-reached', `Datapad cannot hold more than ${maxPcds} PCD records`);
      recordError(err.code, err.error);
      return err;
    }

    const currentUsed = computeUsedSlots();
    const nextUsed = currentUsed - (existing ? existing.slotCost : 0) + slotCost;
    if (nextUsed > capacity) {
      const err = fail('capacity-exceeded', `Insufficient datapad capacity (${nextUsed}/${capacity})`, {
        usedSlots: currentUsed,
        capacity,
        slotCost,
      });
      recordError(err.code, err.error);
      return err;
    }

    const now = resolveNow().nowMs;
    const callable = CALLABLE_SET.has(category);
    const preserveActive = Boolean(existing && existing.active && existing.category === category && callable);
    const preserveCooldown = Boolean(existing && (existing.callable || existing.cooldownUntilMs > now));

    const record = {
      id: raw.id,
      name: sanitizeText(raw.name, DATAPAD_LIMITS.maxNameLength) || raw.id,
      category,
      objectTag: PCD_OBJECT_TAGS[category],
      template: sanitizeText(raw.template, DATAPAD_LIMITS.maxTemplateLength),
      description: sanitizeText(raw.description, DATAPAD_LIMITS.maxDescriptionLength),
      planet: sanitizeText(raw.planet, DATAPAD_LIMITS.maxPlanetLength),
      location: locCheck.location,
      slotCost,
      condition,
      maxCondition,
      level,
      callable,
      active: preserveActive,
      cooldownMs,
      cooldownUntilMs: preserveCooldown ? existing.cooldownUntilMs : 0,
      lastCalledAtMs: existing ? existing.lastCalledAtMs : null,
      lastStoredAtMs: existing ? existing.lastStoredAtMs : null,
      updatedAtMs: now,
    };

    pcds.set(raw.id, record);
    lastError = null;
    notify();

    return deepFreeze({
      ok: true,
      id: record.id,
      replaced: existing !== null,
      pcd: projectRecord(record, now),
    });
  }

  function removePcd(id) {
    if (isForbiddenKey(id) || !isSafeId(id)) {
      const err = fail('invalid-id', 'id must match SAFE_KEY_RE and not be a forbidden key');
      recordError(err.code, err.error);
      return err;
    }
    const existing = pcds.get(id);
    if (!existing) {
      const err = fail('not-found', `PCD "${id}" not found`);
      recordError(err.code, err.error);
      return err;
    }
    pcds.delete(id);
    lastError = null;
    notify();
    return deepFreeze({ ok: true, id, category: existing.category });
  }

  function callPcd(id, nowMsOverride) {
    if (isForbiddenKey(id) || !isSafeId(id)) {
      const err = fail('invalid-id', 'id must match SAFE_KEY_RE and not be a forbidden key');
      recordError(err.code, err.error);
      return err;
    }
    const nowRes = resolveNow(nowMsOverride);
    if (!nowRes.ok) {
      const err = fail('invalid-time', 'nowMs must be a finite non-negative number');
      recordError(err.code, err.error);
      return err;
    }
    const now = nowRes.nowMs;

    const rec = pcds.get(id);
    if (!rec) {
      const err = fail('not-found', `PCD "${id}" not found`);
      recordError(err.code, err.error);
      return err;
    }
    if (!rec.callable) {
      const err = fail('not-callable', `Category "${rec.category}" cannot be called into the world`);
      recordError(err.code, err.error);
      return err;
    }
    if (rec.active) {
      const err = fail('already-active', `PCD "${id}" is already active`);
      recordError(err.code, err.error);
      return err;
    }
    if (rec.cooldownUntilMs > now) {
      const remainingMs = rec.cooldownUntilMs - now;
      const err = fail('on-cooldown', `PCD "${id}" is on cooldown for ${remainingMs}ms`, {
        remainingMs,
        cooldownUntilMs: rec.cooldownUntilMs,
      });
      recordError(err.code, err.error);
      return err;
    }

    let storedPreviousId = null;
    for (const other of pcds.values()) {
      if (other.id !== rec.id && other.category === rec.category && other.active) {
        if (strictMutualExclusion) {
          const err = fail('category-busy', `Another ${rec.category} ("${other.id}") is already active`, {
            activeId: other.id,
          });
          recordError(err.code, err.error);
          return err;
        }
        other.active = false;
        other.lastStoredAtMs = now;
        other.cooldownUntilMs = other.cooldownMs > 0 ? now + other.cooldownMs : 0;
        other.updatedAtMs = now;
        storedPreviousId = other.id;
        break;
      }
    }

    rec.active = true;
    rec.lastCalledAtMs = now;
    rec.cooldownUntilMs = 0;
    rec.updatedAtMs = now;
    if (now > lastNowMs) lastNowMs = now;
    lastError = null;
    notify();

    return deepFreeze({
      ok: true,
      id: rec.id,
      category: rec.category,
      storedPreviousId,
      calledAtMs: now,
    });
  }

  function storePcd(id, nowMsOverride) {
    if (isForbiddenKey(id) || !isSafeId(id)) {
      const err = fail('invalid-id', 'id must match SAFE_KEY_RE and not be a forbidden key');
      recordError(err.code, err.error);
      return err;
    }
    const nowRes = resolveNow(nowMsOverride);
    if (!nowRes.ok) {
      const err = fail('invalid-time', 'nowMs must be a finite non-negative number');
      recordError(err.code, err.error);
      return err;
    }
    const now = nowRes.nowMs;

    const rec = pcds.get(id);
    if (!rec) {
      const err = fail('not-found', `PCD "${id}" not found`);
      recordError(err.code, err.error);
      return err;
    }
    if (!rec.callable) {
      const err = fail('not-callable', `Category "${rec.category}" cannot be stored`);
      recordError(err.code, err.error);
      return err;
    }
    if (!rec.active) {
      const err = fail('not-active', `PCD "${id}" is not currently active`);
      recordError(err.code, err.error);
      return err;
    }

    rec.active = false;
    rec.lastStoredAtMs = now;
    const nextCooldownUntilMs = rec.cooldownMs > 0 ? now + rec.cooldownMs : 0;
    rec.cooldownUntilMs = Math.max(rec.cooldownUntilMs, nextCooldownUntilMs);
    rec.updatedAtMs = now;
    if (now > lastNowMs) lastNowMs = now;
    lastError = null;
    notify();

    return deepFreeze({
      ok: true,
      id: rec.id,
      category: rec.category,
      storedAtMs: now,
      cooldownMs: rec.cooldownMs,
      cooldownUntilMs: rec.cooldownUntilMs,
    });
  }

  function setCategoryFilter(cat) {
    const normalized = normalizeCategoryFilter(cat);
    if (!normalized) {
      const err = fail('invalid-category', 'Unknown category filter');
      recordError(err.code, err.error);
      return err;
    }
    categoryFilter = normalized;
    lastError = null;
    notify();
    return deepFreeze({ ok: true, categoryFilter });
  }

  function setSearch(query) {
    if (query === undefined || query === null) {
      searchQuery = '';
      lastError = null;
      notify();
      return deepFreeze({ ok: true, search: searchQuery });
    }
    if (typeof query !== 'string') {
      const err = fail('invalid-search', 'search query must be a string');
      recordError(err.code, err.error);
      return err;
    }
    searchQuery = sanitizeText(query, DATAPAD_LIMITS.maxSearchLength);
    lastError = null;
    notify();
    return deepFreeze({ ok: true, search: searchQuery });
  }

  function setCapacity(slots) {
    if (!isFiniteNum(slots) || !Number.isInteger(slots)) {
      const err = fail('invalid-capacity', 'capacity must be a finite integer');
      recordError(err.code, err.error);
      return err;
    }
    if (slots < DATAPAD_LIMITS.minCapacity || slots > DATAPAD_LIMITS.maxCapacity) {
      const err = fail(
        'invalid-capacity',
        `capacity must be between ${DATAPAD_LIMITS.minCapacity} and ${DATAPAD_LIMITS.maxCapacity}`,
      );
      recordError(err.code, err.error);
      return err;
    }
    const usedSlots = computeUsedSlots();
    if (slots < usedSlots) {
      const err = fail('capacity-below-used', `capacity (${slots}) cannot be below used slots (${usedSlots})`, {
        usedSlots,
        requestedSlots: slots,
      });
      recordError(err.code, err.error);
      return err;
    }
    capacity = slots;
    lastError = null;
    notify();
    return deepFreeze({ ok: true, capacity });
  }

  function tick(nowMs) {
    if (!isFiniteNum(nowMs) || nowMs < 0) {
      const err = fail('invalid-time', 'nowMs must be a finite non-negative number');
      recordError(err.code, err.error);
      return err;
    }
    if (nowMs > lastNowMs) {
      lastNowMs = nowMs;
    }
    const expiredIds = [];
    for (const rec of pcds.values()) {
      if (rec.cooldownUntilMs > 0 && lastNowMs >= rec.cooldownUntilMs) {
        rec.cooldownUntilMs = 0;
        expiredIds.push(rec.id);
      }
    }
    if (expiredIds.length > 0) {
      lastError = null;
      notify();
    }
    return deepFreeze({
      ok: true,
      nowMs: lastNowMs,
      expiredIds,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (subscribers.size >= DATAPAD_LIMITS.maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError(`Cannot exceed ${DATAPAD_LIMITS.maxSubscribers} subscribers`);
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
    pcds.clear();
    capacity = initialCapacity;
    lastNowMs = initialNowMs;
    categoryFilter = 'all';
    searchQuery = '';
    lastError = null;
    notify();
    return deepFreeze({ ok: true });
  }

  return Object.freeze({
    upsertPcd,
    removePcd,
    callPcd,
    storePcd,
    setCategoryFilter,
    setSearch,
    setCapacity,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

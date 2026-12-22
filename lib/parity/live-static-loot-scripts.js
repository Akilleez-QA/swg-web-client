// Live Static Loot Item Data & Object Script Attachment runtime.
// Wires all 3 final ObjControllerMessage CM_* codecs end-to-end:
//   - CM_attachScript (313)       [lib/parity/controller-wave6.js]
//   - CM_detachScript (314)       [lib/parity/controller-wave6.js]
//   - CM_staticLootItemData (1211) [lib/parity/controller-wave4.js]
// Reuses:
//   - lib/parity/index.js (parseParityControllerPayload, getParityControllerOwner)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/login.js (opcode, LoginError)
//
// Pure, zero-host-path ESM (browser/Node-safe: zero node:* imports, zero Buffer, zero DOM globals).

import { opcode, LoginError } from '../login.js';
import {
  parseParityControllerPayload,
  getParityControllerOwner,
} from './index.js';
import {
  CONTROLLER_WAVE6_CODES,
  CONTROLLER_WAVE6_NAMES_BY_CODE,
  parseControllerWave6Payload,
} from './controller-wave6.js';
import {
  CONTROLLER_WAVE4_CODES,
  CONTROLLER_WAVE4_NAMES_BY_CODE,
  parseControllerWave4Payload,
} from './controller-wave4.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export const STATIC_LOOT_SCRIPTS_CODES = Object.freeze({
  CM_attachScript: CONTROLLER_WAVE6_CODES.CM_attachScript,
  CM_detachScript: CONTROLLER_WAVE6_CODES.CM_detachScript,
  CM_staticLootItemData: CONTROLLER_WAVE4_CODES.CM_staticLootItemData,
});

export const STATIC_LOOT_SCRIPTS_CODE_LIST = Object.freeze([
  STATIC_LOOT_SCRIPTS_CODES.CM_attachScript,
  STATIC_LOOT_SCRIPTS_CODES.CM_detachScript,
  STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData,
]);

export const STATIC_LOOT_SCRIPTS_TABS = Object.freeze([
  'catalog',
  'scripts',
  'log',
]);

export const STATIC_LOOT_SCRIPTS_LIMITS = Object.freeze({
  defaultMaxObjects: 256,
  maxObjectsCap: 2048,
  defaultMaxScriptsPerObject: 64,
  maxScriptsPerObjectCap: 256,
  defaultMaxLootItems: 256,
  maxLootItemsCap: 2048,
  defaultMaxHistory: 200,
  maxHistoryCap: 1024,
  defaultMaxStatsPerItem: 32,
  maxStatsPerItemCap: 64,
  defaultMaxAttributesPerItem: 32,
  maxAttributesPerItemCap: 64,
  defaultMaxSubscribers: 64,
  maxSubscribersCap: 256,
  maxTextLength: 256,
  maxRawStringLength: 2048,
  maxFilterLength: 128,
  maxPacketBytes: 1024 * 1024,
  maxItemsPerMessage: 256,
});

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;
const SUPPORTED_CODE_SET = new Set(STATIC_LOOT_SCRIPTS_CODE_LIST);
const TAB_SET = new Set(STATIC_LOOT_SCRIPTS_TABS);

const CODE_NAMES = Object.freeze({
  [STATIC_LOOT_SCRIPTS_CODES.CM_attachScript]:
    CONTROLLER_WAVE6_NAMES_BY_CODE[STATIC_LOOT_SCRIPTS_CODES.CM_attachScript],
  [STATIC_LOOT_SCRIPTS_CODES.CM_detachScript]:
    CONTROLLER_WAVE6_NAMES_BY_CODE[STATIC_LOOT_SCRIPTS_CODES.CM_detachScript],
  [STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData]:
    CONTROLLER_WAVE4_NAMES_BY_CODE[STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData],
});

const CODE_BY_NAME = Object.freeze({
  CM_attachScript: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript,
  CM_detachScript: STATIC_LOOT_SCRIPTS_CODES.CM_detachScript,
  CM_staticLootItemData: STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const NETWORK_ID_RE = /^(?:0|-?[1-9]\d{0,18})$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const KNOWN_META_FIELDS = new Set([
  'id',
  'itemId',
  'name',
  'template',
  'tier',
  'rarity',
  'quality',
  'description',
  'stackSize',
  'minLevel',
  'level',
  'weight',
  'value',
  'stats',
  'attributes',
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(key) {
  if (typeof key !== 'string') return true;
  if (FORBIDDEN_KEYS.has(key)) return true;
  const lowered = key.trim().toLowerCase();
  return FORBIDDEN_KEYS.has(lowered);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const names = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < names.length; i += 1) {
    if (isForbiddenKey(names[i])) return true;
  }
  return false;
}

function isSafeStatKey(key) {
  return typeof key === 'string' && !isForbiddenKey(key) && SAFE_KEY_RE.test(key);
}

function clampCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function sanitizeText(input, maxLength = STATIC_LOOT_SCRIPTS_LIMITS.maxTextLength) {
  if (typeof input === 'string') {
    const wellFormed = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
    const cleaned = wellFormed
      .replace(/[\t\r\n]+/g, ' ')
      .replace(CONTROL_AND_BIDI_RE, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
  }
  if (typeof input === 'number') {
    return Number.isFinite(input) ? String(input) : '';
  }
  if (typeof input === 'bigint' || typeof input === 'boolean') {
    return String(input);
  }
  return '';
}

function normalizeNetworkId(value) {
  if (typeof value === 'bigint') {
    return value >= INT64_MIN && value <= INT64_MAX ? value.toString() : null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return BigInt(value).toString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!NETWORK_ID_RE.test(trimmed)) return null;
    const parsed = BigInt(trimmed);
    return parsed >= INT64_MIN && parsed <= INT64_MAX ? parsed.toString() : null;
  }
  return null;
}

function isValidByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    if (bytes.buffer?.detached) return false;
    return bytes.byteLength <= STATIC_LOOT_SCRIPTS_LIMITS.maxPacketBytes;
  } catch {
    return false;
  }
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

function cloneFrozenDict(source) {
  const out = Object.create(null);
  const keys = Object.keys(source).sort();
  for (let i = 0; i < keys.length; i += 1) {
    out[keys[i]] = source[keys[i]];
  }
  return Object.freeze(out);
}

function deriveItemId(raw, template, name) {
  const seed = template || name || raw || 'loot_item';
  const slug = seed
    .toLowerCase()
    .replace(/[^a-z0-9_.:/-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (slug && !isForbiddenKey(slug)) return slug;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `loot_${hash.toString(16).padStart(8, '0')}`;
}

function normalizeStatsMap(rawStats, maxCount, { allowStringValues = false } = {}) {
  const out = Object.create(null);
  if (rawStats === undefined || rawStats === null) {
    return { ok: true, map: out };
  }
  if (!isPlainObject(rawStats) || hasForbiddenOwnKey(rawStats)) {
    return { ok: false, reason: 'invalid_stats_map' };
  }
  const keys = Object.keys(rawStats);
  let count = 0;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!isSafeStatKey(key)) {
      return { ok: false, reason: 'invalid_stat_key' };
    }
    const rawVal = rawStats[key];
    if (typeof rawVal === 'number') {
      if (!Number.isFinite(rawVal)) {
        return { ok: false, reason: 'non_finite_stat_value' };
      }
      if (count < maxCount) {
        out[key] = rawVal;
        count += 1;
      }
    } else if (allowStringValues && (typeof rawVal === 'string' || typeof rawVal === 'boolean')) {
      const cleaned = sanitizeText(rawVal, 96);
      if (count < maxCount) {
        out[key] = cleaned;
        count += 1;
      }
    } else {
      return { ok: false, reason: 'invalid_stat_value' };
    }
  }
  return { ok: true, map: out };
}

function normalizeOptionalFiniteNumber(value, { allowUndefined = true, nonNegative = false } = {}) {
  if (value === undefined || value === null) {
    return allowUndefined ? { ok: true, value: null } : { ok: false, reason: 'missing_number' };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, reason: 'non_finite_number' };
  }
  if (nonNegative && value < 0) {
    return { ok: false, reason: 'negative_number' };
  }
  return { ok: true, value };
}

function parseRawLootItemString(rawInput) {
  const cleaned = sanitizeText(rawInput, STATIC_LOOT_SCRIPTS_LIMITS.maxRawStringLength);
  if (!cleaned) return { ok: false, reason: 'empty_loot_item' };

  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return { ok: false, reason: 'invalid_loot_json' };
    }
    if (!isPlainObject(parsed) || hasForbiddenOwnKey(parsed)) {
      return { ok: false, reason: 'invalid_loot_json_object' };
    }
    return { ok: true, spec: parsed, raw: cleaned };
  }

  if (cleaned.includes('=') && (cleaned.includes('|') || cleaned.includes(';'))) {
    const sep = cleaned.includes('|') ? '|' : ';';
    const segments = cleaned.split(sep);
    const spec = Object.create(null);
    const stats = Object.create(null);
    const attributes = Object.create(null);
    let hasStat = false;
    let hasAttr = false;

    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i].trim();
      if (!seg) continue;
      const eq = seg.indexOf('=');
      if (eq <= 0) continue;
      const rawKey = seg.slice(0, eq).trim();
      const rawVal = seg.slice(eq + 1).trim();
      if (isForbiddenKey(rawKey)) {
        return { ok: false, reason: 'forbidden_key' };
      }
      if (rawKey.startsWith('stat.') || rawKey.startsWith('stat_')) {
        const statKey = rawKey.slice(5);
        if (!isSafeStatKey(statKey)) return { ok: false, reason: 'invalid_stat_key' };
        const n = Number(rawVal);
        if (!Number.isFinite(n)) return { ok: false, reason: 'non_finite_stat_value' };
        stats[statKey] = n;
        hasStat = true;
        continue;
      }
      if (rawKey.startsWith('attr.') || rawKey.startsWith('attr_')) {
        const attrKey = rawKey.slice(5);
        if (!isSafeStatKey(attrKey)) return { ok: false, reason: 'invalid_attribute_key' };
        const n = Number(rawVal);
        attributes[attrKey] = rawVal !== '' && Number.isFinite(n) && /^-?\d+(?:\.\d+)?$/.test(rawVal)
          ? n
          : sanitizeText(rawVal, 96);
        hasAttr = true;
        continue;
      }
      if (KNOWN_META_FIELDS.has(rawKey)) {
        if (rawKey === 'stackSize' || rawKey === 'minLevel' || rawKey === 'level' || rawKey === 'weight' || rawKey === 'value' || rawKey === 'quality') {
          const n = Number(rawVal);
          if (!Number.isFinite(n)) return { ok: false, reason: 'non_finite_number' };
          spec[rawKey] = n;
        } else {
          spec[rawKey] = sanitizeText(rawVal, STATIC_LOOT_SCRIPTS_LIMITS.maxTextLength);
        }
      } else if (isSafeStatKey(rawKey)) {
        if (rawVal !== '' && /^-?\d+(?:\.\d+)?$/.test(rawVal)) {
          const n = Number(rawVal);
          if (!Number.isFinite(n)) return { ok: false, reason: 'non_finite_stat_value' };
          stats[rawKey] = n;
          hasStat = true;
        } else {
          attributes[rawKey] = sanitizeText(rawVal, 96);
          hasAttr = true;
        }
      }
    }

    if (hasStat) spec.stats = stats;
    if (hasAttr) spec.attributes = attributes;
    return { ok: true, spec, raw: cleaned };
  }

  if (cleaned.includes('.iff') || cleaned.startsWith('object/')) {
    const base = cleaned.split('/').pop() ?? cleaned;
    const derivedName = base.replace(/\.iff$/i, '').replace(/^shared_/, '').replace(/_/g, ' ').trim();
    return {
      ok: true,
      spec: {
        name: derivedName || cleaned,
        template: cleaned,
        tier: 'standard',
      },
      raw: cleaned,
    };
  }

  return {
    ok: true,
    spec: {
      name: cleaned,
      template: '',
      tier: 'standard',
    },
    raw: cleaned,
  };
}

function normalizeLootItem(entry, maxStats, maxAttributes, sourceObjectId, seq, timestampMs) {
  let spec;
  let raw = '';

  if (typeof entry === 'string') {
    const parsed = parseRawLootItemString(entry);
    if (!parsed.ok) return parsed;
    spec = parsed.spec;
    raw = parsed.raw;
  } else if (isPlainObject(entry)) {
    if (hasForbiddenOwnKey(entry)) {
      return { ok: false, reason: 'forbidden_key' };
    }
    spec = entry;
    raw = typeof entry.raw === 'string'
      ? sanitizeText(entry.raw, STATIC_LOOT_SCRIPTS_LIMITS.maxRawStringLength)
      : '';
  } else {
    return { ok: false, reason: 'invalid_loot_item' };
  }

  const rawId = spec.id ?? spec.itemId;
  let id = '';
  if (rawId !== undefined && rawId !== null && rawId !== '') {
    const sanitizedId = sanitizeText(rawId, 96);
    if (!sanitizedId || isForbiddenKey(sanitizedId)) {
      return { ok: false, reason: 'invalid_item_id' };
    }
    id = sanitizedId;
  }

  const template = sanitizeText(spec.template ?? '', STATIC_LOOT_SCRIPTS_LIMITS.maxTextLength);
  const name = sanitizeText(spec.name ?? template ?? id, STATIC_LOOT_SCRIPTS_LIMITS.maxTextLength);
  if (!name && !template && !id) {
    return { ok: false, reason: 'empty_loot_item' };
  }

  if (!id) {
    id = deriveItemId(raw, template, name);
  }

  const tier = sanitizeText(spec.tier ?? spec.rarity ?? 'standard', 48) || 'standard';
  const description = sanitizeText(spec.description ?? '', STATIC_LOOT_SCRIPTS_LIMITS.maxTextLength);

  const stackCheck = normalizeOptionalFiniteNumber(spec.stackSize, { nonNegative: true });
  if (!stackCheck.ok) return stackCheck;
  const levelCheck = normalizeOptionalFiniteNumber(spec.minLevel ?? spec.level, { nonNegative: true });
  if (!levelCheck.ok) return levelCheck;
  const qualityCheck = normalizeOptionalFiniteNumber(spec.quality, { nonNegative: true });
  if (!qualityCheck.ok) return qualityCheck;
  const weightCheck = normalizeOptionalFiniteNumber(spec.weight, { nonNegative: true });
  if (!weightCheck.ok) return weightCheck;
  const valueCheck = normalizeOptionalFiniteNumber(spec.value, { nonNegative: true });
  if (!valueCheck.ok) return valueCheck;

  const statsRes = normalizeStatsMap(spec.stats, maxStats, { allowStringValues: false });
  if (!statsRes.ok) return statsRes;
  const attrsRes = normalizeStatsMap(spec.attributes, maxAttributes, { allowStringValues: true });
  if (!attrsRes.ok) return attrsRes;

  return {
    ok: true,
    item: {
      id,
      name: name || id,
      template,
      tier,
      description,
      stackSize: stackCheck.value,
      minLevel: levelCheck.value,
      quality: qualityCheck.value,
      weight: weightCheck.value,
      value: valueCheck.value,
      stats: cloneFrozenDict(statsRes.map),
      attributes: cloneFrozenDict(attrsRes.map),
      sourceObjectId: sourceObjectId ?? '0',
      raw,
      updatedSeq: seq,
      updatedAtMs: timestampMs,
    },
  };
}

function decodeStaticLootScriptsPayload(code, payload) {
  const viaIndex = parseParityControllerPayload(code, payload);
  if (viaIndex) return viaIndex;
  if (code === STATIC_LOOT_SCRIPTS_CODES.CM_attachScript || code === STATIC_LOOT_SCRIPTS_CODES.CM_detachScript) {
    return parseControllerWave6Payload(code, payload);
  }
  if (code === STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData) {
    return parseControllerWave4Payload(code, payload);
  }
  return null;
}

function checkDenseArray(value, maxLen) {
  if (!Array.isArray(value) || value.length > maxLen) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!Object.hasOwn(value, i)) return false;
  }
  return true;
}

function formatItemSearchText(item) {
  const parts = [item.id, item.name, item.template, item.tier, item.description];
  const statKeys = Object.keys(item.stats);
  for (let i = 0; i < statKeys.length; i += 1) {
    parts.push(statKeys[i], String(item.stats[statKeys[i]]));
  }
  const attrKeys = Object.keys(item.attributes);
  for (let i = 0; i < attrKeys.length; i += 1) {
    parts.push(attrKeys[i], String(item.attributes[attrKeys[i]]));
  }
  return parts.join(' ').toLowerCase();
}

export function createStaticLootScriptsRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};

  const maxObjects = clampCap(
    options.maxObjects,
    STATIC_LOOT_SCRIPTS_LIMITS.defaultMaxObjects,
    1,
    STATIC_LOOT_SCRIPTS_LIMITS.maxObjectsCap,
  );
  const maxScriptsPerObject = clampCap(
    options.maxScriptsPerObject,
    STATIC_LOOT_SCRIPTS_LIMITS.defaultMaxScriptsPerObject,
    1,
    STATIC_LOOT_SCRIPTS_LIMITS.maxScriptsPerObjectCap,
  );
  const maxLootItems = clampCap(
    options.maxLootItems,
    STATIC_LOOT_SCRIPTS_LIMITS.defaultMaxLootItems,
    1,
    STATIC_LOOT_SCRIPTS_LIMITS.maxLootItemsCap,
  );
  const maxHistory = clampCap(
    options.maxHistory,
    STATIC_LOOT_SCRIPTS_LIMITS.defaultMaxHistory,
    1,
    STATIC_LOOT_SCRIPTS_LIMITS.maxHistoryCap,
  );
  const maxStatsPerItem = clampCap(
    options.maxStatsPerItem,
    STATIC_LOOT_SCRIPTS_LIMITS.defaultMaxStatsPerItem,
    1,
    STATIC_LOOT_SCRIPTS_LIMITS.maxStatsPerItemCap,
  );
  const maxAttributesPerItem = clampCap(
    options.maxAttributesPerItem,
    STATIC_LOOT_SCRIPTS_LIMITS.defaultMaxAttributesPerItem,
    1,
    STATIC_LOOT_SCRIPTS_LIMITS.maxAttributesPerItemCap,
  );
  const maxSubscribers = clampCap(
    options.maxSubscribers,
    STATIC_LOOT_SCRIPTS_LIMITS.defaultMaxSubscribers,
    1,
    STATIC_LOOT_SCRIPTS_LIMITS.maxSubscribersCap,
  );

  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  let lastTimestampMs = 0;

  const codeOwners = Object.freeze({
    [STATIC_LOOT_SCRIPTS_CODES.CM_attachScript]:
      getParityControllerOwner(STATIC_LOOT_SCRIPTS_CODES.CM_attachScript) ?? 'controller-wave6',
    [STATIC_LOOT_SCRIPTS_CODES.CM_detachScript]:
      getParityControllerOwner(STATIC_LOOT_SCRIPTS_CODES.CM_detachScript) ?? 'controller-wave6',
    [STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData]:
      getParityControllerOwner(STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData) ?? 'controller-wave4',
  });

  const effectiveLimits = Object.freeze({
    maxObjects,
    maxScriptsPerObject,
    maxLootItems,
    maxHistory,
    maxStatsPerItem,
    maxAttributesPerItem,
    maxSubscribers,
  });

  const attachedByObject = new Map();
  const lootCatalog = new Map();
  const subscribers = new Set();

  let history = [];
  let selectedObjectId = options.defaultObjectId !== undefined
    ? normalizeNetworkId(options.defaultObjectId)
    : null;
  let filter = {
    query: '',
    tier: '',
    objectId: '',
    tab: 'catalog',
  };

  let version = 0;
  let seq = 0;
  let packetsApplied = 0;
  let messagesApplied = 0;
  let malformedPackets = 0;
  let unknownPackets = 0;
  let attachCount = 0;
  let detachCount = 0;
  let duplicateAttaches = 0;
  let missingDetaches = 0;
  let catalogUpdates = 0;

  function readTimestampMs() {
    if (!clockFn) return seq;
    try {
      const value = clockFn();
      if (typeof value === 'number' && Number.isFinite(value)) {
        const truncated = Math.trunc(value);
        lastTimestampMs = truncated >= lastTimestampMs ? truncated : lastTimestampMs;
        return lastTimestampMs;
      }
    } catch {
      // Preserve last valid monotonic timestamp on clock error.
    }
    return lastTimestampMs;
  }

  function recordHistory(entry) {
    history.push(entry);
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
  }

  function getSortedScriptsForObject(objectId) {
    const set = attachedByObject.get(objectId);
    if (!set || set.size === 0) return [];
    return [...set].sort();
  }

  function countTotalAttachedScripts() {
    let total = 0;
    for (const set of attachedByObject.values()) {
      total += set.size;
    }
    return total;
  }

  function buildCatalogList() {
    const items = [...lootCatalog.values()];
    items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return items;
  }

  function buildObjectsList() {
    const ids = [...attachedByObject.keys()].sort();
    return ids.map((objectId) => {
      const scripts = getSortedScriptsForObject(objectId);
      return {
        objectId,
        scriptCount: scripts.length,
        scripts,
      };
    });
  }

  function buildSnapshot() {
    const catalog = buildCatalogList();
    const queryLower = filter.query.toLowerCase();
    const tierLower = filter.tier.toLowerCase();

    const filteredCatalog = catalog.filter((item) => {
      if (tierLower && item.tier.toLowerCase() !== tierLower) return false;
      if (queryLower && !formatItemSearchText(item).includes(queryLower)) return false;
      return true;
    });

    const objects = buildObjectsList();
    const selectedObjectScripts = selectedObjectId !== null
      ? getSortedScriptsForObject(selectedObjectId)
      : [];

    const filteredHistory = history.filter((entry) => {
      if (filter.objectId && entry.objectId !== filter.objectId) return false;
      if (!queryLower) return true;
      const haystack = `${entry.type} ${entry.code} ${entry.objectId} ${entry.script ?? ''} ${entry.detail ?? ''} ${entry.outcome ?? ''}`.toLowerCase();
      return haystack.includes(queryLower);
    });

    const tierSet = new Set();
    for (let i = 0; i < catalog.length; i += 1) {
      if (catalog[i].tier) tierSet.add(catalog[i].tier);
    }

    return deepFreeze({
      version,
      codes: STATIC_LOOT_SCRIPTS_CODES,
      codeOwners,
      selectedObjectId,
      filter: {
        query: filter.query,
        tier: filter.tier,
        objectId: filter.objectId,
        tab: filter.tab,
      },
      catalog,
      filteredCatalog,
      objects,
      selectedObjectScripts,
      history: history.map((entry) => ({ ...entry })),
      filteredHistory: filteredHistory.map((entry) => ({ ...entry })),
      tiers: [...tierSet].sort(),
      stats: {
        packetsApplied,
        messagesApplied,
        malformedPackets,
        unknownPackets,
        attachCount,
        detachCount,
        duplicateAttaches,
        missingDetaches,
        catalogUpdates,
        objectCount: attachedByObject.size,
        totalAttachedScripts: countTotalAttachedScripts(),
        lootItemCount: lootCatalog.size,
        historyCount: history.length,
      },
      limits: effectiveLimits,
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
        // Isolate subscriber errors.
      }
    }
  }

  function applyAttachScript(objectId, rawScript, source) {
    const script = sanitizeText(rawScript, STATIC_LOOT_SCRIPTS_LIMITS.maxTextLength);
    if (!script || isForbiddenKey(script)) {
      return deepFreeze({ ok: false, handled: true, code: 'invalid_script_name', objectId });
    }

    let set = attachedByObject.get(objectId);
    if (set && set.has(script)) {
      seq += 1;
      const timestampMs = readTimestampMs();
      duplicateAttaches += 1;
      recordHistory({
        seq,
        timestampMs,
        code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript,
        type: 'CM_attachScript',
        action: 'attach',
        objectId,
        script,
        outcome: 'duplicate',
        changed: false,
        duplicate: true,
        missing: false,
        detail: `already attached (${set.size})`,
        source,
      });
      return deepFreeze({
        ok: true,
        handled: true,
        code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript,
        type: 'CM_attachScript',
        action: 'attach',
        objectId,
        script,
        changed: false,
        duplicate: true,
        scriptCount: set.size,
      });
    }

    if (set && set.size >= maxScriptsPerObject) {
      return deepFreeze({
        ok: false,
        handled: true,
        code: 'script_limit_reached',
        objectId,
        script,
      });
    }

    if (!set) {
      if (attachedByObject.size >= maxObjects) {
        const oldestObjectId = attachedByObject.keys().next().value;
        if (oldestObjectId !== undefined) {
          attachedByObject.delete(oldestObjectId);
          if (selectedObjectId === oldestObjectId) selectedObjectId = null;
        }
      }
      set = new Set();
      attachedByObject.set(objectId, set);
    }

    set.add(script);
    if (selectedObjectId === null) {
      selectedObjectId = objectId;
    }
    seq += 1;
    const timestampMs = readTimestampMs();
    attachCount += 1;
    recordHistory({
      seq,
      timestampMs,
      code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript,
      type: 'CM_attachScript',
      action: 'attach',
      objectId,
      script,
      outcome: 'applied',
      changed: true,
      duplicate: false,
      missing: false,
      detail: `attached (${set.size})`,
      source,
    });

    return deepFreeze({
      ok: true,
      handled: true,
      code: STATIC_LOOT_SCRIPTS_CODES.CM_attachScript,
      type: 'CM_attachScript',
      action: 'attach',
      objectId,
      script,
      changed: true,
      duplicate: false,
      scriptCount: set.size,
    });
  }

  function applyDetachScript(objectId, rawScript, source) {
    const script = sanitizeText(rawScript, STATIC_LOOT_SCRIPTS_LIMITS.maxTextLength);
    if (!script || isForbiddenKey(script)) {
      return deepFreeze({ ok: false, handled: true, code: 'invalid_script_name', objectId });
    }

    const set = attachedByObject.get(objectId);
    if (!set || !set.has(script)) {
      seq += 1;
      const timestampMs = readTimestampMs();
      missingDetaches += 1;
      const remainingCount = set ? set.size : 0;
      recordHistory({
        seq,
        timestampMs,
        code: STATIC_LOOT_SCRIPTS_CODES.CM_detachScript,
        type: 'CM_detachScript',
        action: 'detach',
        objectId,
        script,
        outcome: 'missing',
        changed: false,
        duplicate: false,
        missing: true,
        detail: `not attached (${remainingCount})`,
        source,
      });
      return deepFreeze({
        ok: true,
        handled: true,
        code: STATIC_LOOT_SCRIPTS_CODES.CM_detachScript,
        type: 'CM_detachScript',
        action: 'detach',
        objectId,
        script,
        changed: false,
        missing: true,
        scriptCount: remainingCount,
      });
    }

    set.delete(script);
    const remainingCount = set.size;
    if (remainingCount === 0) {
      attachedByObject.delete(objectId);
      if (selectedObjectId === objectId) selectedObjectId = null;
    }

    seq += 1;
    const timestampMs = readTimestampMs();
    detachCount += 1;
    recordHistory({
      seq,
      timestampMs,
      code: STATIC_LOOT_SCRIPTS_CODES.CM_detachScript,
      type: 'CM_detachScript',
      action: 'detach',
      objectId,
      script,
      outcome: 'applied',
      changed: true,
      duplicate: false,
      missing: false,
      detail: `detached (${remainingCount})`,
      source,
    });

    return deepFreeze({
      ok: true,
      handled: true,
      code: STATIC_LOOT_SCRIPTS_CODES.CM_detachScript,
      type: 'CM_detachScript',
      action: 'detach',
      objectId,
      script,
      changed: true,
      missing: false,
      scriptCount: remainingCount,
    });
  }

  function applyStaticLootItemData(objectId, rawItems, source) {
    if (!checkDenseArray(rawItems, STATIC_LOOT_SCRIPTS_LIMITS.maxItemsPerMessage)) {
      return deepFreeze({ ok: false, handled: true, code: 'invalid_items_array', objectId });
    }

    const normalizedItems = [];
    for (let i = 0; i < rawItems.length; i += 1) {
      const normalized = normalizeLootItem(
        rawItems[i],
        maxStatsPerItem,
        maxAttributesPerItem,
        objectId,
        seq + 1,
        0,
      );
      if (!normalized.ok) {
        return deepFreeze({
          ok: false,
          handled: true,
          code: normalized.reason,
          index: i,
          objectId,
        });
      }
      normalizedItems.push(normalized.item);
    }

    seq += 1;
    const timestampMs = readTimestampMs();
    let insertedCount = 0;
    let updatedCount = 0;

    for (let i = 0; i < normalizedItems.length; i += 1) {
      const item = {
        ...normalizedItems[i],
        updatedSeq: seq,
        updatedAtMs: timestampMs,
      };
      if (lootCatalog.has(item.id)) {
        updatedCount += 1;
      } else {
        if (lootCatalog.size >= maxLootItems) {
          const oldestKey = lootCatalog.keys().next().value;
          if (oldestKey !== undefined) lootCatalog.delete(oldestKey);
        }
        insertedCount += 1;
      }
      lootCatalog.set(item.id, item);
    }

    catalogUpdates += 1;
    recordHistory({
      seq,
      timestampMs,
      code: STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData,
      type: 'CM_staticLootItemData',
      action: 'catalog',
      objectId,
      script: null,
      outcome: 'updated',
      changed: insertedCount > 0 || updatedCount > 0,
      duplicate: false,
      missing: false,
      detail: `${insertedCount} added, ${updatedCount} updated (total ${lootCatalog.size})`,
      source,
    });

    return deepFreeze({
      ok: true,
      handled: true,
      code: STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData,
      type: 'CM_staticLootItemData',
      action: 'catalog',
      objectId,
      insertedCount,
      updatedCount,
      itemCount: normalizedItems.length,
      catalogSize: lootCatalog.size,
    });
  }

  function resolveMessageCode(msg) {
    const hasCode = msg.code !== undefined && msg.code !== null;
    const hasType = msg.type !== undefined && msg.type !== null;
    if (hasCode) {
      if (typeof msg.code !== 'number' || !Number.isInteger(msg.code)) return null;
      if (!SUPPORTED_CODE_SET.has(msg.code)) return null;
      if (hasType && (typeof msg.type !== 'string' || CODE_BY_NAME[msg.type] !== msg.code)) {
        return null;
      }
      return msg.code;
    }
    if (hasType && typeof msg.type === 'string' && Object.hasOwn(CODE_BY_NAME, msg.type)) {
      return CODE_BY_NAME[msg.type];
    }
    return null;
  }

  function resolveObjectId(msg, fallbackId) {
    const raw = msg.target ?? msg.objectId;
    if (raw === undefined || raw === null || raw === '') {
      return fallbackId;
    }
    return normalizeNetworkId(raw);
  }

  function handleMessageInternal(msg, source) {
    if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) {
      return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
    }
    if (msg.value !== undefined && msg.value !== null) {
      if (typeof msg.value !== 'number' || !Number.isFinite(msg.value)) {
        return deepFreeze({ ok: false, handled: false, code: 'non_finite_value' });
      }
    }

    const code = resolveMessageCode(msg);
    if (code === null) {
      return deepFreeze({ ok: false, handled: false, code: 'unsupported_message' });
    }

    const fallbackId = code === STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData
      ? (selectedObjectId ?? '0')
      : selectedObjectId;
    const objectId = resolveObjectId(msg, fallbackId);
    if (!objectId) {
      return deepFreeze({ ok: false, handled: false, code: 'invalid_object_id' });
    }

    if (code === STATIC_LOOT_SCRIPTS_CODES.CM_attachScript) {
      const rawScript = msg.text ?? msg.script ?? msg.scriptName;
      return applyAttachScript(objectId, rawScript, source);
    }
    if (code === STATIC_LOOT_SCRIPTS_CODES.CM_detachScript) {
      const rawScript = msg.text ?? msg.script ?? msg.scriptName;
      return applyDetachScript(objectId, rawScript, source);
    }
    if (code === STATIC_LOOT_SCRIPTS_CODES.CM_staticLootItemData) {
      return applyStaticLootItemData(objectId, msg.items, source);
    }
    return deepFreeze({ ok: false, handled: false, code: 'unsupported_message' });
  }

  function applyMessage(msg) {
    const res = handleMessageInternal(msg, 'message');
    if (res.ok) {
      messagesApplied += 1;
      notify();
    }
    return res;
  }

  function applyPacket(bytes) {
    if (!isValidByteView(bytes) || bytes.byteLength < 6) {
      malformedPackets += 1;
      return deepFreeze({ ok: false, handled: false, code: 'invalid_packet' });
    }

    try {
      const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const dv = new DataView(view.buffer, view.byteOffset, view.byteLength);
      const members = dv.getUint16(0, true);
      const cmd = dv.getUint32(2, true);

      if (cmd !== OPCODE_OBJ_CONTROLLER || members !== 5 || view.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
        malformedPackets += 1;
        return deepFreeze({ ok: false, handled: false, code: 'protocol_error' });
      }

      const controllerCode = dv.getInt32(10, true);
      const targetId = dv.getBigInt64(14, true).toString();
      const headerValue = dv.getFloat32(22, true);
      if (!Number.isFinite(headerValue)) {
        malformedPackets += 1;
        return deepFreeze({ ok: false, handled: false, code: 'non_finite_value' });
      }

      if (!SUPPORTED_CODE_SET.has(controllerCode)) {
        unknownPackets += 1;
        return deepFreeze({
          ok: false,
          handled: false,
          code: 'unsupported_controller_code',
          controllerCode,
        });
      }

      const payload = view.subarray(OBJ_CONTROLLER_HEADER_BYTES);
      const decoded = decodeStaticLootScriptsPayload(controllerCode, payload);
      if (!decoded) {
        unknownPackets += 1;
        return deepFreeze({
          ok: false,
          handled: false,
          code: 'unknown_packet',
          controllerCode,
        });
      }

      const res = handleMessageInternal(
        {
          ...decoded,
          target: targetId,
          value: headerValue,
        },
        'packet',
      );
      if (res.ok) {
        packetsApplied += 1;
        notify();
      }
      return res;
    } catch (err) {
      malformedPackets += 1;
      return deepFreeze({
        ok: false,
        handled: false,
        code: err instanceof LoginError ? 'protocol_error' : 'decode_error',
      });
    }
  }

  function selectObject(id) {
    if (id === null || id === undefined || id === '') {
      selectedObjectId = null;
      notify();
      return deepFreeze({ ok: true, selectedObjectId: null });
    }
    const normalized = normalizeNetworkId(id);
    if (!normalized) {
      return deepFreeze({ ok: false, code: 'invalid_object_id' });
    }
    selectedObjectId = normalized;
    notify();
    return deepFreeze({ ok: true, selectedObjectId });
  }

  function setFilter(nextFilter) {
    if (typeof nextFilter === 'string') {
      filter = {
        ...filter,
        query: sanitizeText(nextFilter, STATIC_LOOT_SCRIPTS_LIMITS.maxFilterLength),
      };
      notify();
      return deepFreeze({ ok: true, filter: { ...filter } });
    }
    if (!isPlainObject(nextFilter) || hasForbiddenOwnKey(nextFilter)) {
      return deepFreeze({ ok: false, code: 'invalid_filter' });
    }
    const updated = { ...filter };
    if (nextFilter.query !== undefined) {
      updated.query = sanitizeText(nextFilter.query, STATIC_LOOT_SCRIPTS_LIMITS.maxFilterLength);
    }
    if (nextFilter.tier !== undefined) {
      updated.tier = sanitizeText(nextFilter.tier, 48);
    }
    if (nextFilter.objectId !== undefined) {
      if (nextFilter.objectId === '' || nextFilter.objectId === null) {
        updated.objectId = '';
      } else {
        const oid = normalizeNetworkId(nextFilter.objectId);
        if (!oid) return deepFreeze({ ok: false, code: 'invalid_object_id' });
        updated.objectId = oid;
      }
    }
    if (nextFilter.tab !== undefined) {
      if (typeof nextFilter.tab !== 'string' || !TAB_SET.has(nextFilter.tab)) {
        return deepFreeze({ ok: false, code: 'invalid_tab' });
      }
      updated.tab = nextFilter.tab;
    }
    filter = updated;
    notify();
    return deepFreeze({ ok: true, filter: { ...filter } });
  }

  function getLootCatalog() {
    return deepFreeze(buildCatalogList());
  }

  function getAttachedScripts(objectId) {
    const normalized = normalizeNetworkId(objectId);
    if (!normalized) return deepFreeze([]);
    return deepFreeze(getSortedScriptsForObject(normalized));
  }

  function clearHistory() {
    const cleared = history.length;
    history = [];
    notify();
    return deepFreeze({ ok: true, cleared });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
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
    attachedByObject.clear();
    lootCatalog.clear();
    history = [];
    selectedObjectId = null;
    filter = {
      query: '',
      tier: '',
      objectId: '',
      tab: 'catalog',
    };
    seq = 0;
    lastTimestampMs = 0;
    packetsApplied = 0;
    messagesApplied = 0;
    malformedPackets = 0;
    unknownPackets = 0;
    attachCount = 0;
    detachCount = 0;
    duplicateAttaches = 0;
    missingDetaches = 0;
    catalogUpdates = 0;
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectObject,
    setFilter,
    getLootCatalog,
    getAttachedScripts,
    clearHistory,
    getSnapshot,
    subscribe,
    reset,
  });
}

export { CODE_NAMES as STATIC_LOOT_SCRIPTS_CODE_NAMES };

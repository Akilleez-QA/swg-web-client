// Live SWG Source Tailor Wearables, Dye Palette & SEA Skill Tape Slot Planner runtime.
// Pure, zero-host-path ESM (browser/Node-safe, zero built-in imports, zero DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.TANO)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE, SAFE_SLOT_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import { OBJECT_TAGS } from './object-baselines.js';
import { SAFE_KEY_RE, SAFE_SLOT_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const TANO_WIRE_TAG = OBJECT_TAGS.TANO;

export const TAILOR_WEARABLE_SLOTS = Object.freeze([
  'shirt',
  'jacket',
  'pants',
  'boots',
  'gloves',
  'hat',
  'belt',
  'cloak',
  'bandolier',
]);

export const TAILOR_DYE_CHANNELS = Object.freeze([
  'primary',
  'secondary',
]);

export const TAILOR_DYE_PALETTE = Object.freeze([
  Object.freeze({ index: 0, id: 'corellian_white', label: 'Corellian White', hex: '#f0eee6' }),
  Object.freeze({ index: 1, id: 'tatooine_sand', label: 'Tatooine Sand', hex: '#d4b88c' }),
  Object.freeze({ index: 2, id: 'mos_eisley_ochre', label: 'Mos Eisley Ochre', hex: '#b88446' }),
  Object.freeze({ index: 3, id: 'rust_sienna', label: 'Rust Sienna', hex: '#9b4f2f' }),
  Object.freeze({ index: 4, id: 'crimson_velvet', label: 'Crimson Velvet', hex: '#8b1e24' }),
  Object.freeze({ index: 5, id: 'naboo_burgundy', label: 'Naboo Burgundy', hex: '#5c1f33' }),
  Object.freeze({ index: 6, id: 'coruscant_navy', label: 'Coruscant Navy', hex: '#1e3a5f' }),
  Object.freeze({ index: 7, id: 'mon_cal_teal', label: 'Mon Cal Teal', hex: '#1d6f72' }),
  Object.freeze({ index: 8, id: 'endor_olive', label: 'Endor Olive', hex: '#4f5d2f' }),
  Object.freeze({ index: 9, id: 'yavin_emerald', label: 'Yavin Emerald', hex: '#2a6041' }),
  Object.freeze({ index: 10, id: 'bespin_cobalt', label: 'Bespin Cobalt', hex: '#2c5aa0' }),
  Object.freeze({ index: 11, id: 'dathomir_violet', label: 'Dathomir Violet', hex: '#4f3366' }),
  Object.freeze({ index: 12, id: 'imperial_slate', label: 'Imperial Slate', hex: '#5a626a' }),
  Object.freeze({ index: 13, id: 'charcoal_iron', label: 'Charcoal Iron', hex: '#34383d' }),
  Object.freeze({ index: 14, id: 'obsidian_black', label: 'Obsidian Black', hex: '#17191c' }),
  Object.freeze({ index: 15, id: 'sullust_gold', label: 'Sullust Gold', hex: '#c89b3c' }),
]);

export const TAILOR_LIMITS = Object.freeze({
  minSockets: 0,
  maxSockets: 4,
  perStatCap: 25,
  maxModsPerTape: 3,
  maxTapeValue: 25,
  maxModKeyLength: 48,
  defaultMaxOutfits: 12,
  hardMaxOutfits: 32,
  maxNameLength: 64,
  maxTemplateLength: 160,
  maxCondition: 100_000,
  defaultMaxCondition: 1_000,
  maxEncumbrance: 10_000,
  maxSubscribers: 64,
  maxHistoryEntries: 24,
});

const SLOT_SET = new Set(TAILOR_WEARABLE_SLOTS);
const CHANNEL_SET = new Set(TAILOR_DYE_CHANNELS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

const DYE_BY_INDEX = new Map();
const DYE_BY_ID = new Map();
const DYE_BY_HEX = new Map();
for (let i = 0; i < TAILOR_DYE_PALETTE.length; i += 1) {
  const entry = TAILOR_DYE_PALETTE[i];
  DYE_BY_INDEX.set(entry.index, entry);
  DYE_BY_ID.set(entry.id, entry);
  DYE_BY_HEX.set(entry.hex.toLowerCase(), entry);
}

const coverageSummary = getParityCoverageSummary();

export const TAILOR_SCHEMA_READY = Boolean(
  PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.TANO) &&
  SAFE_KEY_RE instanceof RegExp &&
  SAFE_SLOT_RE instanceof RegExp &&
  coverageSummary.objectTags > 0 &&
  coverageSummary.uiMediatorModels > 0,
);

function fail(code, error, extra = null) {
  if (extra && typeof extra === 'object') {
    return Object.freeze({ ok: false, code, error, ...extra });
  }
  return Object.freeze({ ok: false, code, error });
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const names = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < names.length; i += 1) {
    if (FORBIDDEN_KEYS.has(names[i])) return true;
  }
  return false;
}

function isSafeKey(value) {
  return (
    typeof value === 'string' &&
    SAFE_KEY_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value)
  );
}

function isSafeModKey(value) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= TAILOR_LIMITS.maxModKeyLength &&
    SAFE_SLOT_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value)
  );
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFiniteNonNegInt(value, max) {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0 && value <= max;
}

function sanitizeText(value, maxLength = TAILOR_LIMITS.maxNameLength, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizeSlot(raw) {
  if (typeof raw !== 'string') return null;
  const lowered = raw.trim().toLowerCase();
  if (!lowered || FORBIDDEN_KEYS.has(lowered) || !SAFE_SLOT_RE.test(lowered)) return null;
  return SLOT_SET.has(lowered) ? lowered : null;
}

function normalizeChannel(raw) {
  if (typeof raw !== 'string') return null;
  const lowered = raw.trim().toLowerCase();
  return CHANNEL_SET.has(lowered) ? lowered : null;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const desc = Object.getOwnPropertyDescriptor(value, keys[i]);
    if (desc && 'value' in desc) {
      deepFreeze(desc.value, seen);
    }
  }
  return Object.freeze(value);
}

function toBoundedCap(value, fallback, min, max) {
  if (value === undefined) return fallback;
  if (!isFiniteNumber(value) || !Number.isInteger(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function cloneTape(tape) {
  const modsCopy = {};
  const keys = Object.keys(tape.mods).sort();
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    modsCopy[k] = tape.mods[k];
  }
  return {
    id: tape.id,
    name: tape.name,
    socketIndex: tape.socketIndex,
    mods: modsCopy,
  };
}

function cloneGarment(garment) {
  const tapesCopy = [];
  for (let i = 0; i < garment.tapes.length; i += 1) {
    tapesCopy.push(garment.tapes[i] ? cloneTape(garment.tapes[i]) : null);
  }
  return {
    id: garment.id,
    name: garment.name,
    slot: garment.slot,
    template: garment.template,
    objectTag: garment.objectTag,
    sockets: garment.sockets,
    primaryDye: { ...garment.primaryDye },
    secondaryDye: { ...garment.secondaryDye },
    condition: garment.condition,
    maxCondition: garment.maxCondition,
    durabilityPct: garment.durabilityPct,
    broken: garment.broken,
    encumbrance: {
      health: garment.encumbrance.health,
      action: garment.encumbrance.action,
      mind: garment.encumbrance.mind,
      total: garment.encumbrance.total,
    },
    tapes: tapesCopy,
  };
}

/**
 * Validates a dye color against TAILOR_DYE_PALETTE by palette index, id, or hex string.
 * Returns `{ ok: true, dye }` or `{ ok: false, code, error }`.
 */
export function validateDyeColor(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isInteger(input)) {
      return fail('invalid_dye', 'Dye palette index must be a finite integer.');
    }
    const found = DYE_BY_INDEX.get(input);
    if (!found) {
      return fail('unknown_dye', `Dye palette index ${input} is out of range (0-${TAILOR_DYE_PALETTE.length - 1}).`);
    }
    return Object.freeze({ ok: true, dye: found });
  }
  if (typeof input === 'string') {
    const trimmed = input.trim().toLowerCase();
    if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) {
      return fail('invalid_dye', 'Dye identifier must be a non-empty palette id or hex color.');
    }
    if (DYE_BY_ID.has(trimmed)) {
      return Object.freeze({ ok: true, dye: DYE_BY_ID.get(trimmed) });
    }
    if (HEX_COLOR_RE.test(trimmed)) {
      const matched = DYE_BY_HEX.get(trimmed);
      if (!matched) {
        return fail('dye_not_in_palette', `Hex color ${trimmed} is not in the tailor dye palette.`);
      }
      return Object.freeze({ ok: true, dye: matched });
    }
    return fail('unknown_dye', `Unknown dye palette color: ${sanitizeText(trimmed, 32)}.`);
  }
  if (isPlainObject(input) && !hasForbiddenOwnKey(input)) {
    if (input.id !== undefined) return validateDyeColor(input.id);
    if (input.index !== undefined) return validateDyeColor(input.index);
    if (input.hex !== undefined) return validateDyeColor(input.hex);
  }
  return fail('invalid_dye', 'Dye color must be a palette index, id, or hex string.');
}

function validateTapeMods(rawMods, maxTapeValue = TAILOR_LIMITS.maxTapeValue) {
  if (!isPlainObject(rawMods) || hasForbiddenOwnKey(rawMods)) {
    return fail('invalid_mods', 'Tape mods must be a plain object without forbidden keys.');
  }
  const names = Object.getOwnPropertyNames(rawMods);
  if (names.length === 0) {
    return fail('invalid_mods', 'Skill tape must provide at least one stat modifier.');
  }
  if (names.length > TAILOR_LIMITS.maxModsPerTape) {
    return fail('too_many_mods', `Skill tape cannot exceed ${TAILOR_LIMITS.maxModsPerTape} modifiers.`);
  }
  const sortedNames = [...names].sort();
  const cleanMods = {};
  for (let i = 0; i < sortedNames.length; i += 1) {
    const key = sortedNames[i];
    if (!isSafeModKey(key)) {
      return fail('invalid_mod_key', `Invalid modifier stat key: ${sanitizeText(key, 32)}.`);
    }
    const val = rawMods[key];
    if (!isFiniteNumber(val) || !Number.isInteger(val)) {
      return fail('invalid_mod_value', `Modifier "${key}" must be a finite integer.`);
    }
    if (val <= 0 || val > maxTapeValue) {
      return fail(
        'mod_out_of_range',
        `Modifier "${key}" must be between 1 and ${maxTapeValue}.`,
      );
    }
    cleanMods[key] = val;
  }
  return { ok: true, mods: cleanMods };
}

function validateEncumbrance(raw) {
  if (raw === undefined || raw === null) {
    return { ok: true, encumbrance: { health: 0, action: 0, mind: 0, total: 0 } };
  }
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) {
    return fail('invalid_encumbrance', 'Encumbrance must be a plain object without forbidden keys.');
  }
  const health = raw.health === undefined ? 0 : raw.health;
  const action = raw.action === undefined ? 0 : raw.action;
  const mind = raw.mind === undefined ? 0 : raw.mind;
  if (
    !isFiniteNonNegInt(health, TAILOR_LIMITS.maxEncumbrance) ||
    !isFiniteNonNegInt(action, TAILOR_LIMITS.maxEncumbrance) ||
    !isFiniteNonNegInt(mind, TAILOR_LIMITS.maxEncumbrance)
  ) {
    return fail(
      'invalid_encumbrance',
      `Encumbrance values must be finite integers in 0..${TAILOR_LIMITS.maxEncumbrance}.`,
    );
  }
  return {
    ok: true,
    encumbrance: {
      health,
      action,
      mind,
      total: health + action + mind,
    },
  };
}

function computeDurabilityPct(condition, maxCondition) {
  if (!isFiniteNumber(maxCondition) || maxCondition <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, condition / maxCondition));
  return Math.round(ratio * 1000) / 10;
}

/**
 * Pure SEA skill tape stacking & +25 per-stat cap aggregator across equipped slots.
 */
export function aggregateSeaModifiers(slotsRecord, perStatCap = TAILOR_LIMITS.perStatCap) {
  const cap = isFiniteNumber(perStatCap) && Number.isInteger(perStatCap) && perStatCap > 0
    ? perStatCap
    : TAILOR_LIMITS.perStatCap;
  const rawTotals = new Map();
  let totalSockets = 0;
  let usedSockets = 0;
  let tapeCount = 0;

  for (let s = 0; s < TAILOR_WEARABLE_SLOTS.length; s += 1) {
    const slot = TAILOR_WEARABLE_SLOTS[s];
    const garment = slotsRecord ? slotsRecord[slot] : null;
    if (!garment) continue;
    totalSockets += garment.sockets;
    const tapes = Array.isArray(garment.tapes) ? garment.tapes : [];
    for (let i = 0; i < tapes.length; i += 1) {
      const tape = tapes[i];
      if (!tape) continue;
      usedSockets += 1;
      tapeCount += 1;
      const modKeys = Object.keys(tape.mods);
      for (let m = 0; m < modKeys.length; m += 1) {
        const key = modKeys[m];
        if (!isSafeModKey(key)) continue;
        const val = tape.mods[key];
        if (!isFiniteNumber(val) || val <= 0) continue;
        rawTotals.set(key, (rawTotals.get(key) ?? 0) + val);
      }
    }
  }

  const statKeys = [...rawTotals.keys()].sort();
  const rawStats = {};
  const effectiveStats = {};
  const cappedStats = [];
  let totalRawBonus = 0;
  let totalEffectiveBonus = 0;

  for (let i = 0; i < statKeys.length; i += 1) {
    const key = statKeys[i];
    const raw = rawTotals.get(key);
    const effective = Math.min(cap, raw);
    rawStats[key] = raw;
    effectiveStats[key] = effective;
    totalRawBonus += raw;
    totalEffectiveBonus += effective;
    if (raw > cap) {
      cappedStats.push({
        stat: key,
        raw,
        effective,
        cappedBy: raw - effective,
        cap,
      });
    }
  }

  return {
    perStatCap: cap,
    totalSockets,
    usedSockets,
    availableSockets: Math.max(0, totalSockets - usedSockets),
    tapeCount,
    rawStats,
    effectiveStats,
    cappedStats,
    totalRawBonus,
    totalEffectiveBonus,
  };
}

/**
 * Pure durability & encumbrance aggregator across equipped slots.
 */
export function computeDurabilityAndEncumbrance(slotsRecord) {
  let equippedCount = 0;
  let totalCondition = 0;
  let totalMaxCondition = 0;
  let sumPct = 0;
  let lowestSlot = null;
  let lowestPct = Infinity;
  const brokenSlots = [];
  let health = 0;
  let action = 0;
  let mind = 0;

  for (let i = 0; i < TAILOR_WEARABLE_SLOTS.length; i += 1) {
    const slot = TAILOR_WEARABLE_SLOTS[i];
    const garment = slotsRecord ? slotsRecord[slot] : null;
    if (!garment) continue;
    equippedCount += 1;
    totalCondition += garment.condition;
    totalMaxCondition += garment.maxCondition;
    const pct = computeDurabilityPct(garment.condition, garment.maxCondition);
    sumPct += pct;
    if (pct < lowestPct) {
      lowestPct = pct;
      lowestSlot = slot;
    }
    if (garment.condition <= 0) {
      brokenSlots.push(slot);
    }
    health += garment.encumbrance.health;
    action += garment.encumbrance.action;
    mind += garment.encumbrance.mind;
  }

  return {
    durability: {
      equippedCount,
      totalCondition,
      totalMaxCondition,
      averagePct: equippedCount > 0 ? Math.round((sumPct / equippedCount) * 10) / 10 : 0,
      lowestSlot: equippedCount > 0 ? lowestSlot : null,
      lowestPct: equippedCount > 0 ? lowestPct : 0,
      brokenSlots,
    },
    encumbrance: {
      health,
      action,
      mind,
      total: health + action + mind,
    },
  };
}

function buildTapeRecord(rawTape, socketIndex, maxTapeValue) {
  if (!isPlainObject(rawTape) || hasForbiddenOwnKey(rawTape)) {
    return fail('invalid_tape', 'Skill tape must be a plain object without forbidden keys.');
  }
  const id = typeof rawTape.id === 'string' ? rawTape.id.trim() : '';
  if (!isSafeKey(id)) {
    return fail('invalid_tape_id', 'Skill tape id must be a safe alphanumeric key.');
  }
  const name = sanitizeText(rawTape.name, TAILOR_LIMITS.maxNameLength, id);
  const modRes = validateTapeMods(rawTape.mods, maxTapeValue);
  if (!modRes.ok) return modRes;
  return {
    ok: true,
    tape: {
      id,
      name,
      socketIndex,
      mods: modRes.mods,
    },
  };
}

function buildGarmentRecord(slot, rawGarment, { perStatCap }) {
  if (!isPlainObject(rawGarment) || hasForbiddenOwnKey(rawGarment)) {
    return fail('invalid_garment', 'Garment must be a plain object without forbidden keys.');
  }
  const id = typeof rawGarment.id === 'string' ? rawGarment.id.trim() : '';
  if (!isSafeKey(id)) {
    return fail('invalid_garment_id', 'Garment id must be a safe alphanumeric key.');
  }
  const name = sanitizeText(rawGarment.name, TAILOR_LIMITS.maxNameLength, id);
  const template = sanitizeText(
    rawGarment.template,
    TAILOR_LIMITS.maxTemplateLength,
    `object/tangible/wearables/${slot}/${id}.iff`,
  );

  const sockets = rawGarment.sockets === undefined ? 0 : rawGarment.sockets;
  if (!isFiniteNonNegInt(sockets, TAILOR_LIMITS.maxSockets)) {
    return fail(
      'invalid_sockets',
      `Sockets must be a finite integer between ${TAILOR_LIMITS.minSockets} and ${TAILOR_LIMITS.maxSockets}.`,
    );
  }

  const primaryRes = rawGarment.primaryDye === undefined
    ? { ok: true, dye: DYE_BY_INDEX.get(0) }
    : validateDyeColor(rawGarment.primaryDye);
  if (!primaryRes.ok) return primaryRes;

  const secondaryRes = rawGarment.secondaryDye === undefined
    ? { ok: true, dye: DYE_BY_INDEX.get(12) }
    : validateDyeColor(rawGarment.secondaryDye);
  if (!secondaryRes.ok) return secondaryRes;

  const maxCondition = rawGarment.maxCondition === undefined
    ? TAILOR_LIMITS.defaultMaxCondition
    : rawGarment.maxCondition;
  if (!isFiniteNumber(maxCondition) || !Number.isInteger(maxCondition) || maxCondition <= 0 || maxCondition > TAILOR_LIMITS.maxCondition) {
    return fail(
      'invalid_condition',
      `maxCondition must be a finite integer between 1 and ${TAILOR_LIMITS.maxCondition}.`,
    );
  }

  const condition = rawGarment.condition === undefined ? maxCondition : rawGarment.condition;
  if (!isFiniteNonNegInt(condition, maxCondition)) {
    return fail(
      'invalid_condition',
      `condition must be a finite integer between 0 and ${maxCondition}.`,
    );
  }

  const encRes = validateEncumbrance(rawGarment.encumbrance);
  if (!encRes.ok) return encRes;

  const tapes = new Array(sockets).fill(null);
  const seenTapeIds = new Set();
  if (rawGarment.tapes !== undefined) {
    if (!Array.isArray(rawGarment.tapes)) {
      return fail('invalid_tapes', 'Initial tapes must be an array.');
    }
    if (rawGarment.tapes.length > sockets) {
      return fail('no_open_socket', `Garment has ${sockets} socket(s), cannot fit ${rawGarment.tapes.length} tape(s).`);
    }
    for (let i = 0; i < rawGarment.tapes.length; i += 1) {
      const item = rawGarment.tapes[i];
      if (item === null || item === undefined) continue;
      const targetIndex = item.socketIndex !== undefined ? item.socketIndex : i;
      if (!isFiniteNonNegInt(targetIndex, sockets - 1)) {
        return fail('invalid_socket_index', `Invalid tape socket index: ${String(targetIndex)}.`);
      }
      if (tapes[targetIndex] !== null) {
        return fail('socket_occupied', `Socket ${targetIndex} is already occupied.`);
      }
      const tapeRes = buildTapeRecord(item, targetIndex, Math.min(TAILOR_LIMITS.maxTapeValue, perStatCap));
      if (!tapeRes.ok) return tapeRes;
      if (seenTapeIds.has(tapeRes.tape.id)) {
        return fail('duplicate_tape_id', `Duplicate tape id: ${tapeRes.tape.id}.`);
      }
      seenTapeIds.add(tapeRes.tape.id);
      tapes[targetIndex] = tapeRes.tape;
    }
  }

  const durabilityPct = computeDurabilityPct(condition, maxCondition);
  return {
    ok: true,
    garment: {
      id,
      name,
      slot,
      template,
      objectTag: OBJECT_TAGS.TANO,
      sockets,
      primaryDye: { ...primaryRes.dye },
      secondaryDye: { ...secondaryRes.dye },
      condition,
      maxCondition,
      durabilityPct,
      broken: condition <= 0,
      encumbrance: encRes.encumbrance,
      tapes,
    },
  };
}

/**
 * Creates a pure-browser, deterministic Tailor Wearables, Dye Palette & SEA Skill Tape Slot Planner runtime.
 */
export function createTailorWearablesDyesRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const maxOutfits = toBoundedCap(
    options.maxOutfits,
    TAILOR_LIMITS.defaultMaxOutfits,
    1,
    TAILOR_LIMITS.hardMaxOutfits,
  );
  const perStatCap = toBoundedCap(
    options.perStatCap,
    TAILOR_LIMITS.perStatCap,
    1,
    TAILOR_LIMITS.perStatCap,
  );
  const maxSubscribers = toBoundedCap(
    options.maxSubscribers,
    TAILOR_LIMITS.maxSubscribers,
    1,
    256,
  );

  let nowMs = isFiniteNumber(options.initialNowMs) && options.initialNowMs >= 0
    ? options.initialNowMs
    : 0;
  let lastTickMs = nowMs;
  let tickCount = 0;
  let revision = 0;

  const equipped = new Map();
  const outfits = new Map();
  const history = [];
  const subscribers = new Set();

  function readClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNumber(explicitNowMs) || explicitNowMs < nowMs) {
        return { now: nowMs, advanced: false };
      }
      const advanced = explicitNowMs > nowMs;
      nowMs = explicitNowMs;
      return { now: nowMs, advanced };
    }
    if (clockFn) {
      const sample = clockFn();
      if (!isFiniteNumber(sample) || sample < nowMs) {
        return { now: nowMs, advanced: false };
      }
      const advanced = sample > nowMs;
      nowMs = sample;
      return { now: nowMs, advanced };
    }
    return { now: nowMs, advanced: false };
  }

  function pushHistory(action, detail) {
    history.push({
      seq: revision,
      atMs: nowMs,
      action,
      detail: sanitizeText(detail, 120),
    });
    if (history.length > TAILOR_LIMITS.maxHistoryEntries) {
      history.splice(0, history.length - TAILOR_LIMITS.maxHistoryEntries);
    }
  }

  function hasTapeIdEquipped(tapeId) {
    for (const garment of equipped.values()) {
      for (let i = 0; i < garment.tapes.length; i += 1) {
        if (garment.tapes[i]?.id === tapeId) return true;
      }
    }
    return false;
  }

  function buildSlotsObject() {
    const slots = {};
    for (let i = 0; i < TAILOR_WEARABLE_SLOTS.length; i += 1) {
      const slot = TAILOR_WEARABLE_SLOTS[i];
      const garment = equipped.get(slot);
      slots[slot] = garment ? cloneGarment(garment) : null;
    }
    return slots;
  }

  function buildOutfitsList() {
    const ids = [...outfits.keys()].sort();
    const list = [];
    for (let i = 0; i < ids.length; i += 1) {
      const entry = outfits.get(ids[i]);
      const slotsCopy = {};
      for (let s = 0; s < TAILOR_WEARABLE_SLOTS.length; s += 1) {
        const slot = TAILOR_WEARABLE_SLOTS[s];
        const g = entry.slots[slot];
        slotsCopy[slot] = g ? cloneGarment(g) : null;
      }
      const sea = aggregateSeaModifiers(slotsCopy, perStatCap);
      const totals = computeDurabilityAndEncumbrance(slotsCopy);
      list.push({
        id: entry.id,
        name: entry.name,
        savedAtMs: entry.savedAtMs,
        equippedCount: totals.durability.equippedCount,
        totalSockets: sea.totalSockets,
        usedSockets: sea.usedSockets,
        effectiveStats: sea.effectiveStats,
        encumbrance: totals.encumbrance,
        slots: slotsCopy,
      });
    }
    return list;
  }

  function getSnapshot(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      readClock(explicitNowMs);
    }
    const slots = buildSlotsObject();
    const sea = aggregateSeaModifiers(slots, perStatCap);
    const { durability, encumbrance } = computeDurabilityAndEncumbrance(slots);
    const outfitsList = buildOutfitsList();

    return deepFreeze({
      schemaReady: TAILOR_SCHEMA_READY,
      objectTag: OBJECT_TAGS.TANO,
      nowMs,
      lastTickMs,
      tickCount,
      revision,
      slotOrder: [...TAILOR_WEARABLE_SLOTS],
      palette: TAILOR_DYE_PALETTE.map((d) => ({ ...d })),
      slots,
      sea,
      durability,
      encumbrance,
      outfits: outfitsList,
      outfitCount: outfitsList.length,
      maxOutfits,
      history: history.map((h) => ({ ...h })),
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    const list = [...subscribers];
    for (let i = 0; i < list.length; i += 1) {
      try {
        list[i](snap);
      } catch {
        // Keep runtime resilient to listener failures.
      }
    }
  }

  function equipGarment(slotRaw, garmentRaw) {
    const slot = normalizeSlot(slotRaw);
    if (!slot) {
      return fail('invalid_slot', `Unsupported wearable slot: ${sanitizeText(String(slotRaw ?? ''), 32)}.`);
    }
    const built = buildGarmentRecord(slot, garmentRaw, { perStatCap });
    if (!built.ok) return built;

    // Ensure initial tapes do not collide with tape ids equipped in OTHER slots.
    const existingOtherIds = new Set();
    for (const [otherSlot, otherGarment] of equipped.entries()) {
      if (otherSlot === slot) continue;
      for (let i = 0; i < otherGarment.tapes.length; i += 1) {
        if (otherGarment.tapes[i]) existingOtherIds.add(otherGarment.tapes[i].id);
      }
    }
    for (let i = 0; i < built.garment.tapes.length; i += 1) {
      const t = built.garment.tapes[i];
      if (t && existingOtherIds.has(t.id)) {
        return fail('duplicate_tape_id', `Tape id "${t.id}" is already socketed in another slot.`);
      }
    }

    readClock();
    equipped.set(slot, built.garment);
    revision += 1;
    pushHistory('equip', `${slot}: ${built.garment.name}`);
    const snapshot = getSnapshot();
    notify();
    return Object.freeze({ ok: true, slot, garment: snapshot.slots[slot], snapshot });
  }

  function unequipGarment(slotRaw) {
    const slot = normalizeSlot(slotRaw);
    if (!slot) {
      return fail('invalid_slot', `Unsupported wearable slot: ${sanitizeText(String(slotRaw ?? ''), 32)}.`);
    }
    const existing = equipped.get(slot);
    if (!existing) {
      return fail('slot_empty', `No garment equipped in slot "${slot}".`);
    }
    readClock();
    const removed = deepFreeze(cloneGarment(existing));
    equipped.delete(slot);
    revision += 1;
    pushHistory('unequip', `${slot}: ${removed.name}`);
    const snapshot = getSnapshot();
    notify();
    return Object.freeze({ ok: true, slot, removed, snapshot });
  }

  function setDyeColor(slotRaw, channelRaw, colorInput) {
    const slot = normalizeSlot(slotRaw);
    if (!slot) {
      return fail('invalid_slot', `Unsupported wearable slot: ${sanitizeText(String(slotRaw ?? ''), 32)}.`);
    }
    const channel = normalizeChannel(channelRaw);
    if (!channel) {
      return fail('invalid_channel', 'Dye channel must be "primary" or "secondary".');
    }
    const garment = equipped.get(slot);
    if (!garment) {
      return fail('slot_empty', `No garment equipped in slot "${slot}".`);
    }
    const dyeRes = validateDyeColor(colorInput);
    if (!dyeRes.ok) return dyeRes;

    readClock();
    if (channel === 'primary') {
      garment.primaryDye = { ...dyeRes.dye };
    } else {
      garment.secondaryDye = { ...dyeRes.dye };
    }
    revision += 1;
    pushHistory('dye', `${slot} ${channel} -> ${dyeRes.dye.id}`);
    const snapshot = getSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      slot,
      channel,
      dye: deepFreeze({ ...dyeRes.dye }),
      snapshot,
    });
  }

  function insertSkillTape(slotRaw, tapeRaw) {
    const slot = normalizeSlot(slotRaw);
    if (!slot) {
      return fail('invalid_slot', `Unsupported wearable slot: ${sanitizeText(String(slotRaw ?? ''), 32)}.`);
    }
    const garment = equipped.get(slot);
    if (!garment) {
      return fail('slot_empty', `No garment equipped in slot "${slot}".`);
    }
    if (garment.sockets <= 0) {
      return fail('no_open_socket', `Garment "${garment.name}" has no sockets.`);
    }
    if (!isPlainObject(tapeRaw) || hasForbiddenOwnKey(tapeRaw)) {
      return fail('invalid_tape', 'Skill tape must be a plain object without forbidden keys.');
    }

    let targetIndex = -1;
    if (tapeRaw.socketIndex !== undefined) {
      if (!isFiniteNonNegInt(tapeRaw.socketIndex, garment.sockets - 1)) {
        return fail('invalid_socket_index', `Socket index must be between 0 and ${garment.sockets - 1}.`);
      }
      if (garment.tapes[tapeRaw.socketIndex] !== null) {
        return fail('socket_occupied', `Socket ${tapeRaw.socketIndex} in "${slot}" is already occupied.`);
      }
      targetIndex = tapeRaw.socketIndex;
    } else {
      for (let i = 0; i < garment.sockets; i += 1) {
        if (garment.tapes[i] === null) {
          targetIndex = i;
          break;
        }
      }
      if (targetIndex < 0) {
        return fail('no_open_socket', `All ${garment.sockets} socket(s) in "${slot}" are occupied.`);
      }
    }

    const tapeRes = buildTapeRecord(
      tapeRaw,
      targetIndex,
      Math.min(TAILOR_LIMITS.maxTapeValue, perStatCap),
    );
    if (!tapeRes.ok) return tapeRes;
    if (hasTapeIdEquipped(tapeRes.tape.id)) {
      return fail('duplicate_tape_id', `Tape id "${tapeRes.tape.id}" is already socketed.`);
    }

    readClock();
    garment.tapes[targetIndex] = tapeRes.tape;
    revision += 1;
    pushHistory('insert_tape', `${slot}[${targetIndex}]: ${tapeRes.tape.name}`);
    const snapshot = getSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      slot,
      socketIndex: targetIndex,
      tape: snapshot.slots[slot].tapes[targetIndex],
      snapshot,
    });
  }

  function removeSkillTape(slotRaw, socketIndexOrTapeId) {
    const slot = normalizeSlot(slotRaw);
    if (!slot) {
      return fail('invalid_slot', `Unsupported wearable slot: ${sanitizeText(String(slotRaw ?? ''), 32)}.`);
    }
    const garment = equipped.get(slot);
    if (!garment) {
      return fail('slot_empty', `No garment equipped in slot "${slot}".`);
    }

    let targetIndex = -1;
    if (typeof socketIndexOrTapeId === 'number') {
      if (!isFiniteNonNegInt(socketIndexOrTapeId, garment.sockets - 1)) {
        return fail('invalid_socket_index', `Invalid socket index: ${String(socketIndexOrTapeId)}.`);
      }
      targetIndex = socketIndexOrTapeId;
    } else if (typeof socketIndexOrTapeId === 'string') {
      const targetId = socketIndexOrTapeId.trim();
      if (!isSafeKey(targetId)) {
        return fail('invalid_tape_id', 'Tape id must be a safe alphanumeric key.');
      }
      for (let i = 0; i < garment.tapes.length; i += 1) {
        if (garment.tapes[i]?.id === targetId) {
          targetIndex = i;
          break;
        }
      }
    } else {
      return fail('invalid_tape_ref', 'Provide a numeric socket index or string tape id.');
    }

    if (targetIndex < 0 || !garment.tapes[targetIndex]) {
      return fail('tape_not_found', `No skill tape found in slot "${slot}" for that reference.`);
    }

    readClock();
    const removedTape = deepFreeze(cloneTape(garment.tapes[targetIndex]));
    garment.tapes[targetIndex] = null;
    revision += 1;
    pushHistory('remove_tape', `${slot}[${targetIndex}]: ${removedTape.name}`);
    const snapshot = getSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      slot,
      socketIndex: targetIndex,
      removedTape,
      snapshot,
    });
  }

  function saveOutfit(idRaw, nameRaw) {
    const id = typeof idRaw === 'string' ? idRaw.trim() : '';
    if (!isSafeKey(id)) {
      return fail('invalid_outfit_id', 'Outfit id must be a safe alphanumeric key.');
    }
    if (!outfits.has(id) && outfits.size >= maxOutfits) {
      return fail('outfit_cap_reached', `Cannot save more than ${maxOutfits} outfit preset(s).`);
    }
    readClock();
    const name = sanitizeText(nameRaw, TAILOR_LIMITS.maxNameLength, id);
    const slotsCopy = buildSlotsObject();
    const record = {
      id,
      name,
      savedAtMs: nowMs,
      slots: slotsCopy,
    };
    outfits.set(id, record);
    revision += 1;
    pushHistory('save_outfit', `${id}: ${name}`);
    const snapshot = getSnapshot();
    const saved = snapshot.outfits.find((o) => o.id === id);
    notify();
    return Object.freeze({ ok: true, outfit: saved, snapshot });
  }

  function deleteOutfit(idRaw) {
    const id = typeof idRaw === 'string' ? idRaw.trim() : '';
    if (!isSafeKey(id)) {
      return fail('invalid_outfit_id', 'Outfit id must be a safe alphanumeric key.');
    }
    if (!outfits.has(id)) {
      return fail('outfit_not_found', `Outfit preset "${id}" not found.`);
    }
    readClock();
    outfits.delete(id);
    revision += 1;
    pushHistory('delete_outfit', id);
    const snapshot = getSnapshot();
    notify();
    return Object.freeze({ ok: true, deletedId: id, snapshot });
  }

  function tick(explicitNowMs) {
    if (explicitNowMs !== undefined && !isFiniteNumber(explicitNowMs)) {
      return getSnapshot();
    }
    const { now, advanced } = readClock(explicitNowMs);
    if (advanced) {
      lastTickMs = now;
      tickCount += 1;
      notify();
    }
    return getSnapshot();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe expects a listener function.');
    }
    if (!subscribers.has(listener) && subscribers.size >= maxSubscribers) {
      return () => {};
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset(nextOpts) {
    const resetOpts = isPlainObject(nextOpts) && !hasForbiddenOwnKey(nextOpts) ? nextOpts : {};
    equipped.clear();
    outfits.clear();
    history.length = 0;
    nowMs = isFiniteNumber(resetOpts.initialNowMs) && resetOpts.initialNowMs >= 0
      ? resetOpts.initialNowMs
      : 0;
    lastTickMs = nowMs;
    tickCount = 0;
    revision = 0;
    const snap = getSnapshot();
    notify();
    return snap;
  }

  // Seed optional initial garments / outfits deterministically.
  if (isPlainObject(options.initialSlots) && !hasForbiddenOwnKey(options.initialSlots)) {
    const seedSlots = Object.getOwnPropertyNames(options.initialSlots);
    for (let i = 0; i < seedSlots.length; i += 1) {
      const s = normalizeSlot(seedSlots[i]);
      if (!s) continue;
      const g = options.initialSlots[seedSlots[i]];
      if (g) {
        const res = buildGarmentRecord(s, g, { perStatCap });
        if (res.ok) equipped.set(s, res.garment);
      }
    }
  }

  return Object.freeze({
    equipGarment,
    unequipGarment,
    setDyeColor,
    insertSkillTape,
    removeSkillTape,
    saveOutfit,
    deleteOutfit,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

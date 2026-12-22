// Live SWG Armor & Clothing Sockets, SEA Skill Tapes, and RE Bit Crafting runtime.
// Reuses existing parity exports:
//   - OBJECT_TAGS.TANO ('ONAT') from lib/parity/object-baselines.js
//   - SAFE_KEY_RE from lib/parity/ui-mediators.js
//   - PARITY_OBJECT_TAGS / parseParityObjectMessage from lib/parity/index.js
//
// Pure, zero-host-path ESM: browser/runtime-safe, deterministic rounding,
// prototype-key & non-finite guards, bounded collections, deep-frozen snapshots.

import { OBJECT_TAGS } from './object-baselines.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, parseParityObjectMessage } from './index.js';

export const TANO_WIRE_TAG = OBJECT_TAGS.TANO;
export const GARMENT_KINDS = Object.freeze(['clothing', 'armor']);
export const DEFAULT_PER_STAT_CAP = 25;
export const DEFAULT_TOTAL_STAT_CAP = 150;

export const SOCKET_LIMITS = Object.freeze({
  minSockets: 0,
  maxSockets: 4,
  perStatCap: DEFAULT_PER_STAT_CAP,
  defaultTotalCap: DEFAULT_TOTAL_STAT_CAP,
  hardMaxTotalCap: 1000,
  defaultMaxGarments: 64,
  hardMaxGarments: 256,
  defaultMaxAttachments: 128,
  hardMaxAttachments: 512,
  defaultMaxPowerBits: 128,
  hardMaxPowerBits: 512,
  maxModBitsPerSea: 3,
  maxModsPerAttachment: 3,
  maxPowerBitValue: 100,
  maxModBitValue: 100,
  maxRatio: 100,
  maxSubscribers: 128,
  maxHistoryEntries: 24,
  maxLabelLength: 64,
});

const GARMENT_KIND_SET = new Set(GARMENT_KINDS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const PARITY_TAG_SET = new Set(PARITY_OBJECT_TAGS);
const TANO_TAG_REGISTERED = PARITY_TAG_SET.has(TANO_WIRE_TAG);

function fail(code, error, extra = null) {
  if (extra && typeof extra === 'object') {
    return Object.freeze({ ok: false, code, error, ...extra });
  }
  return Object.freeze({ ok: false, code, error });
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function isSafeKey(value) {
  return (
    typeof value === 'string'
    && SAFE_KEY_RE.test(value)
    && !FORBIDDEN_KEYS.has(value)
  );
}

function sanitizeLabel(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .toWellFormed()
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > SOCKET_LIMITS.maxLabelLength
    ? cleaned.slice(0, SOCKET_LIMITS.maxLabelLength)
    : cleaned;
}

function normalizeBoundedCap(value, fallback, min, max) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function normalizeKind(raw) {
  if (typeof raw !== 'string') return null;
  const lowered = raw.trim().toLowerCase();
  return GARMENT_KIND_SET.has(lowered) ? lowered : null;
}

function isValidFinitePositive(value, max) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max;
}

function isValidFiniteNonNegative(value, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

/**
 * Deterministic half-up rounding for non-negative finite numbers.
 * Throws RangeError on non-finite or non-number input.
 */
export function roundHalfUp(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError('roundHalfUp expects a finite number');
  }
  if (value >= 0) {
    return Math.floor(value + 0.5 + 1e-12);
  }
  return Math.ceil(value - 0.5 - 1e-12);
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc && 'value' in desc) {
      deepFreeze(desc.value, seen);
    }
  }
  return Object.freeze(value);
}

function mapEntriesToSortedObject(map) {
  const keys = [...map.keys()].sort();
  const out = {};
  for (const key of keys) {
    if (!isSafeKey(key)) continue;
    out[key] = map.get(key);
  }
  return out;
}

function validateModMap(rawMods, { allowEmpty = false, maxMods = SOCKET_LIMITS.maxModsPerAttachment, maxVal = SOCKET_LIMITS.perStatCap, enforcePerStatCap = false, perStatCap = DEFAULT_PER_STAT_CAP } = {}) {
  if (!isPlainObject(rawMods) || hasForbiddenOwnKey(rawMods)) {
    return fail('invalid_mods', 'Mods must be a plain object without forbidden keys.');
  }
  const names = Object.getOwnPropertyNames(rawMods);
  if (names.length === 0) {
    if (allowEmpty) return { ok: true, mods: new Map() };
    return fail('invalid_mods', 'At least one modifier is required.');
  }
  if (names.length > maxMods) {
    return fail('too_many_mods', `Cannot exceed ${maxMods} modifiers per item.`);
  }
  const mods = new Map();
  for (const key of names) {
    if (!isSafeKey(key)) {
      return fail('invalid_mod_key', `Invalid modifier key: ${String(key).slice(0, 32)}`);
    }
    const val = rawMods[key];
    if (!isValidFinitePositive(val, maxVal)) {
      return fail('invalid_mod_value', `Invalid modifier value for ${key}.`);
    }
    if (enforcePerStatCap && val > perStatCap) {
      return fail(
        'per_stat_cap_exceeded',
        `Modifier ${key} (${val}) exceeds per-stat cap of +${perStatCap}.`,
        { modKey: key, value: val, cap: perStatCap },
      );
    }
    mods.set(key, val);
  }
  return { ok: true, mods };
}

function normalizeModsInput(input, options) {
  if (Array.isArray(input)) {
    if (input.length === 0 && !options.allowEmpty) {
      return fail('invalid_mods', 'At least one modifier is required.');
    }
    if (input.length > options.maxMods) {
      return fail('too_many_mods', `Cannot exceed ${options.maxMods} modifiers per item.`);
    }
    const mods = new Map();
    for (const entry of input) {
      if (!isPlainObject(entry) || hasForbiddenOwnKey(entry)) {
        return fail('invalid_mods', 'Each modifier entry must be a plain object.');
      }
      const key = entry.modKey;
      if (!isSafeKey(key)) {
        return fail('invalid_mod_key', 'Invalid modifier key.');
      }
      if (mods.has(key)) {
        return fail('duplicate_mod_key', `Duplicate modifier key: ${key}.`);
      }
      if (!isValidFinitePositive(entry.value, options.maxVal)) {
        return fail('invalid_mod_value', `Invalid modifier value for ${key}.`);
      }
      if (options.enforcePerStatCap && entry.value > options.perStatCap) {
        return fail(
          'per_stat_cap_exceeded',
          `Modifier ${key} (${entry.value}) exceeds per-stat cap of +${options.perStatCap}.`,
          { modKey: key, value: entry.value, cap: options.perStatCap },
        );
      }
      mods.set(key, entry.value);
    }
    return { ok: true, mods };
  }
  return validateModMap(input, options);
}

/**
 * Optionally inspect a raw TANO Baselines/Deltas packet using the shared parity
 * object dispatcher. Returns null when input is not a Uint8Array or not a TANO packet.
 */
function inspectTanoPacket(packet) {
  if (!(packet instanceof Uint8Array)) return null;
  try {
    const parsed = parseParityObjectMessage(packet);
    if (!parsed || parsed.wireTag !== TANO_WIRE_TAG) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createArmorSocketsSealingRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};

  const perStatCap = normalizeBoundedCap(
    options.perStatCap,
    DEFAULT_PER_STAT_CAP,
    1,
    SOCKET_LIMITS.maxModBitValue,
  );
  const totalCap = normalizeBoundedCap(
    options.totalCap,
    DEFAULT_TOTAL_STAT_CAP,
    perStatCap,
    SOCKET_LIMITS.hardMaxTotalCap,
  );
  const maxGarments = normalizeBoundedCap(
    options.maxGarments,
    SOCKET_LIMITS.defaultMaxGarments,
    1,
    SOCKET_LIMITS.hardMaxGarments,
  );
  const maxAttachments = normalizeBoundedCap(
    options.maxAttachments,
    SOCKET_LIMITS.defaultMaxAttachments,
    1,
    SOCKET_LIMITS.hardMaxAttachments,
  );
  const maxPowerBits = normalizeBoundedCap(
    options.maxPowerBits,
    SOCKET_LIMITS.defaultMaxPowerBits,
    1,
    SOCKET_LIMITS.hardMaxPowerBits,
  );
  const maxSubscribers = normalizeBoundedCap(
    options.maxSubscribers,
    SOCKET_LIMITS.maxSubscribers,
    1,
    512,
  );

  const limits = Object.freeze({
    minSockets: SOCKET_LIMITS.minSockets,
    maxSockets: SOCKET_LIMITS.maxSockets,
    perStatCap,
    totalCap,
    maxGarments,
    maxAttachments,
    maxPowerBits,
    maxModBitsPerSea: SOCKET_LIMITS.maxModBitsPerSea,
    maxModsPerAttachment: SOCKET_LIMITS.maxModsPerAttachment,
    maxPowerBitValue: SOCKET_LIMITS.maxPowerBitValue,
    maxModBitValue: SOCKET_LIMITS.maxModBitValue,
    maxRatio: SOCKET_LIMITS.maxRatio,
    maxHistoryEntries: SOCKET_LIMITS.maxHistoryEntries,
  });

  const garments = new Map();
  const attachments = new Map();
  const powerBits = new Map();
  const history = [];
  const subscribers = new Set();

  let garmentSeq = 0;
  let attachmentSeq = 0;
  let powerBitSeq = 0;
  let revision = 0;

  function pushHistory(type, summary, details = {}) {
    history.push({
      seq: revision,
      type,
      summary: sanitizeLabel(summary, type),
      ...details,
    });
    if (history.length > SOCKET_LIMITS.maxHistoryEntries) {
      history.splice(0, history.length - SOCKET_LIMITS.maxHistoryEntries);
    }
  }

  function cloneGarment(g) {
    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      slot: g.slot,
      objectTag: g.objectTag,
      sockets: g.sockets,
      socketsUsed: g.socketedAttachmentIds.length,
      socketsFree: g.sockets - g.socketedAttachmentIds.length,
      socketedAttachmentIds: [...g.socketedAttachmentIds],
      baseMods: mapEntriesToSortedObject(g.baseMods),
    };
  }

  function cloneAttachment(a) {
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      source: a.source,
      mods: mapEntriesToSortedObject(a.mods),
      rawMods: mapEntriesToSortedObject(a.rawMods),
      capped: a.capped,
      socketedInto: a.socketedInto,
      ratio: a.ratio,
      powerBitId: a.powerBitId,
      powerModKey: a.powerModKey,
      powerValue: a.powerValue,
      warnings: a.warnings.map((w) => ({ ...w })),
    };
  }

  function clonePowerBit(pb) {
    return {
      id: pb.id,
      modKey: pb.modKey,
      value: pb.value,
    };
  }

  function computeStatTotals() {
    const rawTotals = new Map();
    const sourcesByKey = new Map();

    const addContribution = (modKey, value, source) => {
      if (!isSafeKey(modKey) || !Number.isFinite(value) || value === 0) return;
      rawTotals.set(modKey, (rawTotals.get(modKey) ?? 0) + value);
      let list = sourcesByKey.get(modKey);
      if (!list) {
        list = [];
        sourcesByKey.set(modKey, list);
      }
      list.push(source);
    };

    const garmentIds = [...garments.keys()].sort();
    for (const gid of garmentIds) {
      const g = garments.get(gid);
      for (const [modKey, val] of g.baseMods.entries()) {
        addContribution(modKey, val, {
          garmentId: gid,
          attachmentId: null,
          source: 'base',
          value: val,
        });
      }
      for (const attId of g.socketedAttachmentIds) {
        const att = attachments.get(attId);
        if (!att) continue;
        for (const [modKey, val] of att.mods.entries()) {
          addContribution(modKey, val, {
            garmentId: gid,
            attachmentId: attId,
            source: att.source,
            value: val,
          });
        }
      }
    }

    const sortedKeys = [...rawTotals.keys()].sort();
    const stats = {};
    const warnings = [];
    let rawTotal = 0;
    let effectiveTotal = 0;

    for (const modKey of sortedKeys) {
      const raw = roundHalfUp(rawTotals.get(modKey) * 10000) / 10000;
      const capped = raw > perStatCap;
      const effective = capped ? perStatCap : raw;
      const overflow = capped ? roundHalfUp((raw - perStatCap) * 10000) / 10000 : 0;
      rawTotal += raw;
      effectiveTotal += effective;

      stats[modKey] = {
        modKey,
        raw,
        effective,
        cap: perStatCap,
        capped,
        overflow,
        sources: (sourcesByKey.get(modKey) ?? []).slice(),
      };

      if (capped) {
        warnings.push({
          scope: 'per_stat',
          modKey,
          raw,
          effective,
          overflow,
          cap: perStatCap,
          message: `${modKey} exceeds +${perStatCap} cap (+${raw} raw, +${overflow} wasted)`,
        });
      }
    }

    rawTotal = roundHalfUp(rawTotal * 10000) / 10000;
    effectiveTotal = roundHalfUp(effectiveTotal * 10000) / 10000;
    const totalCapExceeded = effectiveTotal > totalCap;
    const totalOverflow = totalCapExceeded
      ? roundHalfUp((effectiveTotal - totalCap) * 10000) / 10000
      : 0;

    if (totalCapExceeded) {
      warnings.push({
        scope: 'total',
        modKey: null,
        raw: rawTotal,
        effective: effectiveTotal,
        overflow: totalOverflow,
        cap: totalCap,
        message: `Total skill mods (${effectiveTotal}) exceed cap of ${totalCap} (+${totalOverflow} over)`,
      });
    }

    return deepFreeze({
      perStatCap,
      totalCap,
      rawTotal,
      effectiveTotal,
      totalOverflow,
      totalCapExceeded,
      stats,
      warnings,
    });
  }

  function buildSnapshot() {
    const statTotals = computeStatTotals();
    const garmentList = [...garments.keys()].sort().map((id) => cloneGarment(garments.get(id)));
    const attachmentList = [...attachments.keys()].sort().map((id) => cloneAttachment(attachments.get(id)));
    const powerBitList = [...powerBits.keys()].sort().map((id) => clonePowerBit(powerBits.get(id)));

    return deepFreeze({
      objectTag: TANO_WIRE_TAG,
      objectTagRegistered: TANO_TAG_REGISTERED,
      revision,
      limits,
      garments: garmentList,
      attachments: attachmentList,
      powerBits: powerBitList,
      statTotals,
      warnings: statTotals.warnings,
      history: history.map((entry) => ({ ...entry })),
    });
  }

  function notify(snapshot) {
    for (const listener of [...subscribers]) {
      try {
        listener(snapshot);
      } catch {
        // Keep runtime resilient to faulty subscriber callbacks.
      }
    }
  }

  function nextId(prefix, current) {
    let n = current;
    let candidate;
    do {
      n += 1;
      candidate = `${prefix}_${n}`;
    } while (
      (prefix === 'garment' && garments.has(candidate))
      || (prefix === 'att' && attachments.has(candidate))
      || (prefix === 'pbit' && powerBits.has(candidate))
    );
    return { id: candidate, next: n };
  }

  function addGarment(g) {
    if (!isPlainObject(g) || hasForbiddenOwnKey(g)) {
      return fail('invalid_garment', 'Garment must be a plain object without forbidden keys.');
    }
    if (garments.size >= maxGarments) {
      return fail('garment_limit_reached', `Garment limit of ${maxGarments} reached.`);
    }

    let id;
    if (g.id === undefined) {
      const gen = nextId('garment', garmentSeq);
      id = gen.id;
      garmentSeq = gen.next;
    } else if (!isSafeKey(g.id)) {
      return fail('invalid_id', 'Garment id must be a safe alphanumeric key.');
    } else if (garments.has(g.id)) {
      return fail('duplicate_garment', `Garment ${g.id} already exists.`);
    } else {
      id = g.id;
    }

    const kind = normalizeKind(g.kind);
    if (!kind) {
      return fail('invalid_kind', 'Garment kind must be "clothing" or "armor".');
    }

    const rawSockets = g.sockets === undefined ? 0 : g.sockets;
    if (
      typeof rawSockets !== 'number'
      || !Number.isFinite(rawSockets)
      || !Number.isInteger(rawSockets)
      || rawSockets < SOCKET_LIMITS.minSockets
      || rawSockets > SOCKET_LIMITS.maxSockets
    ) {
      return fail(
        'invalid_socket_count',
        `Socket count must be an integer between ${SOCKET_LIMITS.minSockets} and ${SOCKET_LIMITS.maxSockets}.`,
      );
    }

    let objectTag = TANO_WIRE_TAG;
    if (g.objectTag !== undefined) {
      if (typeof g.objectTag !== 'string' || !PARITY_TAG_SET.has(g.objectTag)) {
        return fail('invalid_object_tag', 'Garment objectTag must be a registered SWG object tag.');
      }
      objectTag = g.objectTag;
    } else if (g.packet instanceof Uint8Array) {
      const parsed = inspectTanoPacket(g.packet);
      if (!parsed) {
        return fail('invalid_object_tag', 'Packet is not a valid TANO Baselines/Deltas message.');
      }
      objectTag = parsed.wireTag;
    }

    let slot = kind === 'armor' ? 'chest' : 'shirt';
    if (g.slot !== undefined) {
      if (!isSafeKey(g.slot)) {
        return fail('invalid_slot', 'Garment slot must be a safe key.');
      }
      slot = g.slot;
    }

    let baseMods = new Map();
    if (g.baseMods !== undefined) {
      const parsedMods = validateModMap(g.baseMods, {
        allowEmpty: true,
        maxMods: SOCKET_LIMITS.maxModsPerAttachment * 2,
        maxVal: SOCKET_LIMITS.maxModBitValue,
        enforcePerStatCap: false,
        perStatCap,
      });
      if (!parsedMods.ok) return parsedMods;
      baseMods = parsedMods.mods;
    }

    const name = sanitizeLabel(g.name, id);
    const garment = {
      id,
      name,
      kind,
      slot,
      objectTag,
      sockets: rawSockets,
      socketedAttachmentIds: [],
      baseMods,
    };

    garments.set(id, garment);
    revision += 1;
    pushHistory('add_garment', `Added ${kind} ${name} (${rawSockets} sockets)`, { garmentId: id });
    const snapshot = buildSnapshot();
    notify(snapshot);
    return deepFreeze({ ok: true, garment: cloneGarment(garment), snapshot });
  }

  function addAttachment(a) {
    if (!isPlainObject(a) || hasForbiddenOwnKey(a)) {
      return fail('invalid_attachment', 'Attachment must be a plain object without forbidden keys.');
    }
    if (attachments.size >= maxAttachments) {
      return fail('attachment_limit_reached', `Attachment limit of ${maxAttachments} reached.`);
    }

    let id;
    if (a.id === undefined) {
      const gen = nextId('att', attachmentSeq);
      id = gen.id;
      attachmentSeq = gen.next;
    } else if (!isSafeKey(a.id)) {
      return fail('invalid_id', 'Attachment id must be a safe alphanumeric key.');
    } else if (attachments.has(a.id)) {
      return fail('duplicate_attachment', `Attachment ${a.id} already exists.`);
    } else {
      id = a.id;
    }

    const kind = normalizeKind(a.kind);
    if (!kind) {
      return fail('invalid_kind', 'Attachment kind must be "clothing" or "armor".');
    }

    const parsedMods = normalizeModsInput(a.mods, {
      allowEmpty: false,
      maxMods: SOCKET_LIMITS.maxModsPerAttachment,
      maxVal: SOCKET_LIMITS.maxModBitValue,
      enforcePerStatCap: true,
      perStatCap,
    });
    if (!parsedMods.ok) return parsedMods;

    const name = sanitizeLabel(a.name, id);
    const attachment = {
      id,
      name,
      kind,
      source: 'attachment',
      mods: new Map(parsedMods.mods),
      rawMods: new Map(parsedMods.mods),
      capped: false,
      socketedInto: null,
      ratio: null,
      powerBitId: null,
      powerModKey: null,
      powerValue: null,
      warnings: [],
    };

    attachments.set(id, attachment);
    revision += 1;
    pushHistory('add_attachment', `Added ${kind} attachment ${name}`, { attachmentId: id });
    const snapshot = buildSnapshot();
    notify(snapshot);
    return deepFreeze({ ok: true, attachment: cloneAttachment(attachment), snapshot });
  }

  function createPowerBit(modKey, value) {
    if (powerBits.size >= maxPowerBits) {
      return fail('power_bit_limit_reached', `Power bit limit of ${maxPowerBits} reached.`);
    }
    if (!isSafeKey(modKey)) {
      return fail('invalid_mod_key', 'Power bit modKey must be a safe alphanumeric key.');
    }
    if (!isValidFinitePositive(value, SOCKET_LIMITS.maxPowerBitValue)) {
      return fail(
        'invalid_power_value',
        `Power bit value must be a finite number in (0, ${SOCKET_LIMITS.maxPowerBitValue}].`,
      );
    }

    const gen = nextId('pbit', powerBitSeq);
    powerBitSeq = gen.next;
    const powerBit = {
      id: gen.id,
      modKey,
      value,
    };

    powerBits.set(powerBit.id, powerBit);
    revision += 1;
    pushHistory('create_power_bit', `Created power bit ${modKey} (${value})`, { powerBitId: powerBit.id });
    const snapshot = buildSnapshot();
    notify(snapshot);
    return deepFreeze({ ok: true, powerBit: clonePowerBit(powerBit), snapshot });
  }

  function resolvePowerBit(input) {
    if (typeof input === 'string') {
      if (!isSafeKey(input)) return fail('invalid_power_bit', 'Invalid power bit id.');
      const stored = powerBits.get(input);
      if (!stored) return fail('power_bit_not_found', `Power bit ${input} not found.`);
      return { ok: true, powerBit: stored };
    }
    if (!isPlainObject(input) || hasForbiddenOwnKey(input)) {
      return fail('invalid_power_bit', 'Power bit must be a valid power bit object or id.');
    }
    if (input.modKey !== undefined && !isSafeKey(input.modKey)) {
      return fail('invalid_mod_key', 'Power bit modKey must be a safe alphanumeric key.');
    }
    if (!isValidFinitePositive(input.value, SOCKET_LIMITS.maxPowerBitValue)) {
      return fail(
        'invalid_power_value',
        `Power bit value must be a finite number in (0, ${SOCKET_LIMITS.maxPowerBitValue}].`,
      );
    }
    return {
      ok: true,
      powerBit: {
        id: isSafeKey(input.id) ? input.id : null,
        modKey: input.modKey ?? 'power',
        value: input.value,
      },
    };
  }

  function combineSea(modBits, powerBit, ratio, combineOpts = {}) {
    if (attachments.size >= maxAttachments) {
      return fail('attachment_limit_reached', `Attachment limit of ${maxAttachments} reached.`);
    }
    if (!Array.isArray(modBits) || modBits.length === 0 || modBits.length > SOCKET_LIMITS.maxModBitsPerSea) {
      return fail(
        'invalid_mod_bits',
        `modBits must be an array of 1 to ${SOCKET_LIMITS.maxModBitsPerSea} modifier bits.`,
      );
    }

    const pbRes = resolvePowerBit(powerBit);
    if (!pbRes.ok) return pbRes;
    const resolvedPb = pbRes.powerBit;

    if (!isValidFinitePositive(ratio, SOCKET_LIMITS.maxRatio)) {
      return fail(
        'invalid_ratio',
        `ratio must be a finite number in (0, ${SOCKET_LIMITS.maxRatio}].`,
      );
    }

    const safeOpts = isPlainObject(combineOpts) && !hasForbiddenOwnKey(combineOpts) ? combineOpts : null;
    if (!safeOpts) {
      return fail('invalid_options', 'combineSea options must be a plain object.');
    }
    const kind = safeOpts.kind === undefined ? 'clothing' : normalizeKind(safeOpts.kind);
    if (!kind) {
      return fail('invalid_kind', 'SEA kind must be "clothing" or "armor".');
    }

    let id;
    if (safeOpts.id === undefined) {
      const gen = nextId('att', attachmentSeq);
      id = gen.id;
      attachmentSeq = gen.next;
    } else if (!isSafeKey(safeOpts.id)) {
      return fail('invalid_id', 'SEA id must be a safe alphanumeric key.');
    } else if (attachments.has(safeOpts.id)) {
      return fail('duplicate_attachment', `Attachment ${safeOpts.id} already exists.`);
    } else {
      id = safeOpts.id;
    }

    const seenKeys = new Set();
    const effectiveMods = new Map();
    const rawMods = new Map();
    const warnings = [];
    let anyCapped = false;

    for (const bit of modBits) {
      if (!isPlainObject(bit) || hasForbiddenOwnKey(bit)) {
        return fail('invalid_mod_bits', 'Each modifier bit must be a plain object without forbidden keys.');
      }
      if (!isSafeKey(bit.modKey)) {
        return fail('invalid_mod_key', 'Modifier bit modKey must be a safe alphanumeric key.');
      }
      if (seenKeys.has(bit.modKey)) {
        return fail('duplicate_mod_key', `Duplicate modifier key in SEA combine: ${bit.modKey}.`);
      }
      if (!isValidFiniteNonNegative(bit.value, SOCKET_LIMITS.maxModBitValue)) {
        return fail('invalid_mod_value', `Invalid modifier bit value for ${bit.modKey}.`);
      }
      const rawSum = bit.value + (resolvedPb.value / ratio);
      if (!Number.isFinite(rawSum)) {
        return fail('invalid_mod_value', `Non-finite combine result for ${bit.modKey}.`);
      }
      const rounded = roundHalfUp(rawSum);
      if (!Number.isFinite(rounded) || rounded <= 0) {
        return fail('invalid_mod_value', `Combined modifier for ${bit.modKey} must be positive.`);
      }
      const capped = rounded > perStatCap;
      const effective = capped ? perStatCap : rounded;
      seenKeys.add(bit.modKey);
      rawMods.set(bit.modKey, rounded);
      effectiveMods.set(bit.modKey, effective);

      if (capped) {
        anyCapped = true;
        warnings.push({
          scope: 'per_stat',
          modKey: bit.modKey,
          raw: rounded,
          effective,
          overflow: rounded - perStatCap,
          cap: perStatCap,
          message: `${bit.modKey} clamped from +${rounded} to +${perStatCap}`,
        });
      }
    }

    const labelParts = [...effectiveMods.entries()].map(([k, v]) => `${k} +${v}`);
    const defaultName = `SEA (${labelParts.join(', ')})`;
    const name = sanitizeLabel(safeOpts.name, defaultName);

    const attachment = {
      id,
      name,
      kind,
      source: 're_combine',
      mods: effectiveMods,
      rawMods,
      capped: anyCapped,
      socketedInto: null,
      ratio,
      powerBitId: resolvedPb.id,
      powerModKey: resolvedPb.modKey,
      powerValue: resolvedPb.value,
      warnings,
    };

    attachments.set(id, attachment);
    if (typeof powerBit === 'string' && resolvedPb.id !== null) {
      powerBits.delete(resolvedPb.id);
    }
    revision += 1;
    pushHistory('combine_sea', `Combined ${name} (ratio ${ratio})`, { attachmentId: id });
    const snapshot = buildSnapshot();
    notify(snapshot);
    return deepFreeze({
      ok: true,
      attachment: cloneAttachment(attachment),
      warnings: warnings.map((w) => ({ ...w })),
      snapshot,
    });
  }

  function socketAttachment(garmentId, attId) {
    if (!isSafeKey(garmentId)) {
      return fail('invalid_id', 'Garment id must be a safe alphanumeric key.');
    }
    if (!isSafeKey(attId)) {
      return fail('invalid_id', 'Attachment id must be a safe alphanumeric key.');
    }
    const garment = garments.get(garmentId);
    if (!garment) {
      return fail('garment_not_found', `Garment ${garmentId} not found.`);
    }
    const attachment = attachments.get(attId);
    if (!attachment) {
      return fail('attachment_not_found', `Attachment ${attId} not found.`);
    }
    if (attachment.socketedInto !== null) {
      return fail(
        'attachment_already_socketed',
        `Attachment ${attId} is already socketed into ${attachment.socketedInto}.`,
      );
    }
    if (garment.kind !== attachment.kind) {
      return fail(
        'kind_mismatch',
        `Cannot socket ${attachment.kind} attachment into ${garment.kind} garment.`,
        { garmentKind: garment.kind, attachmentKind: attachment.kind },
      );
    }
    if (garment.socketedAttachmentIds.length >= garment.sockets) {
      return fail(
        'no_free_sockets',
        `Garment ${garment.name} has no free sockets (${garment.socketedAttachmentIds.length}/${garment.sockets}).`,
        { socketsUsed: garment.socketedAttachmentIds.length, socketsTotal: garment.sockets },
      );
    }

    garment.socketedAttachmentIds.push(attId);
    attachment.socketedInto = garmentId;
    revision += 1;
    pushHistory('socket_attachment', `Socketed ${attachment.name} into ${garment.name}`, {
      garmentId,
      attachmentId: attId,
    });
    const snapshot = buildSnapshot();
    notify(snapshot);
    return deepFreeze({
      ok: true,
      garment: cloneGarment(garment),
      attachment: cloneAttachment(attachment),
      statTotals: snapshot.statTotals,
      warnings: snapshot.warnings,
      snapshot,
    });
  }

  function getStatTotals() {
    return computeStatTotals();
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe expects a listener function');
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError(`subscriber limit of ${maxSubscribers} reached`);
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
    garments.clear();
    attachments.clear();
    powerBits.clear();
    history.length = 0;
    garmentSeq = 0;
    attachmentSeq = 0;
    powerBitSeq = 0;
    revision += 1;
    const snapshot = buildSnapshot();
    notify(snapshot);
    return snapshot;
  }

  return Object.freeze({
    addGarment,
    addAttachment,
    createPowerBit,
    combineSea,
    socketAttachment,
    getStatTotals,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Classic SWG Source Image Designer Studio, Stat Migration & Consent Session runtime.
// Pure browser ES module: zero Node built-in imports, zero DOM globals, zero PRNG,
// zero wall-clock fallbacks (injectable opts.clock / initialNowMs starting at 0).
//
// Wired canonical parity modules:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS, parseObjectMessage)
//   - lib/parity/ui-mediators.js     (SAFE_KEY_RE, SAFE_SLOT_RE)
//   - lib/parity/index.js            (PARITY_OBJECT_TAGS, parseParityObjectMessage)

import {
  OBJECT_TAGS,
  BASELINE_PACKAGE_IDS,
  parseObjectMessage,
} from './object-baselines.js';
import {
  SAFE_KEY_RE,
  SAFE_SLOT_RE,
} from './ui-mediators.js';
import {
  PARITY_OBJECT_TAGS,
  parseParityObjectMessage,
} from './index.js';

export const IMAGE_DESIGNER_CREO_TAG = OBJECT_TAGS.CREO;

export const IMAGE_DESIGNER_CUSTOMIZATION_SLOTS = Object.freeze([
  'hair',
  'skin',
  'makeup',
  'body',
  'height',
  'eye',
]);

export const IMAGE_DESIGNER_SLOT_DEFS = Object.freeze([
  Object.freeze({ id: 'hair', label: 'Hair Style', kind: 'style', integer: true, min: 0, max: 45, defaultValue: 0 }),
  Object.freeze({ id: 'skin', label: 'Skin Tone', kind: 'palette', integer: true, min: 0, max: 63, defaultValue: 8 }),
  Object.freeze({ id: 'makeup', label: 'Makeup / Markings', kind: 'style', integer: true, min: 0, max: 24, defaultValue: 0 }),
  Object.freeze({ id: 'body', label: 'Body Build', kind: 'morph', integer: true, min: 0, max: 100, defaultValue: 50 }),
  Object.freeze({ id: 'height', label: 'Height Scale', kind: 'height', integer: false, min: 0.7, max: 1.45, defaultValue: 1.0 }),
  Object.freeze({ id: 'eye', label: 'Eye Color', kind: 'palette', integer: true, min: 0, max: 31, defaultValue: 4 }),
]);

export const IMAGE_DESIGNER_STAT_KEYS = Object.freeze([
  'health',
  'strength',
  'constitution',
  'action',
  'quickness',
  'stamina',
  'mind',
  'focus',
  'willpower',
]);

export const IMAGE_DESIGNER_SESSION_PHASES = Object.freeze([
  'idle',
  'active',
  'completed',
  'cancelled',
  'timed_out',
]);

export const IMAGE_DESIGNER_LIMITS = Object.freeze({
  defaultPoolTotal: 4500,
  minPoolTotal: 900,
  maxPoolTotal: 45000,
  minStatValue: 100,
  maxStatValue: 1500,
  maxStatValueCap: 10000,
  minFee: 0,
  maxFee: 10_000_000,
  defaultClientCredits: 100_000,
  maxCredits: 1_000_000_000,
  defaultTimeoutMs: 120_000,
  minTimeoutMs: 1_000,
  maxTimeoutMs: 600_000,
  studioTentBonusPercent: 25,
  maxSubscribers: 64,
  maxHistoryEntries: 64,
  maxIdChars: 64,
  maxLabelChars: 64,
  maxReasonChars: 120,
  maxDepth: 6,
});

function slotSpec(supported, min, max, defaultValue) {
  return Object.freeze({ supported, min, max, defaultValue });
}

export const IMAGE_DESIGNER_SPECIES = Object.freeze({
  human: Object.freeze({
    id: 'human',
    label: 'Human',
    slots: Object.freeze({
      hair: slotSpec(true, 0, 45, 0),
      skin: slotSpec(true, 0, 63, 12),
      makeup: slotSpec(true, 0, 24, 0),
      body: slotSpec(true, 0, 100, 50),
      height: slotSpec(true, 0.8, 1.2, 1.0),
      eye: slotSpec(true, 0, 31, 4),
    }),
  }),
  twilek: Object.freeze({
    id: 'twilek',
    label: "Twi'lek",
    slots: Object.freeze({
      hair: slotSpec(true, 0, 12, 0),
      skin: slotSpec(true, 0, 47, 8),
      makeup: slotSpec(true, 0, 24, 0),
      body: slotSpec(true, 0, 100, 45),
      height: slotSpec(true, 0.82, 1.18, 1.0),
      eye: slotSpec(true, 0, 31, 6),
    }),
  }),
  wookiee: Object.freeze({
    id: 'wookiee',
    label: 'Wookiee',
    slots: Object.freeze({
      hair: slotSpec(true, 0, 30, 4),
      skin: slotSpec(true, 0, 31, 10),
      makeup: slotSpec(false, 0, 0, 0),
      body: slotSpec(true, 0, 100, 65),
      height: slotSpec(true, 1.15, 1.45, 1.3),
      eye: slotSpec(true, 0, 15, 2),
    }),
  }),
  zabrak: Object.freeze({
    id: 'zabrak',
    label: 'Zabrak',
    slots: Object.freeze({
      hair: slotSpec(true, 0, 24, 2),
      skin: slotSpec(true, 0, 47, 14),
      makeup: slotSpec(true, 0, 24, 4),
      body: slotSpec(true, 0, 100, 52),
      height: slotSpec(true, 0.82, 1.2, 1.02),
      eye: slotSpec(true, 0, 31, 5),
    }),
  }),
  trandoshan: Object.freeze({
    id: 'trandoshan',
    label: 'Trandoshan',
    slots: Object.freeze({
      hair: slotSpec(false, 0, 0, 0),
      skin: slotSpec(true, 0, 39, 10),
      makeup: slotSpec(true, 0, 12, 0),
      body: slotSpec(true, 0, 100, 60),
      height: slotSpec(true, 0.9, 1.3, 1.1),
      eye: slotSpec(true, 0, 23, 3),
    }),
  }),
  bothan: Object.freeze({
    id: 'bothan',
    label: 'Bothan',
    slots: Object.freeze({
      hair: slotSpec(true, 0, 28, 3),
      skin: slotSpec(true, 0, 35, 9),
      makeup: slotSpec(true, 0, 12, 0),
      body: slotSpec(true, 0, 100, 48),
      height: slotSpec(true, 0.78, 1.1, 0.94),
      eye: slotSpec(true, 0, 23, 4),
    }),
  }),
  mon_calamari: Object.freeze({
    id: 'mon_calamari',
    label: 'Mon Calamari',
    slots: Object.freeze({
      hair: slotSpec(false, 0, 0, 0),
      skin: slotSpec(true, 0, 31, 7),
      makeup: slotSpec(true, 0, 12, 0),
      body: slotSpec(true, 0, 100, 50),
      height: slotSpec(true, 0.82, 1.15, 0.98),
      eye: slotSpec(true, 0, 19, 1),
    }),
  }),
  rodian: Object.freeze({
    id: 'rodian',
    label: 'Rodian',
    slots: Object.freeze({
      hair: slotSpec(false, 0, 0, 0),
      skin: slotSpec(true, 0, 31, 5),
      makeup: slotSpec(true, 0, 16, 0),
      body: slotSpec(true, 0, 100, 46),
      height: slotSpec(true, 0.8, 1.12, 0.96),
      eye: slotSpec(true, 0, 15, 0),
    }),
  }),
  sullustan: Object.freeze({
    id: 'sullustan',
    label: 'Sullustan',
    slots: Object.freeze({
      hair: slotSpec(false, 0, 0, 0),
      skin: slotSpec(true, 0, 24, 6),
      makeup: slotSpec(true, 0, 12, 0),
      body: slotSpec(true, 0, 100, 48),
      height: slotSpec(true, 0.7, 0.95, 0.84),
      eye: slotSpec(true, 0, 15, 0),
    }),
  }),
  ithorian: Object.freeze({
    id: 'ithorian',
    label: 'Ithorian',
    slots: Object.freeze({
      hair: slotSpec(false, 0, 0, 0),
      skin: slotSpec(true, 0, 24, 8),
      makeup: slotSpec(true, 0, 8, 0),
      body: slotSpec(true, 0, 100, 55),
      height: slotSpec(true, 1.05, 1.38, 1.22),
      eye: slotSpec(true, 0, 15, 2),
    }),
  }),
});

export const IMAGE_DESIGNER_SPECIES_IDS = Object.freeze(Object.keys(IMAGE_DESIGNER_SPECIES));

const SLOT_DEF_MAP = new Map(IMAGE_DESIGNER_SLOT_DEFS.map((def) => [def.id, def]));
const STAT_KEY_SET = new Set(IMAGE_DESIGNER_STAT_KEYS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const PARITY_TAG_SET = new Set(PARITY_OBJECT_TAGS);

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(key.toLowerCase());
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(value, depth = 0) {
  if (value === null || typeof value !== 'object') return false;
  if (depth > IMAGE_DESIGNER_LIMITS.maxDepth) return true;
  const keys = Object.getOwnPropertyNames(value);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (isForbiddenKey(key)) return true;
    const child = value[key];
    if (child !== null && typeof child === 'object') {
      if (hasForbiddenOwnKey(child, depth + 1)) return true;
    }
  }
  return false;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function sanitizeText(input, maxLen = IMAGE_DESIGNER_LIMITS.maxLabelChars) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return '';
  }
  const raw = String(input);
  if (!raw) return '';
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeId(input, fallback) {
  if (input === undefined) return fallback;
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > IMAGE_DESIGNER_LIMITS.maxIdChars) return null;
  if (isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function roundHeight(value) {
  return Math.round(value * 1000) / 1000;
}

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, code, error, ...extra });
}

function ok(payload = {}) {
  return Object.freeze({ ok: true, ...payload });
}

function getSpeciesDef(speciesId) {
  if (typeof speciesId !== 'string') return null;
  const key = speciesId.trim().toLowerCase();
  if (!key || isForbiddenKey(key) || !SAFE_SLOT_RE.test(key)) return null;
  return Object.prototype.hasOwnProperty.call(IMAGE_DESIGNER_SPECIES, key)
    ? IMAGE_DESIGNER_SPECIES[key]
    : null;
}

function makeDefaultCustomization(speciesDef) {
  const out = {};
  for (let i = 0; i < IMAGE_DESIGNER_CUSTOMIZATION_SLOTS.length; i += 1) {
    const slot = IMAGE_DESIGNER_CUSTOMIZATION_SLOTS[i];
    out[slot] = speciesDef.slots[slot].defaultValue;
  }
  return out;
}

function makeDefaultStats(poolTotal) {
  const base = Math.floor(poolTotal / IMAGE_DESIGNER_STAT_KEYS.length);
  const remainder = poolTotal - base * IMAGE_DESIGNER_STAT_KEYS.length;
  const out = {};
  for (let i = 0; i < IMAGE_DESIGNER_STAT_KEYS.length; i += 1) {
    const stat = IMAGE_DESIGNER_STAT_KEYS[i];
    out[stat] = i === 0 ? base + remainder : base;
  }
  return out;
}

function sumStats(stats) {
  let total = 0;
  for (let i = 0; i < IMAGE_DESIGNER_STAT_KEYS.length; i += 1) {
    total += stats[IMAGE_DESIGNER_STAT_KEYS[i]];
  }
  return total;
}

function copyStats(stats) {
  const out = {};
  for (let i = 0; i < IMAGE_DESIGNER_STAT_KEYS.length; i += 1) {
    const stat = IMAGE_DESIGNER_STAT_KEYS[i];
    out[stat] = stats[stat];
  }
  return out;
}

function copyCustomization(custom) {
  const out = {};
  for (let i = 0; i < IMAGE_DESIGNER_CUSTOMIZATION_SLOTS.length; i += 1) {
    const slot = IMAGE_DESIGNER_CUSTOMIZATION_SLOTS[i];
    out[slot] = custom[slot];
  }
  return out;
}

function validateCustomizationValue(speciesDef, slot, rawValue) {
  if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
    return fail('invalid_value', 'Customization value must be a finite number.');
  }
  const spec = speciesDef.slots[slot];
  const def = SLOT_DEF_MAP.get(slot);
  if (!spec || !spec.supported) {
    return fail('slot_unsupported_for_species', `Slot "${slot}" is not supported for species "${speciesDef.id}".`, {
      slot,
      species: speciesDef.id,
    });
  }
  const value = def.integer ? rawValue : roundHeight(rawValue);
  if (def.integer && !Number.isInteger(rawValue)) {
    return fail('must_be_integer', `Slot "${slot}" requires an integer value.`, { slot });
  }
  if (value < spec.min || value > spec.max) {
    return fail('out_of_range', `Slot "${slot}" must be between ${spec.min} and ${spec.max}.`, {
      slot,
      species: speciesDef.id,
      min: spec.min,
      max: spec.max,
    });
  }
  return ok({ value });
}

function validateFullStats(candidate, poolTotal, minStatValue, maxStatValue) {
  for (let i = 0; i < IMAGE_DESIGNER_STAT_KEYS.length; i += 1) {
    const stat = IMAGE_DESIGNER_STAT_KEYS[i];
    const v = candidate[stat];
    if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v)) {
      return fail('invalid_stat_value', `Stat "${stat}" must be a finite integer.`, { stat });
    }
    if (v < minStatValue || v > maxStatValue) {
      return fail('stat_out_of_range', `Stat "${stat}" must be between ${minStatValue} and ${maxStatValue}.`, {
        stat,
        min: minStatValue,
        max: maxStatValue,
      });
    }
  }
  const actualTotal = sumStats(candidate);
  if (actualTotal !== poolTotal) {
    return fail(
      'pool_mismatch',
      `Allocated stat total (${actualTotal}) must equal pool total (${poolTotal}).`,
      {
        expectedTotal: poolTotal,
        actualTotal,
        delta: actualTotal - poolTotal,
      },
    );
  }
  return ok({ actualTotal });
}

export function parseImageDesignerCreoPacket(packet) {
  if (!(packet instanceof Uint8Array)) {
    return fail('invalid_packet', 'Packet must be a Uint8Array.');
  }
  if (!PARITY_TAG_SET.has(IMAGE_DESIGNER_CREO_TAG)) {
    return fail('creo_unavailable', 'CREO parity tag is not registered.');
  }
  try {
    const parsed = parseParityObjectMessage(packet) ?? parseObjectMessage(packet);
    if (!parsed) {
      return fail('unsupported_packet', 'Packet is not a supported CREO object message.');
    }
    if (parsed.wireTag !== IMAGE_DESIGNER_CREO_TAG) {
      return fail('unexpected_tag', `Expected CREO wire tag ${IMAGE_DESIGNER_CREO_TAG}, got ${parsed.wireTag}.`, {
        expectedTag: IMAGE_DESIGNER_CREO_TAG,
        receivedTag: parsed.wireTag,
      });
    }
    return ok({
      wireTag: parsed.wireTag,
      tagName: parsed.tagName ?? 'CREO',
      packageId: parsed.packageId,
      isSharedPackage: parsed.packageId === BASELINE_PACKAGE_IDS.SHARED || parsed.packageId === BASELINE_PACKAGE_IDS.SHARED_NP,
      message: deepFreeze(parsed),
    });
  } catch (err) {
    return fail('parse_error', err instanceof Error ? err.message : 'Failed to parse CREO packet.');
  }
}

export function createImageDesignerStudioRuntime(opts = {}) {
  const safeOpts = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};

  const externalClock = typeof safeOpts.clock === 'function' ? safeOpts.clock : null;
  let currentMs = Number.isFinite(safeOpts.initialNowMs) ? safeOpts.initialNowMs : 0;

  const minStatValue = Number.isInteger(safeOpts.minStatValue) && safeOpts.minStatValue >= 1
    ? safeOpts.minStatValue
    : IMAGE_DESIGNER_LIMITS.minStatValue;
  const maxStatValue = Number.isInteger(safeOpts.maxStatValue)
    && safeOpts.maxStatValue >= minStatValue
    && safeOpts.maxStatValue <= IMAGE_DESIGNER_LIMITS.maxStatValueCap
    ? safeOpts.maxStatValue
    : Math.max(minStatValue, IMAGE_DESIGNER_LIMITS.maxStatValue);

  const requestedPool = Number.isInteger(safeOpts.poolTotal)
    ? safeOpts.poolTotal
    : IMAGE_DESIGNER_LIMITS.defaultPoolTotal;
  const minFeasiblePool = minStatValue * IMAGE_DESIGNER_STAT_KEYS.length;
  const maxFeasiblePool = maxStatValue * IMAGE_DESIGNER_STAT_KEYS.length;
  const defaultPoolTotal = requestedPool >= minFeasiblePool && requestedPool <= maxFeasiblePool
    ? requestedPool
    : Math.max(minFeasiblePool, Math.min(maxFeasiblePool, IMAGE_DESIGNER_LIMITS.defaultPoolTotal));

  const maxHistoryEntries = Number.isInteger(safeOpts.maxHistoryEntries)
    && safeOpts.maxHistoryEntries >= 1
    && safeOpts.maxHistoryEntries <= 256
    ? safeOpts.maxHistoryEntries
    : IMAGE_DESIGNER_LIMITS.maxHistoryEntries;

  const maxSubscribers = Number.isInteger(safeOpts.maxSubscribers)
    && safeOpts.maxSubscribers >= 1
    && safeOpts.maxSubscribers <= 256
    ? safeOpts.maxSubscribers
    : IMAGE_DESIGNER_LIMITS.maxSubscribers;

  const bonusPercent = typeof safeOpts.studioTentBonusPercent === 'number'
    && Number.isFinite(safeOpts.studioTentBonusPercent)
    && safeOpts.studioTentBonusPercent >= 0
    && safeOpts.studioTentBonusPercent <= 100
    ? Math.trunc(safeOpts.studioTentBonusPercent)
    : IMAGE_DESIGNER_LIMITS.studioTentBonusPercent;

  const defaultSpecies = getSpeciesDef(safeOpts.species) ?? IMAGE_DESIGNER_SPECIES.human;

  let phase = 'idle';
  let revision = 0;
  let sessionSeq = 0;
  let session = null;
  let activeSpecies = defaultSpecies;
  let poolTotal = defaultPoolTotal;

  let baselineCustomization = makeDefaultCustomization(activeSpecies);
  let stagedCustomization = copyCustomization(baselineCustomization);
  let committedCustomization = copyCustomization(baselineCustomization);

  let baselineStats = makeDefaultStats(poolTotal);
  let stagedStats = copyStats(baselineStats);
  let committedStats = copyStats(baselineStats);

  let designerAccepted = false;
  let clientAccepted = false;
  let clientCredits = Number.isInteger(safeOpts.clientCredits)
    && safeOpts.clientCredits >= 0
    && safeOpts.clientCredits <= IMAGE_DESIGNER_LIMITS.maxCredits
    ? safeOpts.clientCredits
    : IMAGE_DESIGNER_LIMITS.defaultClientCredits;
  let offerFee = 0;
  let escrowCredits = 0;
  let lastPaidFee = 0;
  let lastBonusCredits = 0;
  let lastDesignerPayout = 0;
  let totalDesignerEarned = 0;
  let completedSessions = 0;

  let history = [];
  const subscribers = new Set();

  function advanceClock(explicitNow) {
    if (explicitNow !== undefined) {
      if (typeof explicitNow !== 'number' || !Number.isFinite(explicitNow)) {
        return { ok: false, clamped: false, nowMs: currentMs };
      }
      if (explicitNow < currentMs) {
        return { ok: true, clamped: true, nowMs: currentMs };
      }
      currentMs = explicitNow;
      return { ok: true, clamped: false, nowMs: currentMs };
    }
    if (externalClock) {
      const sample = externalClock();
      if (typeof sample === 'number' && Number.isFinite(sample) && sample > currentMs) {
        currentMs = sample;
      }
    }
    return { ok: true, clamped: false, nowMs: currentMs };
  }

  function pushHistory(type, detail = {}) {
    history.push(Object.freeze({
      seq: revision,
      atMs: currentMs,
      type,
      ...detail,
    }));
    if (history.length > maxHistoryEntries) {
      history.splice(0, history.length - maxHistoryEntries);
    }
  }

  function buildSnapshot() {
    const dirtySlots = [];
    const slotSpecs = {};
    for (let i = 0; i < IMAGE_DESIGNER_CUSTOMIZATION_SLOTS.length; i += 1) {
      const slot = IMAGE_DESIGNER_CUSTOMIZATION_SLOTS[i];
      if (stagedCustomization[slot] !== baselineCustomization[slot]) {
        dirtySlots.push(slot);
      }
      slotSpecs[slot] = activeSpecies.slots[slot];
    }

    const deltas = {};
    for (let i = 0; i < IMAGE_DESIGNER_STAT_KEYS.length; i += 1) {
      const stat = IMAGE_DESIGNER_STAT_KEYS[i];
      deltas[stat] = stagedStats[stat] - baselineStats[stat];
    }
    const allocatedTotal = sumStats(stagedStats);
    const inStudioTent = session ? session.inStudioTent : false;
    const projectedBonusCredits = inStudioTent
      ? Math.floor((offerFee * bonusPercent) / 100)
      : 0;
    const projectedDesignerPayout = offerFee + projectedBonusCredits;
    const remainingMs = phase === 'active' && session
      ? Math.max(0, session.expiresAtMs - currentMs)
      : 0;

    return deepFreeze({
      creoTag: IMAGE_DESIGNER_CREO_TAG,
      phase,
      revision,
      nowMs: currentMs,
      session: session ? {
        ...session,
        remainingMs,
      } : null,
      customization: {
        species: activeSpecies.id,
        speciesLabel: activeSpecies.label,
        baseline: copyCustomization(baselineCustomization),
        staged: copyCustomization(stagedCustomization),
        committed: copyCustomization(committedCustomization),
        slotSpecs,
        dirtySlots,
      },
      stats: {
        poolTotal,
        minStatValue,
        maxStatValue,
        baseline: copyStats(baselineStats),
        staged: copyStats(stagedStats),
        committed: copyStats(committedStats),
        deltas,
        allocatedTotal,
        conserved: allocatedTotal === poolTotal,
      },
      consent: {
        designerAccepted,
        clientAccepted,
        readyToComplete: phase === 'active' && designerAccepted && clientAccepted,
      },
      economy: {
        clientCredits,
        offerFee,
        escrowCredits,
        availableClientCredits: Math.max(0, clientCredits - escrowCredits),
        inStudioTent,
        studioTentBonusPercent: bonusPercent,
        projectedBonusCredits,
        projectedDesignerPayout,
        lastPaidFee,
        lastBonusCredits,
        lastDesignerPayout,
        totalDesignerEarned,
        completedSessions,
      },
      history: history.slice(),
      parity: {
        creoTag: IMAGE_DESIGNER_CREO_TAG,
        objectTagsCount: PARITY_OBJECT_TAGS.length,
        creoSupported: PARITY_TAG_SET.has(IMAGE_DESIGNER_CREO_TAG),
      },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Keep other subscribers deterministic and isolated.
      }
    }
  }

  function checkAndExpire() {
    if (phase !== 'active' || !session) return false;
    if (currentMs < session.expiresAtMs) return false;
    const refunded = escrowCredits;
    phase = 'timed_out';
    escrowCredits = 0;
    offerFee = 0;
    designerAccepted = false;
    clientAccepted = false;
    stagedCustomization = copyCustomization(committedCustomization);
    stagedStats = copyStats(committedStats);
    revision += 1;
    pushHistory('session_timed_out', { sessionId: session.sessionId, refundedCredits: refunded });
    notify();
    return true;
  }

  function clearApprovals() {
    designerAccepted = false;
    clientAccepted = false;
  }

  function startSession(params = {}) {
    advanceClock();
    if (phase === 'active') {
      return fail('session_already_active', 'An image designer session is already active.');
    }
    if (!isPlainObject(params)) {
      return fail('invalid_params', 'Session parameters must be a plain object.');
    }
    if (hasForbiddenOwnKey(params)) {
      return fail('forbidden_key', 'Prototype-polluting keys are not allowed.');
    }

    const designerId = sanitizeId(params.designerId, 'designer-1');
    const clientId = sanitizeId(params.clientId, 'client-1');
    if (!designerId || !clientId) {
      return fail('invalid_id', 'Designer and client IDs must be safe alphanumeric identifiers.');
    }

    const designerName = params.designerName !== undefined
      ? sanitizeText(params.designerName, IMAGE_DESIGNER_LIMITS.maxLabelChars)
      : 'Image Designer';
    const clientName = params.clientName !== undefined
      ? sanitizeText(params.clientName, IMAGE_DESIGNER_LIMITS.maxLabelChars)
      : 'Client';

    const speciesKey = params.species !== undefined ? params.species : activeSpecies.id;
    const nextSpecies = getSpeciesDef(speciesKey);
    if (!nextSpecies) {
      return fail('invalid_species', `Unknown species "${String(speciesKey)}".`);
    }

    const inStudioTent = Boolean(params.inStudioTent);

    let timeoutMs = IMAGE_DESIGNER_LIMITS.defaultTimeoutMs;
    if (params.timeoutMs !== undefined) {
      if (typeof params.timeoutMs !== 'number' || !Number.isFinite(params.timeoutMs) || params.timeoutMs <= 0) {
        return fail('invalid_timeout', 'timeoutMs must be a finite positive number.');
      }
      timeoutMs = Math.max(
        IMAGE_DESIGNER_LIMITS.minTimeoutMs,
        Math.min(IMAGE_DESIGNER_LIMITS.maxTimeoutMs, Math.trunc(params.timeoutMs)),
      );
    }

    let nextCredits = clientCredits;
    if (params.clientCredits !== undefined) {
      if (
        typeof params.clientCredits !== 'number'
        || !Number.isFinite(params.clientCredits)
        || !Number.isInteger(params.clientCredits)
        || params.clientCredits < 0
        || params.clientCredits > IMAGE_DESIGNER_LIMITS.maxCredits
      ) {
        return fail('invalid_credits', 'clientCredits must be a non-negative integer within limits.');
      }
      nextCredits = params.clientCredits;
    }

    let nextPool = poolTotal;
    if (params.poolTotal !== undefined) {
      if (
        typeof params.poolTotal !== 'number'
        || !Number.isFinite(params.poolTotal)
        || !Number.isInteger(params.poolTotal)
        || params.poolTotal < minFeasiblePool
        || params.poolTotal > maxFeasiblePool
      ) {
        return fail('invalid_pool_total', `poolTotal must be an integer between ${minFeasiblePool} and ${maxFeasiblePool}.`);
      }
      nextPool = params.poolTotal;
    }

    const nextBaseCustom = makeDefaultCustomization(nextSpecies);
    if (params.baseCustomization !== undefined) {
      if (!isPlainObject(params.baseCustomization) || hasForbiddenOwnKey(params.baseCustomization)) {
        return fail('invalid_customization', 'baseCustomization must be a safe plain object.');
      }
      const keys = Object.keys(params.baseCustomization);
      for (let i = 0; i < keys.length; i += 1) {
        const slot = keys[i];
        if (!SLOT_DEF_MAP.has(slot)) {
          return fail('invalid_slot', `Unknown customization slot "${slot}".`);
        }
        const check = validateCustomizationValue(nextSpecies, slot, params.baseCustomization[slot]);
        if (!check.ok) return check;
        nextBaseCustom[slot] = check.value;
      }
    }

    let nextBaseStats = makeDefaultStats(nextPool);
    if (params.baseStats !== undefined) {
      if (!isPlainObject(params.baseStats) || hasForbiddenOwnKey(params.baseStats)) {
        return fail('invalid_stats', 'baseStats must be a safe plain object.');
      }
      const statKeys = Object.keys(params.baseStats);
      for (let i = 0; i < statKeys.length; i += 1) {
        if (!STAT_KEY_SET.has(statKeys[i])) {
          return fail('unknown_stat', `Unknown stat key "${statKeys[i]}".`);
        }
      }
      const candidate = { ...nextBaseStats, ...params.baseStats };
      const check = validateFullStats(candidate, nextPool, minStatValue, maxStatValue);
      if (!check.ok) return check;
      nextBaseStats = copyStats(candidate);
    }

    sessionSeq += 1;
    activeSpecies = nextSpecies;
    poolTotal = nextPool;
    clientCredits = nextCredits;
    baselineCustomization = copyCustomization(nextBaseCustom);
    stagedCustomization = copyCustomization(nextBaseCustom);
    committedCustomization = copyCustomization(nextBaseCustom);
    baselineStats = copyStats(nextBaseStats);
    stagedStats = copyStats(nextBaseStats);
    committedStats = copyStats(nextBaseStats);
    offerFee = 0;
    escrowCredits = 0;
    clearApprovals();
    phase = 'active';
    session = {
      sessionId: `id-session-${sessionSeq}`,
      designerId,
      designerName: designerName || 'Image Designer',
      clientId,
      clientName: clientName || 'Client',
      species: nextSpecies.id,
      inStudioTent,
      startedAtMs: currentMs,
      expiresAtMs: currentMs + timeoutMs,
      timeoutMs,
      cancelReason: null,
    };

    revision += 1;
    pushHistory('session_started', {
      sessionId: session.sessionId,
      species: nextSpecies.id,
      inStudioTent,
      timeoutMs,
    });
    notify();
    return ok({ sessionId: session.sessionId, phase, expiresAtMs: session.expiresAtMs });
  }

  function setCustomizationSlot(slot, value) {
    advanceClock();
    if (checkAndExpire()) {
      return fail('session_timed_out', 'Image designer session has timed out.');
    }
    if (phase !== 'active') {
      return fail('no_active_session', 'Start a session before editing customization slots.');
    }
    if (typeof slot !== 'string' || isForbiddenKey(slot) || !SAFE_SLOT_RE.test(slot)) {
      return fail('invalid_slot', 'Customization slot key is invalid.');
    }
    const normalizedSlot = slot.trim().toLowerCase();
    if (!SLOT_DEF_MAP.has(normalizedSlot)) {
      return fail('invalid_slot', `Unknown customization slot "${normalizedSlot}".`);
    }

    const check = validateCustomizationValue(activeSpecies, normalizedSlot, value);
    if (!check.ok) return check;

    stagedCustomization[normalizedSlot] = check.value;
    clearApprovals();
    revision += 1;
    pushHistory('customization_updated', { slot: normalizedSlot, value: check.value });
    notify();
    return ok({ slot: normalizedSlot, value: check.value, consentReset: true });
  }

  function setStatAllocation(nextStats) {
    advanceClock();
    if (checkAndExpire()) {
      return fail('session_timed_out', 'Image designer session has timed out.');
    }
    if (phase !== 'active') {
      return fail('no_active_session', 'Start a session before migrating stats.');
    }
    if (!isPlainObject(nextStats)) {
      return fail('invalid_stats', 'Stat allocation must be a plain object.');
    }
    if (hasForbiddenOwnKey(nextStats)) {
      return fail('forbidden_key', 'Prototype-polluting keys are not allowed.');
    }

    const providedKeys = Object.keys(nextStats);
    for (let i = 0; i < providedKeys.length; i += 1) {
      const k = providedKeys[i];
      if (!STAT_KEY_SET.has(k)) {
        return fail('unknown_stat', `Unknown stat key "${k}".`);
      }
    }

    const candidate = copyStats(stagedStats);
    for (let i = 0; i < providedKeys.length; i += 1) {
      const k = providedKeys[i];
      candidate[k] = nextStats[k];
    }

    const check = validateFullStats(candidate, poolTotal, minStatValue, maxStatValue);
    if (!check.ok) return check;

    stagedStats = copyStats(candidate);
    clearApprovals();
    revision += 1;
    pushHistory('stats_updated', { allocatedTotal: check.actualTotal });
    notify();
    return ok({ stats: Object.freeze(copyStats(stagedStats)), allocatedTotal: check.actualTotal, consentReset: true });
  }

  function setOfferFee(fee) {
    advanceClock();
    if (checkAndExpire()) {
      return fail('session_timed_out', 'Image designer session has timed out.');
    }
    if (phase !== 'active') {
      return fail('no_active_session', 'Start a session before setting an offer fee.');
    }
    if (typeof fee !== 'number' || !Number.isFinite(fee) || !Number.isInteger(fee)) {
      return fail('invalid_fee', 'Offer fee must be a finite integer.');
    }
    if (fee < IMAGE_DESIGNER_LIMITS.minFee || fee > IMAGE_DESIGNER_LIMITS.maxFee) {
      return fail('fee_out_of_range', `Offer fee must be between ${IMAGE_DESIGNER_LIMITS.minFee} and ${IMAGE_DESIGNER_LIMITS.maxFee}.`);
    }
    if (fee > clientCredits) {
      return fail('insufficient_credits', 'Client does not have enough credits to escrow this fee.', {
        required: fee,
        available: clientCredits,
      });
    }

    offerFee = fee;
    escrowCredits = fee;
    clearApprovals();
    revision += 1;
    const bonusCredits = session.inStudioTent ? Math.floor((offerFee * bonusPercent) / 100) : 0;
    pushHistory('fee_offered', { offerFee, escrowCredits, projectedBonusCredits: bonusCredits });
    notify();
    return ok({
      offerFee,
      escrowCredits,
      projectedBonusCredits: bonusCredits,
      projectedDesignerPayout: offerFee + bonusCredits,
      consentReset: true,
    });
  }

  function acceptDesigner() {
    advanceClock();
    if (checkAndExpire()) {
      return fail('session_timed_out', 'Image designer session has timed out.');
    }
    if (phase !== 'active') {
      return fail('no_active_session', 'No active session to accept.');
    }
    designerAccepted = true;
    revision += 1;
    pushHistory('designer_accepted', { sessionId: session.sessionId });
    notify();
    return ok({
      designerAccepted,
      clientAccepted,
      readyToComplete: designerAccepted && clientAccepted,
    });
  }

  function acceptClient() {
    advanceClock();
    if (checkAndExpire()) {
      return fail('session_timed_out', 'Image designer session has timed out.');
    }
    if (phase !== 'active') {
      return fail('no_active_session', 'No active session to accept.');
    }
    clientAccepted = true;
    revision += 1;
    pushHistory('client_accepted', { sessionId: session.sessionId });
    notify();
    return ok({
      designerAccepted,
      clientAccepted,
      readyToComplete: designerAccepted && clientAccepted,
    });
  }

  function cancelSession(reason = 'cancelled') {
    advanceClock();
    if (checkAndExpire()) {
      return fail('session_timed_out', 'Image designer session has already timed out.');
    }
    if (phase !== 'active') {
      return fail('no_active_session', 'No active session to cancel.');
    }
    const cleanReason = sanitizeText(reason, IMAGE_DESIGNER_LIMITS.maxReasonChars) || 'cancelled';
    const refundedCredits = escrowCredits;
    phase = 'cancelled';
    session = {
      ...session,
      cancelReason: cleanReason,
    };
    escrowCredits = 0;
    offerFee = 0;
    clearApprovals();
    stagedCustomization = copyCustomization(committedCustomization);
    stagedStats = copyStats(committedStats);
    revision += 1;
    pushHistory('session_cancelled', { sessionId: session.sessionId, reason: cleanReason, refundedCredits });
    notify();
    return ok({ phase, reason: cleanReason, refundedCredits });
  }

  function completeSession() {
    advanceClock();
    if (checkAndExpire()) {
      return fail('session_timed_out', 'Image designer session has timed out.');
    }
    if (phase !== 'active') {
      return fail('no_active_session', 'No active session to complete.');
    }
    if (!designerAccepted || !clientAccepted) {
      return fail('consent_required', 'Both designer and client must accept before completing.', {
        designerAccepted,
        clientAccepted,
      });
    }
    const statCheck = validateFullStats(stagedStats, poolTotal, minStatValue, maxStatValue);
    if (!statCheck.ok) return statCheck;

    if (escrowCredits > clientCredits) {
      return fail('insufficient_credits', 'Escrowed fee exceeds client balance.');
    }

    const paidFee = escrowCredits;
    const bonusCredits = session.inStudioTent
      ? Math.floor((paidFee * bonusPercent) / 100)
      : 0;
    const designerPayout = paidFee + bonusCredits;

    clientCredits -= paidFee;
    escrowCredits = 0;
    offerFee = 0;
    lastPaidFee = paidFee;
    lastBonusCredits = bonusCredits;
    lastDesignerPayout = designerPayout;
    totalDesignerEarned += designerPayout;
    completedSessions += 1;

    committedCustomization = copyCustomization(stagedCustomization);
    baselineCustomization = copyCustomization(stagedCustomization);
    committedStats = copyStats(stagedStats);
    baselineStats = copyStats(stagedStats);

    clearApprovals();
    phase = 'completed';
    revision += 1;
    pushHistory('session_completed', {
      sessionId: session.sessionId,
      paidFee,
      bonusCredits,
      designerPayout,
    });
    notify();
    return ok({
      phase,
      paidFee,
      bonusCredits,
      designerPayout,
      clientCredits,
      inStudioTent: session.inStudioTent,
    });
  }

  function tick(nowMs) {
    const step = advanceClock(nowMs);
    if (!step.ok) {
      return fail('invalid_time', 'tick(nowMs) requires a finite number.');
    }
    const timedOut = checkAndExpire();
    const remainingMs = phase === 'active' && session
      ? Math.max(0, session.expiresAtMs - currentMs)
      : 0;
    return ok({
      nowMs: currentMs,
      clamped: step.clamped,
      timedOut,
      phase,
      remainingMs,
    });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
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

  function reset() {
    advanceClock();
    phase = 'idle';
    session = null;
    activeSpecies = defaultSpecies;
    poolTotal = defaultPoolTotal;
    baselineCustomization = makeDefaultCustomization(activeSpecies);
    stagedCustomization = copyCustomization(baselineCustomization);
    committedCustomization = copyCustomization(baselineCustomization);
    baselineStats = makeDefaultStats(poolTotal);
    stagedStats = copyStats(baselineStats);
    committedStats = copyStats(baselineStats);
    clearApprovals();
    clientCredits = Number.isInteger(safeOpts.clientCredits)
      && safeOpts.clientCredits >= 0
      && safeOpts.clientCredits <= IMAGE_DESIGNER_LIMITS.maxCredits
      ? safeOpts.clientCredits
      : IMAGE_DESIGNER_LIMITS.defaultClientCredits;
    offerFee = 0;
    escrowCredits = 0;
    lastPaidFee = 0;
    lastBonusCredits = 0;
    lastDesignerPayout = 0;
    totalDesignerEarned = 0;
    completedSessions = 0;
    history = [];
    revision += 1;
    notify();
    return ok({ phase, revision, nowMs: currentMs });
  }

  return Object.freeze({
    startSession,
    setCustomizationSlot,
    setStatAllocation,
    setOfferFee,
    acceptDesigner,
    acceptClient,
    cancelSession,
    completeSession,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

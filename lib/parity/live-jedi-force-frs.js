// Live Force Progression, Jedi Visibility & FRS Rank Tracker runtime.
// Wired directly to canonical lib/parity/ exports:
//   - ui-mediators.js        (SAFE_KEY_RE)
//   - object-baselines.js    (OBJECT_TAGS.PLAY)
//   - controller-messages.js (CM_CODES Jedi/Force codes 500..578)
//   - controller-wave2.js    (CONTROLLER_WAVE2_CODES.CM_missionListResponse)
//   - controller-wave7.js    (CONTROLLER_WAVE7_CODES.CM_forceActivateQuest)
//   - index.js               (parseParityMessage, parseParityObjectMessage,
//                             parseParityControllerPayload)
//
// Pure, zero-host-path ESM using standard Uint8Array/DataView/TextDecoder only.
// Deterministic with injectable opts.clock / opts.initialNowMs / tick(nowMs).

import { opcode } from '../login.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { OBJECT_TAGS } from './object-baselines.js';
import { CM_CODES } from './controller-messages.js';
import { CONTROLLER_WAVE2_CODES } from './controller-wave2.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SAFE_HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: false });

export const JEDI_CM_CODES = Object.freeze({
  CM_setForcePower: CM_CODES.CM_setForcePower,
  CM_setMaxForcePower: CM_CODES.CM_setMaxForcePower,
  CM_addJedi: CM_CODES.CM_addJedi,
  CM_removeJedi: CM_CODES.CM_removeJedi,
  CM_updateJedi: CM_CODES.CM_updateJedi,
  CM_requestJediBounty: CM_CODES.CM_requestJediBounty,
  CM_removeJediBounty: CM_CODES.CM_removeJediBounty,
  CM_setForceRegenRate: CM_CODES.CM_setForceRegenRate,
  CM_updateJediLocation: CM_CODES.CM_updateJediLocation,
  CM_setJediOffline: CM_CODES.CM_setJediOffline,
  CM_updateJediBounties: CM_CODES.CM_updateJediBounties,
  CM_setJediState: CM_CODES.CM_setJediState,
  CM_updateJediState: CM_CODES.CM_updateJediState,
  CM_updateJediSpentJediSkillPoints: CM_CODES.CM_updateJediSpentJediSkillPoints,
  CM_removeAllJediBounties: CM_CODES.CM_removeAllJediBounties,
  CM_updateJediFaction: CM_CODES.CM_updateJediFaction,
  CM_missionListResponse: CONTROLLER_WAVE2_CODES.CM_missionListResponse,
  CM_forceActivateQuest: CONTROLLER_WAVE7_CODES.CM_forceActivateQuest,
});

export const SWG_JEDI_FORCE_DEFAULTS = Object.freeze({
  maxForcePower: 1000,
  defaultForcePower: 1000,
  maxForcePowerCap: 100_000,
  defaultForceRegenPerSec: 25,
  maxForceRegenPerSec: 10_000,
  maxVisibility: 3000,
  visibilityBountyThreshold: 1500,
  visibilityElevatedThreshold: 750,
  visibilityDecayPerSec: 0,
  maxVisibilityDecayPerSec: 500,
  minAlignment: -10_000,
  maxAlignment: 10_000,
  lightAlignmentThreshold: 1000,
  darkAlignmentThreshold: -1000,
  minFrsRank: 0,
  maxFrsRank: 11,
  maxFrsXp: 10_000_000,
  maxCouncilMembers: 64,
  maxBountyListings: 64,
  maxPowerCrystals: 16,
  maxAlerts: 32,
  maxSubscribers: 64,
  maxTextLength: 96,
  maxPacketBytes: 65_536,
});

export const ALIGNMENT_TYPES = Object.freeze(['neutral', 'light', 'dark']);

export const FRS_RANK_THRESHOLDS = Object.freeze([
  Object.freeze({ rank: 0, minXp: 0, lightTitle: 'Unranked Initiate', darkTitle: 'Unranked Acolyte', maxSeats: 0 }),
  Object.freeze({ rank: 1, minXp: 1000, lightTitle: 'Padawan', darkTitle: 'Apprentice', maxSeats: 12 }),
  Object.freeze({ rank: 2, minXp: 2500, lightTitle: 'Jedi Sentinel', darkTitle: 'Dark Marauder', maxSeats: 10 }),
  Object.freeze({ rank: 3, minXp: 5000, lightTitle: 'Jedi Guardian', darkTitle: 'Dark Enforcer', maxSeats: 8 }),
  Object.freeze({ rank: 4, minXp: 8500, lightTitle: 'Jedi Consular', darkTitle: 'Dark Templar', maxSeats: 6 }),
  Object.freeze({ rank: 5, minXp: 13_000, lightTitle: 'Jedi Knight', darkTitle: 'Dark Assassin', maxSeats: 5 }),
  Object.freeze({ rank: 6, minXp: 19_000, lightTitle: 'Jedi Watchman', darkTitle: 'Dark Reaver', maxSeats: 4 }),
  Object.freeze({ rank: 7, minXp: 26_500, lightTitle: 'Jedi Warden', darkTitle: 'Dark Executioner', maxSeats: 3 }),
  Object.freeze({ rank: 8, minXp: 36_000, lightTitle: 'Jedi High Knight', darkTitle: 'Dark Overseer', maxSeats: 3 }),
  Object.freeze({ rank: 9, minXp: 48_000, lightTitle: 'Jedi Elder', darkTitle: 'Dark High Inquisitor', maxSeats: 2 }),
  Object.freeze({ rank: 10, minXp: 64_000, lightTitle: 'Council Member', darkTitle: 'Shadow Councilor', maxSeats: 2 }),
  Object.freeze({ rank: 11, minXp: 85_000, lightTitle: 'Jedi Master', darkTitle: 'Dark Lord', maxSeats: 1 }),
]);

export const SABER_COLOR_CRYSTALS = Object.freeze([
  Object.freeze({ id: 'blue', label: 'Sapphire Blue', hex: '#3b82f6', alignmentBias: 'light' }),
  Object.freeze({ id: 'green', label: 'Emerald Green', hex: '#22c55e', alignmentBias: 'light' }),
  Object.freeze({ id: 'cyan', label: 'Corellian Cyan', hex: '#06b6d4', alignmentBias: 'light' }),
  Object.freeze({ id: 'yellow', label: 'Sentinel Gold', hex: '#eab308', alignmentBias: 'neutral' }),
  Object.freeze({ id: 'purple', label: 'Amethyst Purple', hex: '#a855f7', alignmentBias: 'neutral' }),
  Object.freeze({ id: 'orange', label: 'Amber Orange', hex: '#f97316', alignmentBias: 'dark' }),
  Object.freeze({ id: 'red', label: 'Crimson Red', hex: '#ef4444', alignmentBias: 'dark' }),
  Object.freeze({ id: 'white', label: 'Classic Silver', hex: '#e2e8f0', alignmentBias: 'neutral' }),
]);

const CRYSTAL_BY_ID = new Map(SABER_COLOR_CRYSTALS.map((c) => [c.id, c]));

function isSafeKey(value) {
  if (typeof value !== 'string') return false;
  if (FORBIDDEN_KEYS.has(value)) return false;
  return SAFE_KEY_RE.test(value);
}

function normalizeIdKey(value) {
  if (typeof value === 'bigint') {
    return value >= 0n ? value.toString() : null;
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
      ? String(value)
      : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || FORBIDDEN_KEYS.has(trimmed)) return null;
    if (!SAFE_KEY_RE.test(trimmed)) return null;
    return trimmed;
  }
  return null;
}

function sanitizeText(value, maxLength = SWG_JEDI_FORCE_DEFAULTS.maxTextLength) {
  if (typeof value !== 'string') {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'bigint') return value.toString();
    return '';
  }
  const cleaned = value
    .toWellFormed()
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cap = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : SWG_JEDI_FORCE_DEFAULTS.maxTextLength;
  return cleaned.length > cap ? cleaned.slice(0, cap) : cleaned;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function toFiniteNumber(value) {
  if (typeof value !== 'number') return null;
  return Number.isFinite(value) ? value : null;
}

function toBoundedInt(value, fallback, min, max) {
  const n = toFiniteNumber(value);
  if (n === null) return fallback;
  return clamp(Math.trunc(n), min, max);
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (FORBIDDEN_KEYS.has(k)) continue;
    deepFreeze(value[k], seen);
  }
  return Object.freeze(value);
}

function hasUnsafeOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function getSafeProp(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (FORBIDDEN_KEYS.has(key)) return undefined;
  if (!Object.hasOwn(obj, key)) return undefined;
  return obj[key];
}

function readU16LE(view, pos) {
  return view.getUint16(pos, true);
}

function readU32LE(view, pos) {
  return view.getUint32(pos, true);
}

function readI32LE(view, pos) {
  return view.getInt32(pos, true);
}

function readF32LE(view, pos) {
  return view.getFloat32(pos, true);
}

function readId64LE(view, pos) {
  return view.getBigUint64(pos, true).toString();
}

function readAsciiString(bytes, view, pos) {
  if (pos + 2 > bytes.byteLength) return null;
  const len = readU16LE(view, pos);
  const start = pos + 2;
  if (start + len > bytes.byteLength) return null;
  return {
    value: UTF8_DECODER.decode(bytes.subarray(start, start + len)),
    nextPos: start + len,
  };
}

function isDetachedUint8Array(bytes) {
  if (!(bytes instanceof Uint8Array)) return true;
  try {
    return Boolean(bytes.buffer?.detached);
  } catch {
    return true;
  }
}

export function classifyAlignment(alignment, {
  lightThreshold = SWG_JEDI_FORCE_DEFAULTS.lightAlignmentThreshold,
  darkThreshold = SWG_JEDI_FORCE_DEFAULTS.darkAlignmentThreshold,
} = {}) {
  if (typeof alignment === 'string') {
    const lower = alignment.trim().toLowerCase();
    if (lower === 'light' || lower === 'jedi' || lower === 'lightside') {
      return Object.freeze({ type: 'light', value: lightThreshold });
    }
    if (lower === 'dark' || lower === 'sith' || lower === 'darkside') {
      return Object.freeze({ type: 'dark', value: darkThreshold });
    }
    if (lower === 'neutral' || lower === 'none') {
      return Object.freeze({ type: 'neutral', value: 0 });
    }
    return null;
  }
  const num = toFiniteNumber(alignment);
  if (num === null) return null;
  const clamped = clamp(
    num,
    SWG_JEDI_FORCE_DEFAULTS.minAlignment,
    SWG_JEDI_FORCE_DEFAULTS.maxAlignment,
  );
  if (clamped >= lightThreshold) {
    return Object.freeze({ type: 'light', value: clamped });
  }
  if (clamped <= darkThreshold) {
    return Object.freeze({ type: 'dark', value: clamped });
  }
  return Object.freeze({ type: 'neutral', value: clamped });
}

export function getFrsRankForXp(xp, alignmentType = 'neutral') {
  const safeXp = toFiniteNumber(xp);
  const value = safeXp === null ? 0 : clamp(Math.floor(safeXp), 0, SWG_JEDI_FORCE_DEFAULTS.maxFrsXp);
  let current = FRS_RANK_THRESHOLDS[0];
  let next = FRS_RANK_THRESHOLDS[1] ?? null;

  for (let i = 0; i < FRS_RANK_THRESHOLDS.length; i += 1) {
    const entry = FRS_RANK_THRESHOLDS[i];
    if (value >= entry.minXp) {
      current = entry;
      next = FRS_RANK_THRESHOLDS[i + 1] ?? null;
    } else {
      break;
    }
  }

  const title = alignmentType === 'dark'
    ? current.darkTitle
    : alignmentType === 'light'
      ? current.lightTitle
      : `${current.lightTitle} / ${current.darkTitle}`;

  const span = next ? Math.max(1, next.minXp - current.minXp) : 1;
  const progressIntoRank = next ? clamp(value - current.minXp, 0, span) : span;
  const progressRatio = next ? clamp(progressIntoRank / span, 0, 1) : 1;

  return Object.freeze({
    xp: value,
    rank: current.rank,
    title,
    lightTitle: current.lightTitle,
    darkTitle: current.darkTitle,
    currentMinXp: current.minXp,
    nextRank: next ? next.rank : null,
    nextRankMinXp: next ? next.minXp : null,
    xpToNextRank: next ? Math.max(0, next.minXp - value) : 0,
    progressRatio,
    progressPercent: Math.round(progressRatio * 100),
    maxRank: current.rank === SWG_JEDI_FORCE_DEFAULTS.maxFrsRank,
  });
}

function getVisibilityAlertLevel(visibility, elevatedThreshold, bountyThreshold) {
  if (visibility >= bountyThreshold) return 'hunted';
  if (visibility >= elevatedThreshold) return 'elevated';
  return 'hidden';
}

function normalizeLightsaber(input, fallback = null) {
  const base = fallback ?? {
    activeCrystalId: 'blue',
    colorName: 'Sapphire Blue',
    colorHex: '#3b82f6',
    bladeType: 'single',
    damageMin: 180,
    damageMax: 340,
    forceCostMod: 0,
    tuned: true,
    powerCrystals: [],
    updatedAtMs: 0,
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ...base, powerCrystals: [...base.powerCrystals] };
  }
  const crystalRaw = getSafeProp(input, 'activeCrystalId') ?? getSafeProp(input, 'crystalId') ?? getSafeProp(input, 'color');
  let activeCrystalId = base.activeCrystalId;
  let colorName = base.colorName;
  let colorHex = base.colorHex;

  if (typeof crystalRaw === 'string') {
    const key = crystalRaw.trim().toLowerCase();
    if (key && !FORBIDDEN_KEYS.has(key) && SAFE_KEY_RE.test(key)) {
      const preset = CRYSTAL_BY_ID.get(key);
      activeCrystalId = key;
      if (preset) {
        colorName = preset.label;
        colorHex = preset.hex;
      } else {
        colorName = sanitizeText(crystalRaw, 40) || base.colorName;
      }
    }
  }

  const customName = getSafeProp(input, 'colorName');
  if (typeof customName === 'string') {
    const clean = sanitizeText(customName, 40);
    if (clean) colorName = clean;
  }

  const customHex = getSafeProp(input, 'colorHex');
  if (typeof customHex === 'string' && SAFE_HEX_COLOR_RE.test(customHex.trim())) {
    colorHex = customHex.trim().toLowerCase();
  }

  const bladeRaw = getSafeProp(input, 'bladeType');
  const bladeType = (bladeRaw === 'single' || bladeRaw === 'double' || bladeRaw === 'polearm' || bladeRaw === 'two_handed')
    ? bladeRaw
    : base.bladeType;

  const damageMin = toBoundedInt(getSafeProp(input, 'damageMin'), base.damageMin, 0, 10_000);
  const damageMaxRaw = toBoundedInt(getSafeProp(input, 'damageMax'), base.damageMax, 0, 20_000);
  const damageMax = Math.max(damageMin, damageMaxRaw);
  const forceCostMod = toBoundedInt(getSafeProp(input, 'forceCostMod'), base.forceCostMod, -100, 100);
  const tunedVal = getSafeProp(input, 'tuned');
  const tuned = typeof tunedVal === 'boolean' ? tunedVal : base.tuned;

  const powerRaw = getSafeProp(input, 'powerCrystals');
  let powerCrystals = [...base.powerCrystals];
  if (Array.isArray(powerRaw)) {
    const next = [];
    for (let i = 0; i < powerRaw.length && next.length < SWG_JEDI_FORCE_DEFAULTS.maxPowerCrystals; i += 1) {
      if (!Object.hasOwn(powerRaw, i)) continue;
      const entry = powerRaw[i];
      if (typeof entry === 'string') {
        const clean = sanitizeText(entry, 48);
        if (clean) next.push(clean);
      } else if (entry && typeof entry === 'object') {
        const id = normalizeIdKey(getSafeProp(entry, 'id'));
        const name = sanitizeText(getSafeProp(entry, 'name') ?? id ?? '', 48);
        if (name) next.push(name);
      }
    }
    powerCrystals = next;
  }

  return {
    activeCrystalId,
    colorName,
    colorHex,
    bladeType,
    damageMin,
    damageMax,
    forceCostMod,
    tuned,
    powerCrystals,
    updatedAtMs: toFiniteNumber(getSafeProp(input, 'updatedAtMs')) ?? base.updatedAtMs,
  };
}

function defaultResult(ok, reason = null, extra = null) {
  const payload = extra && typeof extra === 'object' ? { ok, reason, ...extra } : { ok, reason };
  return Object.freeze(payload);
}

export function createJediForceFrsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};

  const maxForcePowerCap = toBoundedInt(
    getSafeProp(options, 'maxForcePowerCap'),
    SWG_JEDI_FORCE_DEFAULTS.maxForcePowerCap,
    1,
    1_000_000,
  );
  const maxVisibility = toBoundedInt(
    getSafeProp(options, 'maxVisibility'),
    SWG_JEDI_FORCE_DEFAULTS.maxVisibility,
    1,
    100_000,
  );
  const visibilityThreshold = toBoundedInt(
    getSafeProp(options, 'visibilityThreshold') ?? getSafeProp(options, 'visibilityBountyThreshold'),
    Math.min(SWG_JEDI_FORCE_DEFAULTS.visibilityBountyThreshold, maxVisibility),
    1,
    maxVisibility,
  );
  const visibilityElevatedThreshold = toBoundedInt(
    getSafeProp(options, 'visibilityElevatedThreshold'),
    Math.min(Math.floor(visibilityThreshold * 0.5), visibilityThreshold),
    0,
    visibilityThreshold,
  );
  const lightAlignmentThreshold = toBoundedInt(
    getSafeProp(options, 'lightAlignmentThreshold'),
    SWG_JEDI_FORCE_DEFAULTS.lightAlignmentThreshold,
    1,
    SWG_JEDI_FORCE_DEFAULTS.maxAlignment,
  );
  const darkAlignmentThreshold = toBoundedInt(
    getSafeProp(options, 'darkAlignmentThreshold'),
    SWG_JEDI_FORCE_DEFAULTS.darkAlignmentThreshold,
    SWG_JEDI_FORCE_DEFAULTS.minAlignment,
    -1,
  );
  const maxCouncilMembers = toBoundedInt(
    getSafeProp(options, 'maxCouncilMembers'),
    SWG_JEDI_FORCE_DEFAULTS.maxCouncilMembers,
    1,
    256,
  );
  const maxBountyListings = toBoundedInt(
    getSafeProp(options, 'maxBountyListings'),
    SWG_JEDI_FORCE_DEFAULTS.maxBountyListings,
    1,
    256,
  );
  const maxAlerts = toBoundedInt(
    getSafeProp(options, 'maxAlerts'),
    SWG_JEDI_FORCE_DEFAULTS.maxAlerts,
    1,
    128,
  );
  const maxSubscribers = toBoundedInt(
    getSafeProp(options, 'maxSubscribers'),
    SWG_JEDI_FORCE_DEFAULTS.maxSubscribers,
    1,
    256,
  );

  const clockFn = typeof getSafeProp(options, 'clock') === 'function'
    ? getSafeProp(options, 'clock')
    : null;

  function readInitialClock() {
    const explicit = toFiniteNumber(getSafeProp(options, 'initialNowMs'))
      ?? toFiniteNumber(getSafeProp(options, 'nowMs'));
    if (explicit !== null) return explicit;
    if (clockFn) {
      const val = toFiniteNumber(clockFn());
      if (val !== null) return val;
    }
    return 0;
  }

  function readNow(explicitNowMs) {
    const explicit = toFiniteNumber(explicitNowMs);
    if (explicit !== null) return explicit;
    if (clockFn) {
      const val = toFiniteNumber(clockFn());
      if (val !== null) return val;
    }
    return state.nowMs;
  }

  const subscribers = new Set();

  let state = createInitialState();

  function createInitialState() {
    const nowMs = readInitialClock();
    const initialMax = clamp(
      toFiniteNumber(getSafeProp(options, 'maxForcePower')) ?? SWG_JEDI_FORCE_DEFAULTS.maxForcePower,
      1,
      maxForcePowerCap,
    );
    const initialCur = clamp(
      toFiniteNumber(getSafeProp(options, 'forcePower')) ?? Math.min(SWG_JEDI_FORCE_DEFAULTS.defaultForcePower, initialMax),
      0,
      initialMax,
    );
    const initialRegen = clamp(
      toFiniteNumber(getSafeProp(options, 'forceRegenPerSec')) ?? SWG_JEDI_FORCE_DEFAULTS.defaultForceRegenPerSec,
      0,
      SWG_JEDI_FORCE_DEFAULTS.maxForceRegenPerSec,
    );
    const initialVisibility = clamp(
      toFiniteNumber(getSafeProp(options, 'visibility')) ?? 0,
      0,
      maxVisibility,
    );
    const initialDecay = clamp(
      toFiniteNumber(getSafeProp(options, 'visibilityDecayPerSec')) ?? SWG_JEDI_FORCE_DEFAULTS.visibilityDecayPerSec,
      0,
      SWG_JEDI_FORCE_DEFAULTS.maxVisibilityDecayPerSec,
    );
    const initialAlign = classifyAlignment(getSafeProp(options, 'alignment') ?? 'neutral', {
      lightThreshold: lightAlignmentThreshold,
      darkThreshold: darkAlignmentThreshold,
    }) ?? { type: 'neutral', value: 0 };
    const initialFrsXp = clamp(
      Math.floor(toFiniteNumber(getSafeProp(options, 'frsXp')) ?? 0),
      0,
      SWG_JEDI_FORCE_DEFAULTS.maxFrsXp,
    );
    const initialRank = getFrsRankForXp(initialFrsXp, initialAlign.type).rank;
    const playerId = normalizeIdKey(getSafeProp(options, 'playerId'));

    return {
      nowMs,
      playerId,
      forcePower: initialCur,
      maxForcePower: initialMax,
      forceRegenPerSec: initialRegen,
      visibility: initialVisibility,
      maxVisibility,
      visibilityThreshold,
      visibilityElevatedThreshold,
      visibilityDecayPerSec: initialDecay,
      lastAlertLevel: getVisibilityAlertLevel(initialVisibility, visibilityElevatedThreshold, visibilityThreshold),
      alignmentValue: initialAlign.value,
      alignmentType: initialAlign.type,
      frsXp: initialFrsXp,
      lastFrsRank: initialRank,
      jediState: toBoundedInt(getSafeProp(options, 'jediState'), 0, 0, 0x7fffffff),
      spentJediSkillPoints: toBoundedInt(getSafeProp(options, 'spentJediSkillPoints'), 0, 0, 1000),
      faction: sanitizeText(getSafeProp(options, 'faction') ?? 'neutral', 32) || 'neutral',
      bountyTerminalActive: initialVisibility >= visibilityThreshold,
      playMeta: {
        skillTemplate: '',
        skillTitle: '',
        currentGcwRank: 0,
        currentGcwPoints: 0,
        currentPvpKills: 0,
        lifetimePvpKills: 0,
        citizenshipCity: '',
        environmentFlags: 0,
      },
      lightsaber: normalizeLightsaber(getSafeProp(options, 'lightsaber')),
      council: new Map(),
      bounties: new Map(),
      alerts: [],
      alertSeq: 0,
      packetsApplied: 0,
      messagesApplied: 0,
      lastError: null,
    };
  }

  function pushAlert(kind, message, nowMs, extra = null) {
    state.alertSeq += 1;
    const entry = {
      id: `alert_${state.alertSeq}`,
      kind: sanitizeText(kind, 32) || 'info',
      message: sanitizeText(message, 160),
      atMs: nowMs,
      visibility: state.visibility,
      rank: getFrsRankForXp(state.frsXp, state.alignmentType).rank,
      level: extra?.level ?? getVisibilityAlertLevel(state.visibility, state.visibilityElevatedThreshold, state.visibilityThreshold),
    };
    state.alerts.push(entry);
    while (state.alerts.length > maxAlerts) {
      state.alerts.shift();
    }
    return entry;
  }

  function projectAt(targetNowMs) {
    const candidate = toFiniteNumber(targetNowMs);
    const effectiveNow = candidate !== null && candidate >= state.nowMs ? candidate : state.nowMs;
    const deltaSec = Math.max(0, (effectiveNow - state.nowMs) / 1000);

    const forcePower = deltaSec > 0 && state.forceRegenPerSec > 0
      ? clamp(state.forcePower + state.forceRegenPerSec * deltaSec, 0, state.maxForcePower)
      : state.forcePower;

    const visibility = deltaSec > 0 && state.visibilityDecayPerSec > 0
      ? clamp(state.visibility - state.visibilityDecayPerSec * deltaSec, 0, state.maxVisibility)
      : state.visibility;

    return {
      effectiveNow,
      deltaSec,
      forcePower,
      visibility,
      alertLevel: getVisibilityAlertLevel(visibility, state.visibilityElevatedThreshold, state.visibilityThreshold),
    };
  }

  function syncVisibilityAlerts(previousLevel, nextLevel, nowMs) {
    if (nextLevel === previousLevel) return;
    if (nextLevel === 'hunted') {
      state.bountyTerminalActive = true;
      pushAlert(
        'visibility_threshold',
        `Visibility reached ${Math.round(state.visibility)}/${state.visibilityThreshold} — listed on Bounty Hunter terminals`,
        nowMs,
        { level: 'hunted' },
      );
    } else if (nextLevel === 'elevated' && previousLevel === 'hidden') {
      pushAlert(
        'visibility_elevated',
        `Visibility elevated to ${Math.round(state.visibility)}/${state.visibilityThreshold}`,
        nowMs,
        { level: 'elevated' },
      );
    } else if (nextLevel === 'hidden' && previousLevel === 'hunted') {
      state.bountyTerminalActive = state.bounties.size > 0;
      pushAlert(
        'visibility_cleared',
        `Visibility dropped below bounty threshold (${Math.round(state.visibility)}/${state.visibilityThreshold})`,
        nowMs,
        { level: 'hidden' },
      );
    }
    state.lastAlertLevel = nextLevel;
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(state.nowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state remains consistent.
      }
    }
  }

  function buildSnapshot(nowMs) {
    const projected = projectAt(nowMs);
    const frs = getFrsRankForXp(state.frsXp, state.alignmentType);
    const councilList = [...state.council.values()]
      .sort((a, b) => {
        if (b.rank !== a.rank) return b.rank - a.rank;
        if (a.seat !== b.seat) return a.seat - b.seat;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .map((member) => ({
        id: member.id,
        name: member.name,
        alignment: member.alignment,
        rank: member.rank,
        title: member.title,
        seat: member.seat,
        online: member.online,
        planet: member.planet,
        faction: member.faction,
        spentSkillPoints: member.spentSkillPoints,
        visibility: member.visibility,
        updatedAtMs: member.updatedAtMs,
      }));

    const bountyList = [...state.bounties.values()]
      .sort((a, b) => b.reward - a.reward || b.updatedAtMs - a.updatedAtMs)
      .map((b) => ({
        id: b.id,
        targetId: b.targetId,
        targetName: b.targetName,
        hunterName: b.hunterName,
        reward: b.reward,
        planet: b.planet,
        status: b.status,
        updatedAtMs: b.updatedAtMs,
      }));

    const lightSeats = councilList.filter((m) => m.alignment === 'light').length;
    const darkSeats = councilList.filter((m) => m.alignment === 'dark').length;
    const forceRatio = state.maxForcePower > 0 ? clamp(projected.forcePower / state.maxForcePower, 0, 1) : 0;
    const visRatio = state.maxVisibility > 0 ? clamp(projected.visibility / state.maxVisibility, 0, 1) : 0;

    return deepFreeze({
      nowMs: projected.effectiveNow,
      playerId: state.playerId,
      force: {
        current: projected.forcePower,
        max: state.maxForcePower,
        ratio: forceRatio,
        percent: Math.round(forceRatio * 100),
        regenPerSec: state.forceRegenPerSec,
        isFull: projected.forcePower >= state.maxForcePower,
      },
      visibility: {
        current: projected.visibility,
        max: state.maxVisibility,
        ratio: visRatio,
        percent: Math.round(visRatio * 100),
        elevatedThreshold: state.visibilityElevatedThreshold,
        bountyThreshold: state.visibilityThreshold,
        decayPerSec: state.visibilityDecayPerSec,
        onBountyTerminal: projected.visibility >= state.visibilityThreshold,
        bountyTerminalActive: state.bountyTerminalActive || projected.visibility >= state.visibilityThreshold,
        alertLevel: projected.alertLevel,
      },
      alignment: {
        type: state.alignmentType,
        value: state.alignmentValue,
        min: SWG_JEDI_FORCE_DEFAULTS.minAlignment,
        max: SWG_JEDI_FORCE_DEFAULTS.maxAlignment,
        lightThreshold: lightAlignmentThreshold,
        darkThreshold: darkAlignmentThreshold,
      },
      frs: {
        xp: frs.xp,
        rank: frs.rank,
        title: frs.title,
        lightTitle: frs.lightTitle,
        darkTitle: frs.darkTitle,
        currentMinXp: frs.currentMinXp,
        nextRank: frs.nextRank,
        nextRankMinXp: frs.nextRankMinXp,
        xpToNextRank: frs.xpToNextRank,
        progressRatio: frs.progressRatio,
        progressPercent: frs.progressPercent,
        maxRank: frs.maxRank,
        thresholds: FRS_RANK_THRESHOLDS,
      },
      jedi: {
        state: state.jediState,
        spentSkillPoints: state.spentJediSkillPoints,
        faction: state.faction,
      },
      play: { ...state.playMeta },
      lightsaber: {
        activeCrystalId: state.lightsaber.activeCrystalId,
        colorName: state.lightsaber.colorName,
        colorHex: state.lightsaber.colorHex,
        bladeType: state.lightsaber.bladeType,
        damageMin: state.lightsaber.damageMin,
        damageMax: state.lightsaber.damageMax,
        forceCostMod: state.lightsaber.forceCostMod,
        tuned: state.lightsaber.tuned,
        powerCrystals: [...state.lightsaber.powerCrystals],
        updatedAtMs: state.lightsaber.updatedAtMs,
        availableColors: SABER_COLOR_CRYSTALS,
      },
      council: {
        members: councilList,
        totalSeats: councilList.length,
        lightSeats,
        darkSeats,
        cap: maxCouncilMembers,
      },
      bounties: {
        listings: bountyList,
        count: bountyList.length,
        cap: maxBountyListings,
      },
      alerts: state.alerts.map((a) => ({ ...a })),
      stats: {
        packetsApplied: state.packetsApplied,
        messagesApplied: state.messagesApplied,
        lastError: state.lastError,
      },
    });
  }

  function setForcePowerInternal(cur, max, shouldNotify = true) {
    let nextMax = state.maxForcePower;
    if (max !== undefined) {
      const m = toFiniteNumber(max);
      if (m === null || m <= 0) {
        return defaultResult(false, 'invalid_max_force_power');
      }
      nextMax = clamp(m, 1, maxForcePowerCap);
    }

    let nextCur = clamp(state.forcePower, 0, nextMax);
    if (cur !== undefined) {
      const c = toFiniteNumber(cur);
      if (c === null) {
        return defaultResult(false, 'invalid_force_power');
      }
      nextCur = clamp(c, 0, nextMax);
    }

    state.maxForcePower = nextMax;
    state.forcePower = nextCur;
    if (shouldNotify) notify();
    return defaultResult(true, null, { current: state.forcePower, max: state.maxForcePower });
  }

  function setForceRegenRateInternal(rate, shouldNotify = true) {
    const r = toFiniteNumber(rate);
    if (r === null || r < 0) return defaultResult(false, 'invalid_regen_rate');
    state.forceRegenPerSec = clamp(r, 0, SWG_JEDI_FORCE_DEFAULTS.maxForceRegenPerSec);
    if (shouldNotify) notify();
    return defaultResult(true, null, { regenPerSec: state.forceRegenPerSec });
  }

  function adjustVisibilityInternal(delta, shouldNotify = true) {
    const d = toFiniteNumber(delta);
    if (d === null) return defaultResult(false, 'invalid_visibility_delta');
    const prevLevel = getVisibilityAlertLevel(
      state.visibility,
      state.visibilityElevatedThreshold,
      state.visibilityThreshold,
    );
    state.visibility = clamp(state.visibility + d, 0, state.maxVisibility);
    const nextLevel = getVisibilityAlertLevel(
      state.visibility,
      state.visibilityElevatedThreshold,
      state.visibilityThreshold,
    );
    syncVisibilityAlerts(prevLevel, nextLevel, state.nowMs);
    if (state.visibility >= state.visibilityThreshold) state.bountyTerminalActive = true;
    if (shouldNotify) notify();
    return defaultResult(true, null, {
      visibility: state.visibility,
      alertLevel: nextLevel,
      onBountyTerminal: state.visibility >= state.visibilityThreshold,
    });
  }

  function setVisibilityAbsoluteInternal(val, shouldNotify = true) {
    const v = toFiniteNumber(val);
    if (v === null) return defaultResult(false, 'invalid_visibility');
    return adjustVisibilityInternal(clamp(v, 0, state.maxVisibility) - state.visibility, shouldNotify);
  }

  function setAlignmentInternal(alignment, shouldNotify = true) {
    const parsed = classifyAlignment(alignment, {
      lightThreshold: lightAlignmentThreshold,
      darkThreshold: darkAlignmentThreshold,
    });
    if (!parsed) return defaultResult(false, 'invalid_alignment');
    state.alignmentType = parsed.type;
    state.alignmentValue = parsed.value;
    if (shouldNotify) notify();
    return defaultResult(true, null, {
      alignmentType: state.alignmentType,
      alignmentValue: state.alignmentValue,
    });
  }

  function adjustFrsXpInternal(delta, shouldNotify = true) {
    const d = toFiniteNumber(delta);
    if (d === null) return defaultResult(false, 'invalid_frs_xp_delta');
    const prevRank = state.lastFrsRank;
    state.frsXp = clamp(Math.floor(state.frsXp + d), 0, SWG_JEDI_FORCE_DEFAULTS.maxFrsXp);
    const info = getFrsRankForXp(state.frsXp, state.alignmentType);
    if (info.rank !== prevRank) {
      state.lastFrsRank = info.rank;
      pushAlert(
        info.rank > prevRank ? 'frs_rank_up' : 'frs_rank_down',
        `FRS rank ${info.rank > prevRank ? 'increased' : 'adjusted'} to ${info.rank} (${info.title})`,
        state.nowMs,
      );
    }
    if (shouldNotify) notify();
    return defaultResult(true, null, {
      xp: info.xp,
      rank: info.rank,
      title: info.title,
    });
  }

  function upsertCouncilMemberInternal(member, shouldNotify = true) {
    if (!member || typeof member !== 'object' || Array.isArray(member)) {
      return defaultResult(false, 'invalid_council_member');
    }
    if (hasUnsafeOwnKey(member)) {
      return defaultResult(false, 'forbidden_key');
    }
    const rawId = getSafeProp(member, 'id') ?? getSafeProp(member, 'memberId') ?? getSafeProp(member, 'jediId');
    const id = normalizeIdKey(rawId);
    if (!id) return defaultResult(false, 'invalid_member_id');

    const existing = state.council.get(id);
    if (!existing && state.council.size >= maxCouncilMembers) {
      // Evict oldest council entry to keep bounded memory.
      let victimKey = null;
      let victimTs = Infinity;
      for (const [k, v] of state.council) {
        if (v.updatedAtMs < victimTs) {
          victimTs = v.updatedAtMs;
          victimKey = k;
        }
      }
      if (victimKey !== null) state.council.delete(victimKey);
    }

    const alignInput = getSafeProp(member, 'alignment') ?? existing?.alignment ?? state.alignmentType;
    const alignInfo = classifyAlignment(alignInput, {
      lightThreshold: lightAlignmentThreshold,
      darkThreshold: darkAlignmentThreshold,
    }) ?? { type: existing?.alignment ?? 'neutral', value: 0 };

    const xpRaw = getSafeProp(member, 'frsXp') ?? getSafeProp(member, 'xp');
    const explicitRank = toFiniteNumber(getSafeProp(member, 'rank'));
    let rank = existing?.rank ?? 0;
    if (explicitRank !== null) {
      rank = clamp(Math.trunc(explicitRank), SWG_JEDI_FORCE_DEFAULTS.minFrsRank, SWG_JEDI_FORCE_DEFAULTS.maxFrsRank);
    } else if (toFiniteNumber(xpRaw) !== null) {
      rank = getFrsRankForXp(xpRaw, alignInfo.type).rank;
    }

    const rankDef = FRS_RANK_THRESHOLDS[rank] ?? FRS_RANK_THRESHOLDS[0];
    const defaultTitle = alignInfo.type === 'dark' ? rankDef.darkTitle : rankDef.lightTitle;
    const name = sanitizeText(getSafeProp(member, 'name') ?? existing?.name ?? id, 64) || id;
    const title = sanitizeText(getSafeProp(member, 'title') ?? existing?.title ?? defaultTitle, 64) || defaultTitle;
    const seat = toBoundedInt(getSafeProp(member, 'seat'), existing?.seat ?? Math.max(1, state.council.size + 1), 0, maxCouncilMembers);
    const onlineVal = getSafeProp(member, 'online');
    const online = typeof onlineVal === 'boolean' ? onlineVal : (existing?.online ?? true);
    const planet = sanitizeText(getSafeProp(member, 'planet') ?? getSafeProp(member, 'location') ?? existing?.planet ?? 'unknown', 48) || 'unknown';
    const faction = sanitizeText(getSafeProp(member, 'faction') ?? existing?.faction ?? 'neutral', 32) || 'neutral';
    const spentSkillPoints = toBoundedInt(
      getSafeProp(member, 'spentSkillPoints') ?? getSafeProp(member, 'spentJediSkillPoints'),
      existing?.spentSkillPoints ?? 0,
      0,
      1000,
    );
    const visibility = clamp(
      toFiniteNumber(getSafeProp(member, 'visibility')) ?? existing?.visibility ?? 0,
      0,
      state.maxVisibility,
    );

    const record = {
      id,
      name,
      alignment: alignInfo.type,
      rank,
      title,
      seat,
      online,
      planet,
      faction,
      spentSkillPoints,
      visibility,
      updatedAtMs: state.nowMs,
    };

    state.council.set(id, record);
    if (shouldNotify) notify();
    return defaultResult(true, null, { id, rank, seat });
  }

  function removeCouncilMemberInternal(rawId, shouldNotify = true) {
    const id = normalizeIdKey(rawId);
    if (!id) return defaultResult(false, 'invalid_member_id');
    const deleted = state.council.delete(id);
    if (deleted && shouldNotify) notify();
    return defaultResult(deleted, deleted ? null : 'not_found', { id });
  }

  function recordBountyListingInternal(entry, shouldNotify = true) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return defaultResult(false, 'invalid_bounty_entry');
    }
    if (hasUnsafeOwnKey(entry)) {
      return defaultResult(false, 'forbidden_key');
    }
    const rawId = getSafeProp(entry, 'id') ?? getSafeProp(entry, 'bountyId') ?? getSafeProp(entry, 'targetId');
    const id = normalizeIdKey(rawId);
    if (!id) return defaultResult(false, 'invalid_bounty_id');

    const existing = state.bounties.get(id);
    if (!existing && state.bounties.size >= maxBountyListings) {
      let victimKey = null;
      let victimTs = Infinity;
      for (const [k, v] of state.bounties) {
        if (v.updatedAtMs < victimTs) {
          victimTs = v.updatedAtMs;
          victimKey = k;
        }
      }
      if (victimKey !== null) state.bounties.delete(victimKey);
    }

    const targetId = normalizeIdKey(getSafeProp(entry, 'targetId') ?? existing?.targetId ?? id) ?? id;
    const targetName = sanitizeText(getSafeProp(entry, 'targetName') ?? existing?.targetName ?? targetId, 64) || targetId;
    const hunterName = sanitizeText(getSafeProp(entry, 'hunterName') ?? existing?.hunterName ?? 'Unclaimed', 64) || 'Unclaimed';
    const rewardRaw = toFiniteNumber(getSafeProp(entry, 'reward') ?? getSafeProp(entry, 'bounty'));
    const reward = rewardRaw !== null ? clamp(Math.floor(rewardRaw), 0, 1_000_000_000) : (existing?.reward ?? 0);
    const planet = sanitizeText(getSafeProp(entry, 'planet') ?? existing?.planet ?? 'unknown', 48) || 'unknown';
    const statusRaw = getSafeProp(entry, 'status');
    const status = (statusRaw === 'open' || statusRaw === 'accepted' || statusRaw === 'completed' || statusRaw === 'expired')
      ? statusRaw
      : (existing?.status ?? 'open');

    state.bounties.set(id, {
      id,
      targetId,
      targetName,
      hunterName,
      reward,
      planet,
      status,
      updatedAtMs: state.nowMs,
    });
    state.bountyTerminalActive = true;
    if (shouldNotify) notify();
    return defaultResult(true, null, { id, count: state.bounties.size });
  }

  function removeBountyListingInternal(rawId, shouldNotify = true) {
    const id = normalizeIdKey(rawId);
    if (!id) return defaultResult(false, 'invalid_bounty_id');
    const deleted = state.bounties.delete(id);
    if (deleted && state.bounties.size === 0 && state.visibility < state.visibilityThreshold) {
      state.bountyTerminalActive = false;
    }
    if (deleted && shouldNotify) notify();
    return defaultResult(deleted, deleted ? null : 'not_found', { id });
  }

  function applyPlayFields(fields) {
    if (!fields || typeof fields !== 'object' || hasUnsafeOwnKey(fields)) return false;
    let changed = false;

    const skillTemplate = getSafeProp(fields, 'skillTemplate');
    if (typeof skillTemplate === 'string') {
      state.playMeta.skillTemplate = sanitizeText(skillTemplate, 64);
      changed = true;
    }
    const skillTitle = getSafeProp(fields, 'skillTitle');
    if (typeof skillTitle === 'string') {
      state.playMeta.skillTitle = sanitizeText(skillTitle, 64);
      changed = true;
    }
    const gcwRank = toFiniteNumber(getSafeProp(fields, 'currentGcwRank'));
    if (gcwRank !== null) {
      state.playMeta.currentGcwRank = Math.trunc(gcwRank);
      changed = true;
    }
    const gcwPoints = toFiniteNumber(getSafeProp(fields, 'currentGcwPoints'));
    if (gcwPoints !== null) {
      state.playMeta.currentGcwPoints = Math.trunc(gcwPoints);
      changed = true;
    }
    const pvpKills = toFiniteNumber(getSafeProp(fields, 'currentPvpKills'));
    if (pvpKills !== null) {
      state.playMeta.currentPvpKills = Math.max(0, Math.trunc(pvpKills));
      changed = true;
    }
    const lifetimeKills = toFiniteNumber(getSafeProp(fields, 'lifetimePvpKills'));
    if (lifetimeKills !== null) {
      state.playMeta.lifetimePvpKills = Math.max(0, Math.trunc(lifetimeKills));
      changed = true;
    }
    const city = getSafeProp(fields, 'citizenshipCity');
    if (typeof city === 'string') {
      state.playMeta.citizenshipCity = sanitizeText(city, 48);
      changed = true;
    }
    const envFlags = toFiniteNumber(getSafeProp(fields, 'environmentFlags'));
    if (envFlags !== null) {
      state.playMeta.environmentFlags = Math.trunc(envFlags);
      changed = true;
    }

    // Optional force/jedi fields present on extended PLAY snapshots or deltas.
    const fp = getSafeProp(fields, 'forcePower');
    const maxFp = getSafeProp(fields, 'maxForcePower');
    if (fp !== undefined || maxFp !== undefined) {
      if (setForcePowerInternal(fp, maxFp, false).ok) changed = true;
    }
    const regen = getSafeProp(fields, 'forceRegenRate') ?? getSafeProp(fields, 'forceRegenPerSec');
    if (regen !== undefined && setForceRegenRateInternal(regen, false).ok) {
      changed = true;
    }
    const vis = getSafeProp(fields, 'visibility');
    if (vis !== undefined && setVisibilityAbsoluteInternal(vis, false).ok) {
      changed = true;
    }
    const align = getSafeProp(fields, 'alignment');
    if (align !== undefined && setAlignmentInternal(align, false).ok) {
      changed = true;
    }
    const frsXp = getSafeProp(fields, 'frsXp');
    if (frsXp !== undefined && toFiniteNumber(frsXp) !== null) {
      const targetXp = clamp(Math.floor(frsXp), 0, SWG_JEDI_FORCE_DEFAULTS.maxFrsXp);
      if (adjustFrsXpInternal(targetXp - state.frsXp, false).ok) changed = true;
    }
    const jediState = getSafeProp(fields, 'jediState');
    if (toFiniteNumber(jediState) !== null) {
      state.jediState = toBoundedInt(jediState, state.jediState, 0, 0x7fffffff);
      changed = true;
    }
    const spent = getSafeProp(fields, 'spentJediSkillPoints');
    if (toFiniteNumber(spent) !== null) {
      state.spentJediSkillPoints = toBoundedInt(spent, state.spentJediSkillPoints, 0, 1000);
      changed = true;
    }
    const saber = getSafeProp(fields, 'lightsaber');
    if (saber && typeof saber === 'object' && !hasUnsafeOwnKey(saber)) {
      state.lightsaber = normalizeLightsaber({ ...saber, updatedAtMs: state.nowMs }, state.lightsaber);
      changed = true;
    }

    return changed;
  }

  function applyMessageInternal(msg, fromPacket = false) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return defaultResult(false, 'invalid_message');
    }
    if (hasUnsafeOwnKey(msg)) {
      state.lastError = 'forbidden_key';
      return defaultResult(false, 'forbidden_key');
    }

    const type = typeof getSafeProp(msg, 'type') === 'string' ? getSafeProp(msg, 'type') : '';
    const code = toFiniteNumber(getSafeProp(msg, 'code'));
    let handled = false;
    let changed = false;

    // 1. Canonical PLAY baseline/delta message objects.
    const tag = getSafeProp(msg, 'tag') ?? getSafeProp(msg, 'objectType');
    if (tag === OBJECT_TAGS.PLAY || type === 'PLAY' || type === 'BaselinesMessage' || type === 'DeltasMessage') {
      if (tag === OBJECT_TAGS.PLAY || type === 'PLAY' || getSafeProp(msg, 'wireTag') === OBJECT_TAGS.PLAY) {
        const targetId = normalizeIdKey(
          getSafeProp(msg, 'objectId') ?? getSafeProp(msg, 'targetId') ?? getSafeProp(msg, 'target'),
        );
        if (targetId && !state.playerId) state.playerId = targetId;
        const fields = getSafeProp(msg, 'fields');
        if (fields && typeof fields === 'object') {
          if (hasUnsafeOwnKey(fields)) {
            state.lastError = 'forbidden_key';
            return defaultResult(false, 'forbidden_key');
          }
          changed = applyPlayFields(fields) || changed;
        }
        changed = applyPlayFields(msg) || changed;
        handled = true;
      }
    }

    // 2. Canonical ObjControllerMessage Jedi/Force CM_* messages.
    if (!handled && (code === JEDI_CM_CODES.CM_setForcePower || type === 'CM_setForcePower')) {
      const res = setForcePowerInternal(
        getSafeProp(msg, 'forcePower') ?? getSafeProp(msg, 'value') ?? getSafeProp(msg, 'current'),
        getSafeProp(msg, 'maxForcePower') ?? getSafeProp(msg, 'max'),
        false,
      );
      handled = true;
      changed = res.ok;
    } else if (!handled && (code === JEDI_CM_CODES.CM_setMaxForcePower || type === 'CM_setMaxForcePower')) {
      const res = setForcePowerInternal(
        undefined,
        getSafeProp(msg, 'maxForcePower') ?? getSafeProp(msg, 'value') ?? getSafeProp(msg, 'max'),
        false,
      );
      handled = true;
      changed = res.ok;
    } else if (!handled && (code === JEDI_CM_CODES.CM_setForceRegenRate || type === 'CM_setForceRegenRate')) {
      const res = setForceRegenRateInternal(
        getSafeProp(msg, 'forceRegenRate') ?? getSafeProp(msg, 'regenPerSec') ?? getSafeProp(msg, 'value'),
        false,
      );
      handled = true;
      changed = res.ok;
    } else if (!handled && (code === JEDI_CM_CODES.CM_addJedi || code === JEDI_CM_CODES.CM_updateJedi || type === 'CM_addJedi' || type === 'CM_updateJedi')) {
      const res = upsertCouncilMemberInternal(getSafeProp(msg, 'member') ?? msg, false);
      handled = true;
      changed = res.ok;
    } else if (!handled && (code === JEDI_CM_CODES.CM_removeJedi || type === 'CM_removeJedi')) {
      const res = removeCouncilMemberInternal(getSafeProp(msg, 'id') ?? getSafeProp(msg, 'jediId') ?? getSafeProp(msg, 'memberId'), false);
      handled = true;
      changed = res.ok;
    } else if (!handled && (code === JEDI_CM_CODES.CM_updateJediLocation || type === 'CM_updateJediLocation')) {
      const id = getSafeProp(msg, 'id') ?? getSafeProp(msg, 'jediId') ?? state.playerId;
      const planet = getSafeProp(msg, 'planet') ?? getSafeProp(msg, 'location');
      if (id && typeof planet === 'string') {
        const res = upsertCouncilMemberInternal({ id, planet }, false);
        handled = true;
        changed = res.ok;
      }
    } else if (!handled && (code === JEDI_CM_CODES.CM_setJediOffline || type === 'CM_setJediOffline')) {
      const id = getSafeProp(msg, 'id') ?? getSafeProp(msg, 'jediId');
      if (id) {
        const res = upsertCouncilMemberInternal({ id, online: false }, false);
        handled = true;
        changed = res.ok;
      }
    } else if (!handled && (code === JEDI_CM_CODES.CM_requestJediBounty || type === 'CM_requestJediBounty')) {
      const res = recordBountyListingInternal(getSafeProp(msg, 'bounty') ?? msg, false);
      handled = true;
      changed = res.ok;
    } else if (!handled && (code === JEDI_CM_CODES.CM_removeJediBounty || type === 'CM_removeJediBounty')) {
      const res = removeBountyListingInternal(getSafeProp(msg, 'id') ?? getSafeProp(msg, 'bountyId') ?? getSafeProp(msg, 'targetId'), false);
      handled = true;
      changed = res.ok;
    } else if (!handled && (code === JEDI_CM_CODES.CM_removeAllJediBounties || type === 'CM_removeAllJediBounties')) {
      if (state.bounties.size > 0) {
        state.bounties.clear();
        if (state.visibility < state.visibilityThreshold) state.bountyTerminalActive = false;
        changed = true;
      }
      handled = true;
    } else if (!handled && (code === JEDI_CM_CODES.CM_updateJediBounties || type === 'CM_updateJediBounties')) {
      const entries = getSafeProp(msg, 'bounties') ?? getSafeProp(msg, 'entries');
      if (Array.isArray(entries)) {
        for (let i = 0; i < entries.length; i += 1) {
          if (!Object.hasOwn(entries, i)) continue;
          if (recordBountyListingInternal(entries[i], false).ok) changed = true;
        }
        handled = true;
      }
    } else if (!handled && (code === JEDI_CM_CODES.CM_setJediState || code === JEDI_CM_CODES.CM_updateJediState || type === 'CM_setJediState' || type === 'CM_updateJediState')) {
      const val = toFiniteNumber(getSafeProp(msg, 'jediState') ?? getSafeProp(msg, 'state') ?? getSafeProp(msg, 'value'));
      if (val !== null) {
        state.jediState = toBoundedInt(val, state.jediState, 0, 0x7fffffff);
        changed = true;
      }
      handled = true;
    } else if (!handled && (code === JEDI_CM_CODES.CM_updateJediSpentJediSkillPoints || type === 'CM_updateJediSpentJediSkillPoints')) {
      const val = toFiniteNumber(getSafeProp(msg, 'spentJediSkillPoints') ?? getSafeProp(msg, 'value'));
      if (val !== null) {
        state.spentJediSkillPoints = toBoundedInt(val, state.spentJediSkillPoints, 0, 1000);
        changed = true;
      }
      handled = true;
    } else if (!handled && (code === JEDI_CM_CODES.CM_updateJediFaction || type === 'CM_updateJediFaction')) {
      const faction = sanitizeText(getSafeProp(msg, 'faction') ?? '', 32);
      if (faction) {
        state.faction = faction;
        changed = true;
      }
      handled = true;
    } else if (!handled && (code === JEDI_CM_CODES.CM_missionListResponse || type === 'CM_missionListResponse')) {
      if (getSafeProp(msg, 'bountyTerminal') === true) {
        state.bountyTerminalActive = true;
        const entries = getSafeProp(msg, 'entries');
        if (Array.isArray(entries)) {
          for (let i = 0; i < entries.length; i += 1) {
            if (!Object.hasOwn(entries, i)) continue;
            const e = entries[i];
            if (!e || typeof e !== 'object') continue;
            recordBountyListingInternal({
              id: getSafeProp(e, 'missionId') ?? getSafeProp(e, 'id'),
              targetName: getSafeProp(e, 'title') ?? getSafeProp(e, 'targetName') ?? 'Bounty Target',
              reward: getSafeProp(e, 'reward') ?? 0,
              planet: getSafeProp(e, 'planet') ?? 'tatooine',
              status: 'open',
            }, false);
          }
        }
        changed = true;
      }
      handled = true;
    } else if (!handled && (code === JEDI_CM_CODES.CM_forceActivateQuest || type === 'CM_forceActivateQuest')) {
      const questCrc = toFiniteNumber(getSafeProp(msg, 'value') ?? getSafeProp(msg, 'questCrc'));
      if (questCrc !== null) {
        pushAlert('force_quest', `Force quest activated (0x${(questCrc >>> 0).toString(16)})`, state.nowMs);
        changed = true;
      }
      handled = true;
    } else if (!handled && (type === 'lightsaberTuning' || type === 'crystalTuning' || type === 'lightsaber')) {
      const payload = getSafeProp(msg, 'lightsaber') ?? msg;
      if (hasUnsafeOwnKey(payload)) {
        state.lastError = 'forbidden_key';
        return defaultResult(false, 'forbidden_key');
      }
      state.lightsaber = normalizeLightsaber({ ...payload, updatedAtMs: state.nowMs }, state.lightsaber);
      changed = true;
      handled = true;
    } else if (!handled && type === 'visibility') {
      const delta = getSafeProp(msg, 'delta');
      const abs = getSafeProp(msg, 'value') ?? getSafeProp(msg, 'current');
      if (delta !== undefined) changed = adjustVisibilityInternal(delta, false).ok;
      else if (abs !== undefined) changed = setVisibilityAbsoluteInternal(abs, false).ok;
      handled = true;
    } else if (!handled && type === 'alignment') {
      changed = setAlignmentInternal(getSafeProp(msg, 'alignment') ?? getSafeProp(msg, 'value'), false).ok;
      handled = true;
    } else if (!handled && type === 'frsXp') {
      const delta = getSafeProp(msg, 'delta');
      const abs = getSafeProp(msg, 'value') ?? getSafeProp(msg, 'xp');
      if (delta !== undefined) changed = adjustFrsXpInternal(delta, false).ok;
      else if (toFiniteNumber(abs) !== null) {
        const target = clamp(Math.floor(abs), 0, SWG_JEDI_FORCE_DEFAULTS.maxFrsXp);
        changed = adjustFrsXpInternal(target - state.frsXp, false).ok;
      }
      handled = true;
    } else if (!handled && type === 'councilMember') {
      changed = upsertCouncilMemberInternal(getSafeProp(msg, 'member') ?? msg, false).ok;
      handled = true;
    } else if (!handled && type === 'bountyListing') {
      changed = recordBountyListingInternal(getSafeProp(msg, 'entry') ?? msg, false).ok;
      handled = true;
    }

    if (!handled) {
      return defaultResult(false, 'unsupported_message');
    }

    if (!fromPacket) state.messagesApplied += 1;
    if (changed) notify();
    return defaultResult(true, null, { changed });
  }

  function decodeJediControllerPacket(controllerId, view, bytes) {
    const payload = bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);
    const pv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

    if (controllerId === JEDI_CM_CODES.CM_setForcePower) {
      if (payload.byteLength === 4) {
        return { code: controllerId, type: 'CM_setForcePower', forcePower: readI32LE(pv, 0) };
      }
      if (payload.byteLength === 8) {
        return {
          code: controllerId,
          type: 'CM_setForcePower',
          forcePower: readI32LE(pv, 0),
          maxForcePower: readI32LE(pv, 4),
        };
      }
      return null;
    }
    if (controllerId === JEDI_CM_CODES.CM_setMaxForcePower) {
      if (payload.byteLength !== 4) return null;
      return { code: controllerId, type: 'CM_setMaxForcePower', maxForcePower: readI32LE(pv, 0) };
    }
    if (controllerId === JEDI_CM_CODES.CM_setForceRegenRate) {
      if (payload.byteLength !== 4) return null;
      const rate = readF32LE(pv, 0);
      if (!Number.isFinite(rate)) return null;
      return { code: controllerId, type: 'CM_setForceRegenRate', forceRegenRate: rate };
    }
    if (controllerId === JEDI_CM_CODES.CM_setJediState || controllerId === JEDI_CM_CODES.CM_updateJediState) {
      if (payload.byteLength !== 4) return null;
      return {
        code: controllerId,
        type: controllerId === JEDI_CM_CODES.CM_setJediState ? 'CM_setJediState' : 'CM_updateJediState',
        jediState: readI32LE(pv, 0),
      };
    }
    if (controllerId === JEDI_CM_CODES.CM_updateJediSpentJediSkillPoints) {
      if (payload.byteLength !== 4) return null;
      return { code: controllerId, type: 'CM_updateJediSpentJediSkillPoints', spentJediSkillPoints: readI32LE(pv, 0) };
    }
    if (controllerId === JEDI_CM_CODES.CM_removeJedi) {
      if (payload.byteLength !== 8) return null;
      return { code: controllerId, type: 'CM_removeJedi', id: readId64LE(pv, 0) };
    }
    if (controllerId === JEDI_CM_CODES.CM_setJediOffline) {
      if (payload.byteLength !== 8) return null;
      return { code: controllerId, type: 'CM_setJediOffline', id: readId64LE(pv, 0) };
    }
    if (controllerId === JEDI_CM_CODES.CM_removeJediBounty) {
      if (payload.byteLength !== 8) return null;
      return { code: controllerId, type: 'CM_removeJediBounty', id: readId64LE(pv, 0) };
    }
    if (controllerId === JEDI_CM_CODES.CM_removeAllJediBounties) {
      return { code: controllerId, type: 'CM_removeAllJediBounties' };
    }
    if (controllerId === JEDI_CM_CODES.CM_updateJediFaction) {
      const str = readAsciiString(payload, pv, 0);
      if (!str) return null;
      return { code: controllerId, type: 'CM_updateJediFaction', faction: str.value };
    }
    if (controllerId === JEDI_CM_CODES.CM_updateJediLocation) {
      if (payload.byteLength < 10) return null;
      const id = readId64LE(pv, 0);
      const planet = readAsciiString(payload, pv, 8);
      if (!planet) return null;
      return { code: controllerId, type: 'CM_updateJediLocation', id, planet: planet.value };
    }
    if (controllerId === JEDI_CM_CODES.CM_addJedi || controllerId === JEDI_CM_CODES.CM_updateJedi) {
      if (payload.byteLength < 14) return null;
      const id = readId64LE(pv, 0);
      const nameRes = readAsciiString(payload, pv, 8);
      if (!nameRes) return null;
      let pos = nameRes.nextPos;
      const alignRes = pos + 2 <= payload.byteLength ? readAsciiString(payload, pv, pos) : null;
      let alignment = 'neutral';
      if (alignRes) {
        alignment = alignRes.value;
        pos = alignRes.nextPos;
      }
      const rank = pos + 4 <= payload.byteLength ? readI32LE(pv, pos) : 0;
      pos += 4;
      const vis = pos + 4 <= payload.byteLength ? readI32LE(pv, pos) : 0;
      pos += 4;
      const planetRes = pos + 2 <= payload.byteLength ? readAsciiString(payload, pv, pos) : null;
      return {
        code: controllerId,
        type: controllerId === JEDI_CM_CODES.CM_addJedi ? 'CM_addJedi' : 'CM_updateJedi',
        member: {
          id,
          name: nameRes.value,
          alignment,
          rank,
          visibility: vis,
          planet: planetRes ? planetRes.value : 'unknown',
          online: true,
        },
      };
    }
    if (controllerId === JEDI_CM_CODES.CM_requestJediBounty) {
      if (payload.byteLength < 14) return null;
      const targetId = readId64LE(pv, 0);
      const nameRes = readAsciiString(payload, pv, 8);
      if (!nameRes) return null;
      let pos = nameRes.nextPos;
      const reward = pos + 4 <= payload.byteLength ? readI32LE(pv, pos) : 0;
      pos += 4;
      const planetRes = pos + 2 <= payload.byteLength ? readAsciiString(payload, pv, pos) : null;
      return {
        code: controllerId,
        type: 'CM_requestJediBounty',
        bounty: {
          id: targetId,
          targetId,
          targetName: nameRes.value,
          reward,
          planet: planetRes ? planetRes.value : 'unknown',
          status: 'open',
        },
      };
    }

    // Delegate canonical wave2 / wave7 / core codecs to lib/parity/index.js.
    try {
      const parsed = parseParityControllerPayload(controllerId, payload);
      return parsed ?? null;
    } catch {
      return null;
    }
  }

  function applyPacket(bytes) {
    if (isDetachedUint8Array(bytes)) {
      state.lastError = 'invalid_packet';
      return defaultResult(false, 'invalid_packet');
    }
    if (bytes.byteLength < 6 || bytes.byteLength > SWG_JEDI_FORCE_DEFAULTS.maxPacketBytes) {
      state.lastError = 'packet_length';
      return defaultResult(false, 'packet_length');
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const memberCount = readU16LE(view, 0);
    const cmd = readU32LE(view, 2);

    if (cmd === OPCODE_OBJ_CONTROLLER) {
      if (memberCount !== 5 || bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
        state.lastError = 'malformed_controller';
        return defaultResult(false, 'malformed_controller');
      }
      const controllerId = readU32LE(view, 10);
      const decoded = decodeJediControllerPacket(controllerId, view, bytes);
      if (!decoded) {
        return defaultResult(false, 'unsupported_controller', { controllerId });
      }
      const res = applyMessageInternal(decoded, true);
      if (res.ok) state.packetsApplied += 1;
      return res;
    }

    if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
      try {
        const parsed = parseParityObjectMessage(bytes);
        if (!parsed) return defaultResult(false, 'unsupported_object');
        const res = applyMessageInternal(parsed, true);
        if (res.ok) state.packetsApplied += 1;
        return res;
      } catch {
        state.lastError = 'object_decode_error';
        return defaultResult(false, 'object_decode_error');
      }
    }

    try {
      const parsed = parseParityMessage(bytes);
      if (!parsed) return defaultResult(false, 'unsupported_opcode');
      const res = applyMessageInternal(parsed, true);
      if (res.ok) state.packetsApplied += 1;
      return res;
    } catch {
      state.lastError = 'message_decode_error';
      return defaultResult(false, 'message_decode_error');
    }
  }

  function tick(nowMs) {
    const targetNow = readNow(nowMs);
    if (!Number.isFinite(targetNow) || targetNow < state.nowMs) {
      return buildSnapshot(state.nowMs);
    }
    const prevForce = state.forcePower;
    const prevVis = state.visibility;
    const prevLevel = state.lastAlertLevel;
    const projected = projectAt(targetNow);

    state.nowMs = projected.effectiveNow;
    state.forcePower = projected.forcePower;
    state.visibility = projected.visibility;

    syncVisibilityAlerts(prevLevel, projected.alertLevel, state.nowMs);

    if (state.forcePower !== prevForce || state.visibility !== prevVis || projected.alertLevel !== prevLevel) {
      notify();
    }
    return buildSnapshot(state.nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
      return () => false;
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      return subscribers.delete(fn);
    };
  }

  function reset() {
    state = createInitialState();
    notify();
    return buildSnapshot(state.nowMs);
  }

  // Seed initial council & bounties from options if provided.
  const initialCouncil = getSafeProp(options, 'council');
  if (Array.isArray(initialCouncil)) {
    for (let i = 0; i < initialCouncil.length; i += 1) {
      if (!Object.hasOwn(initialCouncil, i)) continue;
      upsertCouncilMemberInternal(initialCouncil[i], false);
    }
  }
  const initialBounties = getSafeProp(options, 'bounties');
  if (Array.isArray(initialBounties)) {
    for (let i = 0; i < initialBounties.length; i += 1) {
      if (!Object.hasOwn(initialBounties, i)) continue;
      recordBountyListingInternal(initialBounties[i], false);
    }
  }

  return Object.freeze({
    applyPacket,
    applyMessage: (msg) => applyMessageInternal(msg, false),
    setForcePower: (cur, max) => setForcePowerInternal(cur, max, true),
    adjustVisibility: (delta) => adjustVisibilityInternal(delta, true),
    setAlignment: (alignment) => setAlignmentInternal(alignment, true),
    adjustFrsXp: (delta) => adjustFrsXpInternal(delta, true),
    upsertCouncilMember: (member) => upsertCouncilMemberInternal(member, true),
    recordBountyListing: (entry) => recordBountyListingInternal(entry, true),
    tick,
    getSnapshot: (nowMs) => buildSnapshot(nowMs),
    subscribe,
    reset,
  });
}

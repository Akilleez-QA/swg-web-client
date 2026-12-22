// Live Cybernetics Implants, Repair & Installation runtime.
// Wires existing lib/parity/ exports (CyberneticsModel, SWG_CYBERNETIC_SLOTS,
// CONTROLLER_WAVE2_CODES, CM_CODES, OBJECT_TAGS, and index.js dispatchers)
// into a deterministic, bounded, deeply frozen state machine.
//
// Pure, zero-host-path ESM (browser/Node-safe, Uint8Array/DataView only, zero DOM globals).

import { LoginError, opcode } from '../login.js';
import { CM_CODES, OBJ_CONTROLLER_MESSAGE_OPCODE } from './controller-messages.js';
import { CONTROLLER_WAVE2_CODES } from './controller-wave2.js';
import {
  CyberneticsModel,
  SWG_CYBERNETIC_SLOTS,
} from './ui-mediators-space-custom.js';
import { OBJECT_TAGS } from './object-baselines.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';

const BASELINES_OPCODE = opcode('BaselinesMessage');
const DELTAS_OPCODE = opcode('DeltasMessage');
const OBJ_CONTROLLER_OPCODE = OBJ_CONTROLLER_MESSAGE_OPCODE;

export const CYBERNETICS_CORE_SLOTS = SWG_CYBERNETIC_SLOTS;

export const CYBERNETICS_SLOTS = Object.freeze([
  'head',
  ...SWG_CYBERNETIC_SLOTS,
]);

export const CYBERNETICS_SLOT_ALIASES = Object.freeze({
  head: 'head',
  cranium: 'head',
  torso: 'torso',
  chest: 'torso',
  arm_left: 'arm_left',
  left_arm: 'arm_left',
  arm_right: 'arm_right',
  right_arm: 'arm_right',
  leg_left: 'leg_left',
  left_leg: 'leg_left',
  leg_right: 'leg_right',
  right_leg: 'leg_right',
  hand_left: 'hand_left',
  left_hand: 'hand_left',
  hand_right: 'hand_right',
  right_hand: 'hand_right',
  foot_left: 'foot_left',
  left_foot: 'foot_left',
  foot_right: 'foot_right',
  right_foot: 'foot_right',
});

export const CYBERNETICS_SLOT_META = Object.freeze([
  Object.freeze({ id: 'head', label: 'Head', group: 'head', inCoreModel: false }),
  Object.freeze({ id: 'torso', label: 'Torso / Chest', group: 'torso', inCoreModel: true }),
  Object.freeze({ id: 'arm_left', label: 'Left Arm', group: 'arm', inCoreModel: true }),
  Object.freeze({ id: 'arm_right', label: 'Right Arm', group: 'arm', inCoreModel: true }),
  Object.freeze({ id: 'leg_left', label: 'Left Leg', group: 'leg', inCoreModel: true }),
  Object.freeze({ id: 'leg_right', label: 'Right Leg', group: 'leg', inCoreModel: true }),
  Object.freeze({ id: 'hand_left', label: 'Left Hand', group: 'hand', inCoreModel: true }),
  Object.freeze({ id: 'hand_right', label: 'Right Hand', group: 'hand', inCoreModel: true }),
  Object.freeze({ id: 'foot_left', label: 'Left Foot', group: 'foot', inCoreModel: true }),
  Object.freeze({ id: 'foot_right', label: 'Right Foot', group: 'foot', inCoreModel: true }),
]);

export const CYBERNETICS_CONTROLLER_CODES = Object.freeze({
  CM_cyberneticsOpen: CONTROLLER_WAVE2_CODES.CM_cyberneticsOpen,
  CM_cyberneticsChangeRequest: CONTROLLER_WAVE2_CODES.CM_cyberneticsChangeRequest,
  CM_cyberneticsChangeRequestToNPC: CM_CODES.CM_cyberneticsChangeRequestToNPC,
});

export const CYBERNETICS_OPEN_TYPES = Object.freeze({
  INSTALL: 0,
  UNINSTALL: 1,
  REPAIR: 2,
});

export const CYBERNETICS_CHANGE_TYPES = Object.freeze({
  INSTALL: 0,
  UNINSTALL: 1,
  REPAIR: 2,
});

export const DEFAULT_CYBERNETICS_LIMITS = Object.freeze({
  maxHistory: 64,
  maxCatalog: 128,
  maxSubscribers: 64,
  maxStringLength: 96,
  maxFee: 100_000_000,
  maxCondition: 1_000_000,
  maxRepairCostPerPoint: 100_000,
  maxCooldownMs: 86_400_000,
  defaultMaxCondition: 100,
  defaultRepairCostPerPoint: 15,
  destroyedRepairMultiplier: 2,
});

const CORE_SLOT_SET = new Set(SWG_CYBERNETIC_SLOTS);
const SLOT_SET = new Set(CYBERNETICS_SLOTS);
const SLOT_META_BY_ID = new Map(CYBERNETICS_SLOT_META.map((entry) => [entry.id, entry]));

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const INT64_STR_RE = /^-?\d{1,20}$/;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isDenseArray(value) {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!Object.hasOwn(value, i)) return false;
  }
  return true;
}

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    FORBIDDEN_KEYS.has(value)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !isForbiddenKey(value);
}

function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizeId(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || isForbiddenKey(trimmed) || !INT64_STR_RE.test(trimmed)) return null;
    return trimmed;
  }
  return null;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function clampFloat(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function resolveSlot(rawSlot) {
  if (typeof rawSlot !== 'string') return null;
  if (isForbiddenKey(rawSlot)) return null;
  const key = rawSlot.trim().toLowerCase();
  if (!key || isForbiddenKey(key)) return null;
  if (!Object.hasOwn(CYBERNETICS_SLOT_ALIASES, key)) return null;
  const canonical = CYBERNETICS_SLOT_ALIASES[key];
  return SLOT_SET.has(canonical) ? canonical : null;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (value[k] !== null && typeof value[k] === 'object') {
      deepFreeze(value[k], seen);
    }
  }
  return Object.freeze(value);
}

function fail(reason, message, extra = null) {
  const payload = { ok: false, reason, message };
  if (extra && typeof extra === 'object') {
    Object.assign(payload, extra);
  }
  return deepFreeze(payload);
}

function assertPacketBytes(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new LoginError('protocol');
  const backing = bytes.buffer;
  if (backing?.detached) throw new LoginError('protocol');
  return bytes;
}

function readInt64LeAsString(dv, offset) {
  const lo = dv.getUint32(offset, true);
  const hi = dv.getInt32(offset + 4, true);
  const val = (BigInt(hi) << 32n) | BigInt(lo);
  return val.toString();
}

function normalizeLimits(rawLimits) {
  if (!isPlainObject(rawLimits)) return DEFAULT_CYBERNETICS_LIMITS;
  return Object.freeze({
    maxHistory: clampInt(rawLimits.maxHistory, DEFAULT_CYBERNETICS_LIMITS.maxHistory, 1, 512),
    maxCatalog: clampInt(rawLimits.maxCatalog, DEFAULT_CYBERNETICS_LIMITS.maxCatalog, 1, 1024),
    maxSubscribers: clampInt(rawLimits.maxSubscribers, DEFAULT_CYBERNETICS_LIMITS.maxSubscribers, 1, 512),
    maxStringLength: clampInt(rawLimits.maxStringLength, DEFAULT_CYBERNETICS_LIMITS.maxStringLength, 8, 512),
    maxFee: clampInt(rawLimits.maxFee, DEFAULT_CYBERNETICS_LIMITS.maxFee, 0, 1_000_000_000),
    maxCondition: clampInt(rawLimits.maxCondition, DEFAULT_CYBERNETICS_LIMITS.maxCondition, 1, 10_000_000),
    maxRepairCostPerPoint: clampFloat(
      rawLimits.maxRepairCostPerPoint,
      DEFAULT_CYBERNETICS_LIMITS.maxRepairCostPerPoint,
      0,
      1_000_000,
    ),
    maxCooldownMs: clampInt(rawLimits.maxCooldownMs, DEFAULT_CYBERNETICS_LIMITS.maxCooldownMs, 0, 604_800_000),
    defaultMaxCondition: clampInt(
      rawLimits.defaultMaxCondition,
      DEFAULT_CYBERNETICS_LIMITS.defaultMaxCondition,
      1,
      1_000_000,
    ),
    defaultRepairCostPerPoint: clampFloat(
      rawLimits.defaultRepairCostPerPoint,
      DEFAULT_CYBERNETICS_LIMITS.defaultRepairCostPerPoint,
      0,
      100_000,
    ),
    destroyedRepairMultiplier: clampFloat(
      rawLimits.destroyedRepairMultiplier,
      DEFAULT_CYBERNETICS_LIMITS.destroyedRepairMultiplier,
      1,
      10,
    ),
  });
}

function normalizeAbility(rawAbility, limits) {
  if (rawAbility === undefined || rawAbility === null) return { ok: true, ability: null };
  if (!isPlainObject(rawAbility)) return { ok: false, reason: 'invalid_ability', message: 'Ability must be a plain object.' };
  const key = rawAbility.key;
  if (!isSafeKey(key)) return { ok: false, reason: 'invalid_ability_key', message: 'Ability key must be a safe opaque key.' };
  const cooldownMs = rawAbility.cooldownMs === undefined ? 0 : rawAbility.cooldownMs;
  if (!isFiniteNumber(cooldownMs) || cooldownMs < 0 || cooldownMs > limits.maxCooldownMs) {
    return { ok: false, reason: 'invalid_cooldown', message: 'Ability cooldownMs must be a finite non-negative number within bounds.' };
  }
  const conditionWear = rawAbility.conditionWear === undefined ? 0 : rawAbility.conditionWear;
  if (!isFiniteNumber(conditionWear) || conditionWear < 0 || conditionWear > limits.maxCondition) {
    return { ok: false, reason: 'invalid_wear', message: 'Ability conditionWear must be a finite non-negative number.' };
  }
  const name = sanitizeText(rawAbility.name ?? key, limits.maxStringLength) || key;
  return {
    ok: true,
    ability: {
      key,
      name,
      cooldownMs: Math.trunc(cooldownMs),
      conditionWear: Math.trunc(conditionWear),
      readyAtMs: 0,
      activations: 0,
    },
  };
}

function normalizeImplantSpec(raw, limits, defaultRepairRate) {
  if (!isPlainObject(raw)) {
    return { ok: false, reason: 'invalid_implant', message: 'Implant must be a plain object.' };
  }
  const key = raw.key;
  if (!isSafeKey(key)) {
    return { ok: false, reason: 'invalid_key', message: 'Implant key must be a safe opaque key.' };
  }
  if (raw.isCybernetic === false) {
    return { ok: false, reason: 'not_cybernetic', message: 'Item is not a cybernetic implant.' };
  }
  let compatibleSlots = null;
  if (raw.compatibleSlots !== undefined && raw.compatibleSlots !== null) {
    if (!isDenseArray(raw.compatibleSlots) || raw.compatibleSlots.length === 0) {
      return { ok: false, reason: 'invalid_compatible_slots', message: 'compatibleSlots must be a non-empty dense array.' };
    }
    const resolved = [];
    for (let i = 0; i < raw.compatibleSlots.length; i += 1) {
      const slot = resolveSlot(raw.compatibleSlots[i]);
      if (!slot) {
        return { ok: false, reason: 'invalid_slot', message: 'compatibleSlots contains an unknown or forbidden slot.' };
      }
      if (!resolved.includes(slot)) resolved.push(slot);
    }
    compatibleSlots = resolved;
  }

  const maxConditionRaw = raw.maxCondition === undefined ? limits.defaultMaxCondition : raw.maxCondition;
  if (!isFiniteNumber(maxConditionRaw) || maxConditionRaw <= 0 || maxConditionRaw > limits.maxCondition) {
    return { ok: false, reason: 'invalid_condition', message: 'maxCondition must be a finite positive number within bounds.' };
  }
  const maxCondition = Math.trunc(maxConditionRaw);
  const conditionRaw = raw.condition === undefined ? maxCondition : raw.condition;
  if (!isFiniteNumber(conditionRaw) || conditionRaw < 0 || conditionRaw > maxCondition) {
    return { ok: false, reason: 'invalid_condition', message: 'condition must be a finite number between 0 and maxCondition.' };
  }
  const condition = Math.trunc(conditionRaw);

  const repairCostRaw = raw.repairCostPerPoint === undefined ? defaultRepairRate : raw.repairCostPerPoint;
  if (!isFiniteNumber(repairCostRaw) || repairCostRaw < 0 || repairCostRaw > limits.maxRepairCostPerPoint) {
    return { ok: false, reason: 'invalid_repair_cost', message: 'repairCostPerPoint must be a finite non-negative number within bounds.' };
  }

  const abilityRes = normalizeAbility(raw.ability, limits);
  if (!abilityRes.ok) return abilityRes;

  const objectId = normalizeId(raw.objectId);
  const name = sanitizeText(raw.name ?? key, limits.maxStringLength) || key;

  return {
    ok: true,
    spec: {
      key,
      objectId,
      name,
      isCybernetic: true,
      compatibleSlots,
      condition,
      maxCondition,
      repairCostPerPoint: repairCostRaw,
      ability: abilityRes.ability,
      replace: raw.replace === true,
    },
  };
}

function emptyTerminal() {
  return {
    open: false,
    openType: null,
    npcId: null,
    lastRequest: null,
  };
}

export function createCyberneticsImplantsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const limits = normalizeLimits(options.limits);
  let lastNow = 0;
  const clock = typeof options.nowMs === 'function' ? options.nowMs : () => lastNow;
  const baseRepairRate = isFiniteNumber(options.repairCostPerPoint)
    && options.repairCostPerPoint >= 0
    && options.repairCostPerPoint <= limits.maxRepairCostPerPoint
    ? options.repairCostPerPoint
    : limits.defaultRepairCostPerPoint;
  const destroyedMultiplier = isFiniteNumber(options.destroyedRepairMultiplier)
    && options.destroyedRepairMultiplier >= 1
    && options.destroyedRepairMultiplier <= 10
    ? options.destroyedRepairMultiplier
    : limits.destroyedRepairMultiplier;

  const initialFeeQuote = isFiniteNumber(options.initialFeeQuote) && options.initialFeeQuote >= 0
    ? clampInt(options.initialFeeQuote, 0, 0, limits.maxFee)
    : 0;
  const initialCredits = isFiniteNumber(options.initialCredits) && options.initialCredits >= 0
    ? Math.trunc(options.initialCredits)
    : null;
  const enforceCredits = options.enforceCredits === true;
  const initialSelectedSlot = resolveSlot(options.initialSelectedSlot) ?? 'torso';

  let model = new CyberneticsModel();
  let installed = new Map();
  let catalog = new Map();
  let terminal = emptyTerminal();
  let selectedSlot = initialSelectedSlot;
  let feeQuote = initialFeeQuote;
  let credits = initialCredits;
  let totalRepairSpent = 0;
  let history = [];
  let seq = 0;
  let lastAction = null;
  const subscribers = new Set();
  let lastNowMs = 0;

  function readNowMs() {
    const raw = clock();
    if (!isFiniteNumber(raw) || raw < 0) return lastNowMs;
    const next = Math.trunc(raw);
    if (next > lastNowMs) lastNowMs = next;
    return lastNowMs;
  }

  function recordHistory(entry) {
    seq += 1;
    history.push({
      seq,
      atMs: readNowMs(),
      ...entry,
    });
    if (history.length > limits.maxHistory) {
      history.splice(0, history.length - limits.maxHistory);
    }
  }

  function setLastAction(type, ok, reason, message) {
    lastAction = {
      type: sanitizeText(String(type ?? ''), 64),
      ok: Boolean(ok),
      reason: sanitizeText(String(reason ?? ''), 64),
      message: sanitizeText(String(message ?? ''), limits.maxStringLength),
      atMs: readNowMs(),
    };
  }

  function computeRepairCost(entry, pointsToRepair) {
    if (pointsToRepair <= 0) return 0;
    const rate = (entry.condition <= 0 || entry.needsDestroyedOverhaul)
      ? entry.repairCostPerPoint * destroyedMultiplier
      : entry.repairCostPerPoint;
    return Math.ceil(pointsToRepair * rate);
  }

  function syncCoreModelEntry(entry) {
    if (!CORE_SLOT_SET.has(entry.slot)) return null;
    return model.buildInstall(entry.slot, {
      key: entry.key,
      name: entry.name,
      isCybernetic: true,
      compatibleSlots: entry.compatibleSlots
        ? entry.compatibleSlots.filter((s) => CORE_SLOT_SET.has(s))
        : undefined,
      condition: entry.condition,
      maxCondition: entry.maxCondition,
    });
  }

  function registerCatalogItem(raw) {
    const norm = normalizeImplantSpec(raw, limits, baseRepairRate);
    if (!norm.ok) return norm;
    if (!catalog.has(norm.spec.key) && catalog.size >= limits.maxCatalog) {
      return fail('catalog_full', 'Implant catalog is at capacity.');
    }
    catalog.set(norm.spec.key, {
      key: norm.spec.key,
      objectId: norm.spec.objectId,
      name: norm.spec.name,
      isCybernetic: true,
      compatibleSlots: norm.spec.compatibleSlots ? [...norm.spec.compatibleSlots] : null,
      condition: norm.spec.condition,
      maxCondition: norm.spec.maxCondition,
      repairCostPerPoint: norm.spec.repairCostPerPoint,
      ability: norm.spec.ability ? { ...norm.spec.ability, readyAtMs: 0, activations: 0 } : null,
    });
    return { ok: true, key: norm.spec.key };
  }

  function seedInitialState() {
    if (isDenseArray(options.initialCatalog)) {
      for (let i = 0; i < options.initialCatalog.length; i += 1) {
        registerCatalogItem(options.initialCatalog[i]);
      }
    }
    if (isDenseArray(options.initialImplants)) {
      for (let i = 0; i < options.initialImplants.length; i += 1) {
        const entry = options.initialImplants[i];
        if (isPlainObject(entry)) {
          installImplantInternal(entry.slot, entry.implant ?? entry, { silent: true });
        }
      }
    }
  }

  function serializeImplant(entry, nowMs) {
    const missing = Math.max(0, entry.maxCondition - entry.condition);
    const ratio = entry.maxCondition > 0 ? entry.condition / entry.maxCondition : 0;
    const destroyed = entry.condition <= 0;
    const estimatedFullRepairCost = computeRepairCost(entry, missing);
    let abilitySnap = null;
    if (entry.ability) {
      const remainingCooldownMs = Math.max(0, entry.ability.readyAtMs - nowMs);
      abilitySnap = {
        key: entry.ability.key,
        name: entry.ability.name,
        cooldownMs: entry.ability.cooldownMs,
        conditionWear: entry.ability.conditionWear,
        readyAtMs: entry.ability.readyAtMs,
        remainingCooldownMs,
        ready: !destroyed && remainingCooldownMs === 0,
        activations: entry.ability.activations,
      };
    }
    return {
      slot: entry.slot,
      key: entry.key,
      objectId: entry.objectId,
      name: entry.name,
      isCybernetic: true,
      compatibleSlots: entry.compatibleSlots ? [...entry.compatibleSlots] : null,
      condition: entry.condition,
      maxCondition: entry.maxCondition,
      missingCondition: missing,
      ratio,
      wearPercent: Math.round((1 - ratio) * 100),
      destroyed,
      repairCostPerPoint: entry.repairCostPerPoint,
      estimatedFullRepairCost,
      ability: abilitySnap,
      installedAtMs: entry.installedAtMs,
      lastUsedAtMs: entry.lastUsedAtMs,
      lastRepairedAtMs: entry.lastRepairedAtMs,
      modelSynced: CORE_SLOT_SET.has(entry.slot),
    };
  }

  function buildSnapshot() {
    const nowMs = readNowMs();
    const slots = [];
    let totalEstimatedRepairCost = 0;
    let damagedCount = 0;
    let destroyedCount = 0;
    let readyAbilityCount = 0;

    for (let i = 0; i < CYBERNETICS_SLOT_META.length; i += 1) {
      const meta = CYBERNETICS_SLOT_META[i];
      const entry = installed.get(meta.id) ?? null;
      const implant = entry ? serializeImplant(entry, nowMs) : null;
      if (implant) {
        totalEstimatedRepairCost += implant.estimatedFullRepairCost;
        if (implant.destroyed) destroyedCount += 1;
        else if (implant.missingCondition > 0) damagedCount += 1;
        if (implant.ability && implant.ability.ready) readyAbilityCount += 1;
      }
      slots.push({
        id: meta.id,
        label: meta.label,
        group: meta.group,
        inCoreModel: meta.inCoreModel,
        selected: meta.id === selectedSlot,
        occupied: Boolean(implant),
        implant,
      });
    }

    const catalogList = [];
    for (const item of catalog.values()) {
      catalogList.push({
        key: item.key,
        objectId: item.objectId,
        name: item.name,
        compatibleSlots: item.compatibleSlots ? [...item.compatibleSlots] : null,
        condition: item.condition,
        maxCondition: item.maxCondition,
        repairCostPerPoint: item.repairCostPerPoint,
        ability: item.ability
          ? {
              key: item.ability.key,
              name: item.ability.name,
              cooldownMs: item.ability.cooldownMs,
              conditionWear: item.ability.conditionWear,
            }
          : null,
      });
    }

    const modelInstalled = model.getInstalled().map((m) => ({
      slot: m.slot,
      key: m.key,
      name: m.name,
      destroyed: m.destroyed,
      condition: {
        current: m.condition.current,
        maximum: m.condition.maximum,
        ratio: m.condition.ratio,
        valid: m.condition.valid,
      },
    }));

    return deepFreeze({
      nowMs,
      selectedSlot,
      terminal: {
        open: terminal.open,
        openType: terminal.openType,
        npcId: terminal.npcId,
        lastRequest: terminal.lastRequest ? { ...terminal.lastRequest } : null,
      },
      slots,
      installedCount: installed.size,
      damagedCount,
      destroyedCount,
      readyAbilityCount,
      feeQuote,
      credits,
      enforceCredits,
      repairCostPerPoint: baseRepairRate,
      destroyedRepairMultiplier: destroyedMultiplier,
      totalEstimatedRepairCost,
      totalRepairSpent,
      modelInstalled,
      catalog: catalogList,
      history: history.map((h) => ({ ...h })),
      lastAction: lastAction ? { ...lastAction } : null,
      limits: { ...limits },
    });
  }

  function emit() {
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Keep runtime resilient to faulty subscriber callbacks.
      }
    }
    return snap;
  }

  function installImplantInternal(rawSlot, rawImplant, { silent = false } = {}) {
    const slot = resolveSlot(rawSlot);
    if (!slot) {
      if (!silent) setLastAction('install', false, 'invalid_slot', 'Unknown cybernetic slot.');
      return fail('invalid_slot', 'Unknown cybernetic slot.');
    }

    const norm = normalizeImplantSpec(rawImplant, limits, baseRepairRate);
    if (!norm.ok) {
      if (!silent) setLastAction('install', false, norm.reason, norm.message);
      return fail(norm.reason, norm.message);
    }
    const spec = norm.spec;

    if (spec.compatibleSlots && !spec.compatibleSlots.includes(slot)) {
      if (!silent) setLastAction('install', false, 'incompatible_slot', 'Implant is not compatible with that slot.');
      return fail('incompatible_slot', 'Implant is not compatible with that slot.');
    }

    // Conflict check: duplicate implant key already installed in another slot.
    for (const [existingSlot, existing] of installed.entries()) {
      if (existing.key === spec.key && existingSlot !== slot) {
        if (!silent) setLastAction('install', false, 'duplicate_implant', 'Implant is already installed in another slot.');
        return fail('duplicate_implant', 'Implant is already installed in another slot.', {
          conflictSlot: existingSlot,
        });
      }
    }

    // Conflict check: slot already occupied unless replace: true.
    const existingInSlot = installed.get(slot);
    if (existingInSlot && !spec.replace) {
      if (!silent) setLastAction('install', false, 'slot_occupied', 'Cybernetic slot already has an implant installed.');
      return fail('slot_occupied', 'Cybernetic slot already has an implant installed.', {
        slot,
        existingKey: existingInSlot.key,
      });
    }

    // Delegate validation & command generation to CyberneticsModel for core slots.
    let modelCommand = null;
    if (CORE_SLOT_SET.has(slot)) {
      const modelRes = model.buildInstall(slot, {
        key: spec.key,
        name: spec.name,
        isCybernetic: true,
        compatibleSlots: spec.compatibleSlots
          ? spec.compatibleSlots.filter((s) => CORE_SLOT_SET.has(s))
          : undefined,
        condition: spec.condition,
        maxCondition: spec.maxCondition,
      });
      if (!modelRes.ok) {
        if (!silent) setLastAction('install', false, modelRes.code, modelRes.message);
        return fail(modelRes.code, modelRes.message);
      }
      modelCommand = modelRes.command;
    }

    const nowMs = readNowMs();
    const record = {
      slot,
      key: spec.key,
      objectId: spec.objectId,
      name: spec.name,
      compatibleSlots: spec.compatibleSlots ? [...spec.compatibleSlots] : null,
      condition: spec.condition,
      maxCondition: spec.maxCondition,
      needsDestroyedOverhaul: spec.condition <= 0,
      repairCostPerPoint: spec.repairCostPerPoint,
      ability: spec.ability ? { ...spec.ability, readyAtMs: 0, activations: 0 } : null,
      installedAtMs: nowMs,
      lastUsedAtMs: null,
      lastRepairedAtMs: null,
    };
    installed.set(slot, record);

    if (!catalog.has(spec.key) && catalog.size < limits.maxCatalog) {
      catalog.set(spec.key, {
        key: spec.key,
        objectId: spec.objectId,
        name: spec.name,
        isCybernetic: true,
        compatibleSlots: spec.compatibleSlots ? [...spec.compatibleSlots] : null,
        condition: spec.condition,
        maxCondition: spec.maxCondition,
        repairCostPerPoint: spec.repairCostPerPoint,
        ability: spec.ability ? { ...spec.ability, readyAtMs: 0, activations: 0 } : null,
      });
    }

    selectedSlot = slot;
    recordHistory({
      action: existingInSlot ? 'replace' : 'install',
      slot,
      implantKey: spec.key,
      detail: `${existingInSlot ? 'Replaced' : 'Installed'} ${spec.name}`,
    });
    setLastAction('install', true, 'ok', `Installed ${spec.name} in ${SLOT_META_BY_ID.get(slot)?.label ?? slot}.`);

    const snap = silent ? null : emit();
    return deepFreeze({
      ok: true,
      slot,
      implantKey: spec.key,
      replaced: Boolean(existingInSlot),
      replacedKey: existingInSlot ? existingInSlot.key : null,
      command: modelCommand
        ? { ...modelCommand }
        : { type: 'cybernetic_install', slot, itemKey: spec.key, seq },
      snapshot: snap ?? undefined,
    });
  }

  function selectSlot(rawSlot) {
    const slot = resolveSlot(rawSlot);
    if (!slot) {
      setLastAction('select_slot', false, 'invalid_slot', 'Unknown cybernetic slot.');
      return fail('invalid_slot', 'Unknown cybernetic slot.');
    }
    selectedSlot = slot;
    setLastAction('select_slot', true, 'ok', `Selected ${SLOT_META_BY_ID.get(slot)?.label ?? slot}.`);
    emit();
    return deepFreeze({ ok: true, slot });
  }

  function installImplant(rawSlot, implant) {
    return installImplantInternal(rawSlot, implant, { silent: false });
  }

  function removeImplant(rawSlot) {
    const slot = resolveSlot(rawSlot);
    if (!slot) {
      setLastAction('remove', false, 'invalid_slot', 'Unknown cybernetic slot.');
      return fail('invalid_slot', 'Unknown cybernetic slot.');
    }
    const cur = installed.get(slot);
    if (!cur) {
      setLastAction('remove', false, 'slot_empty', 'No cybernetic implant installed in slot.');
      return fail('slot_empty', 'No cybernetic implant installed in slot.');
    }

    let modelCommand = null;
    if (CORE_SLOT_SET.has(slot)) {
      const modelRes = model.buildUninstall(slot);
      if (!modelRes.ok) {
        setLastAction('remove', false, modelRes.code, modelRes.message);
        return fail(modelRes.code, modelRes.message);
      }
      modelCommand = modelRes.command;
    }

    installed.delete(slot);
    recordHistory({
      action: 'remove',
      slot,
      implantKey: cur.key,
      detail: `Removed ${cur.name}`,
    });
    setLastAction('remove', true, 'ok', `Removed ${cur.name} from ${SLOT_META_BY_ID.get(slot)?.label ?? slot}.`);
    emit();
    return deepFreeze({
      ok: true,
      slot,
      implantKey: cur.key,
      command: modelCommand
        ? { ...modelCommand }
        : { type: 'cybernetic_uninstall', slot, itemKey: cur.key, seq },
    });
  }

  function repairImplant(rawSlot, rawAmount) {
    const slot = resolveSlot(rawSlot);
    if (!slot) {
      setLastAction('repair', false, 'invalid_slot', 'Unknown cybernetic slot.');
      return fail('invalid_slot', 'Unknown cybernetic slot.');
    }
    const cur = installed.get(slot);
    if (!cur) {
      setLastAction('repair', false, 'slot_empty', 'No cybernetic implant installed in slot.');
      return fail('slot_empty', 'No cybernetic implant installed in slot.');
    }

    const wasDestroyed = cur.condition <= 0;
    const needsOverhaul = wasDestroyed || Boolean(cur.needsDestroyedOverhaul);
    const missing = Math.max(0, cur.maxCondition - cur.condition);
    if (!wasDestroyed && missing === 0) {
      setLastAction('repair', false, 'already_full', 'Cybernetic implant is at full condition.');
      return fail('already_full', 'Cybernetic implant is at full condition.');
    }

    let requested;
    if (rawAmount === undefined || rawAmount === null) {
      requested = missing;
    } else if (!isFiniteNumber(rawAmount) || rawAmount <= 0) {
      setLastAction('repair', false, 'invalid_amount', 'Repair amount must be a finite positive number.');
      return fail('invalid_amount', 'Repair amount must be a finite positive number.');
    } else {
      requested = Math.trunc(rawAmount);
      if (requested <= 0) {
        setLastAction('repair', false, 'invalid_amount', 'Repair amount must be at least 1.');
        return fail('invalid_amount', 'Repair amount must be at least 1.');
      }
    }

    const repaired = Math.min(requested, missing);
    const cost = computeRepairCost(cur, repaired);
    if (enforceCredits && credits !== null && credits < cost) {
      setLastAction('repair', false, 'insufficient_credits', 'Not enough credits to cover repair cost.');
      return fail('insufficient_credits', 'Not enough credits to cover repair cost.', { cost, credits });
    }

    let modelCommand = null;
    if (CORE_SLOT_SET.has(slot)) {
      const modelRes = model.buildRepair(slot);
      if (!modelRes.ok) {
        setLastAction('repair', false, modelRes.code, modelRes.message);
        return fail(modelRes.code, modelRes.message);
      }
      modelCommand = modelRes.command;
    }

    const previousCondition = cur.condition;
    cur.condition = Math.min(cur.maxCondition, cur.condition + repaired);
    if (cur.condition >= cur.maxCondition) {
      cur.needsDestroyedOverhaul = false;
    } else if (needsOverhaul) {
      cur.needsDestroyedOverhaul = true;
    }
    cur.lastRepairedAtMs = readNowMs();
    totalRepairSpent += cost;
    if (credits !== null) {
      credits = Math.max(0, credits - cost);
    }

    if (CORE_SLOT_SET.has(slot)) {
      syncCoreModelEntry(cur);
    }

    recordHistory({
      action: 'repair',
      slot,
      implantKey: cur.key,
      cost,
      amount: repaired,
      detail: `Repaired ${cur.name} +${repaired} (${cost} cr)`,
    });
    setLastAction('repair', true, 'ok', `Repaired ${cur.name} by ${repaired} for ${cost} credits.`);
    emit();
    return deepFreeze({
      ok: true,
      slot,
      implantKey: cur.key,
      previousCondition,
      condition: cur.condition,
      maxCondition: cur.maxCondition,
      repaired,
      remainingMissing: Math.max(0, cur.maxCondition - cur.condition),
      wasDestroyed,
      destroyed: cur.condition <= 0,
      cost,
      totalRepairSpent,
      credits,
      command: modelCommand
        ? { ...modelCommand }
        : { type: 'cybernetic_repair', slot, itemKey: cur.key, seq },
    });
  }

  function applyWearToEntry(entry, wearAmount) {
    if (!isFiniteNumber(wearAmount) || wearAmount <= 0) return 0;
    const delta = Math.trunc(wearAmount);
    if (delta <= 0) return 0;
    const prev = entry.condition;
    entry.condition = Math.max(0, entry.condition - delta);
    if (entry.condition <= 0) entry.needsDestroyedOverhaul = true;
    if (CORE_SLOT_SET.has(entry.slot)) {
      syncCoreModelEntry(entry);
    }
    return prev - entry.condition;
  }

  function triggerImplantAbility(rawSlot) {
    const slot = resolveSlot(rawSlot);
    if (!slot) {
      setLastAction('ability', false, 'invalid_slot', 'Unknown cybernetic slot.');
      return fail('invalid_slot', 'Unknown cybernetic slot.');
    }
    const cur = installed.get(slot);
    if (!cur) {
      setLastAction('ability', false, 'slot_empty', 'No cybernetic implant installed in slot.');
      return fail('slot_empty', 'No cybernetic implant installed in slot.');
    }
    if (cur.condition <= 0) {
      setLastAction('ability', false, 'implant_destroyed', 'Cybernetic implant is destroyed and must be repaired.');
      return fail('implant_destroyed', 'Cybernetic implant is destroyed and must be repaired.');
    }
    if (!cur.ability) {
      setLastAction('ability', false, 'no_ability', 'Installed implant has no active ability.');
      return fail('no_ability', 'Installed implant has no active ability.');
    }

    const nowMs = readNowMs();
    if (nowMs < cur.ability.readyAtMs) {
      const remainingCooldownMs = cur.ability.readyAtMs - nowMs;
      setLastAction('ability', false, 'on_cooldown', `${cur.ability.name} is on cooldown (${remainingCooldownMs} ms).`);
      return fail('on_cooldown', `${cur.ability.name} is on cooldown.`, {
        slot,
        abilityKey: cur.ability.key,
        remainingCooldownMs,
        readyAtMs: cur.ability.readyAtMs,
      });
    }

    cur.ability.readyAtMs = nowMs + cur.ability.cooldownMs;
    cur.ability.activations += 1;
    cur.lastUsedAtMs = nowMs;

    const wearApplied = applyWearToEntry(cur, cur.ability.conditionWear);

    recordHistory({
      action: 'ability',
      slot,
      implantKey: cur.key,
      abilityKey: cur.ability.key,
      wearApplied,
      detail: `Triggered ${cur.ability.name}${wearApplied > 0 ? ` (-${wearApplied} cond)` : ''}`,
    });
    setLastAction('ability', true, 'ok', `Activated ${cur.ability.name}.`);
    emit();
    return deepFreeze({
      ok: true,
      slot,
      implantKey: cur.key,
      abilityKey: cur.ability.key,
      abilityName: cur.ability.name,
      cooldownMs: cur.ability.cooldownMs,
      readyAtMs: cur.ability.readyAtMs,
      remainingCooldownMs: cur.ability.cooldownMs,
      activations: cur.ability.activations,
      wearApplied,
      condition: cur.condition,
      maxCondition: cur.maxCondition,
      destroyed: cur.condition <= 0,
    });
  }

  function setFeeQuote(amount) {
    if (!isFiniteNumber(amount) || amount < 0 || amount > limits.maxFee) {
      setLastAction('fee_quote', false, 'invalid_fee', 'Fee quote must be a finite non-negative number within bounds.');
      return fail('invalid_fee', 'Fee quote must be a finite non-negative number within bounds.');
    }
    feeQuote = Math.trunc(amount);
    recordHistory({
      action: 'fee_quote',
      cost: feeQuote,
      detail: `Fee quote set to ${feeQuote} cr`,
    });
    setLastAction('fee_quote', true, 'ok', `Fee quote set to ${feeQuote} credits.`);
    emit();
    return deepFreeze({ ok: true, feeQuote });
  }

  function findInstalledByKeyOrObjectId(pieceId) {
    if (!pieceId) return null;
    for (const entry of installed.values()) {
      if (entry.key === pieceId || entry.objectId === pieceId) return entry;
    }
    return null;
  }

  function applyChangeRequestMessage(msg) {
    const pieceId = normalizeId(msg.cyberneticPiece) ?? (isSafeKey(msg.cyberneticPiece) ? msg.cyberneticPiece : null);
    const targetId = normalizeId(msg.target ?? msg.npcId);
    const changeType = Number.isInteger(msg.changeType) ? msg.changeType : null;

    terminal = {
      ...terminal,
      npcId: targetId ?? terminal.npcId,
      lastRequest: {
        changeType,
        cyberneticPiece: pieceId,
        target: targetId,
      },
    };

    if (changeType === CYBERNETICS_CHANGE_TYPES.INSTALL && pieceId) {
      let item = catalog.get(pieceId) ?? null;
      if (!item) {
        for (const entry of catalog.values()) {
          if (entry.objectId === pieceId) {
            item = entry;
            break;
          }
        }
      }
      if (item) {
        const targetSlot = (item.compatibleSlots && item.compatibleSlots[0]) ?? selectedSlot;
        const res = installImplantInternal(targetSlot, { ...item, replace: true }, { silent: false });
        return deepFreeze({ ok: res.ok, applied: res.ok, type: msg.type, reason: res.reason ?? 'ok' });
      }
    } else if (changeType === CYBERNETICS_CHANGE_TYPES.UNINSTALL && pieceId) {
      const cur = findInstalledByKeyOrObjectId(pieceId);
      if (cur) {
        const res = removeImplant(cur.slot);
        return deepFreeze({ ok: res.ok, applied: res.ok, type: msg.type, reason: res.reason ?? 'ok' });
      }
    } else if (changeType === CYBERNETICS_CHANGE_TYPES.REPAIR && pieceId) {
      const cur = findInstalledByKeyOrObjectId(pieceId);
      if (cur) {
        const res = repairImplant(cur.slot);
        return deepFreeze({ ok: res.ok, applied: res.ok, type: msg.type, reason: res.reason ?? 'ok' });
      }
    }

    emit();
    return deepFreeze({ ok: true, applied: true, type: msg.type });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) {
      return fail('invalid_message', 'Message must be a plain object.', { applied: false, type: null });
    }
    const type = typeof msg.type === 'string' && !isForbiddenKey(msg.type) ? msg.type : null;
    if (!type) {
      return fail('invalid_message', 'Message missing valid type.', { applied: false, type: null });
    }

    switch (type) {
      case 'CM_cyberneticsOpen': {
        terminal = {
          ...terminal,
          open: true,
          openType: Number.isInteger(msg.openType) ? msg.openType : null,
          npcId: normalizeId(msg.npcId),
        };
        recordHistory({
          action: 'open',
          detail: `Cybernetics terminal opened (type ${terminal.openType ?? 'unknown'})`,
        });
        setLastAction(type, true, 'ok', 'Cybernetics terminal opened.');
        emit();
        return deepFreeze({ ok: true, applied: true, type });
      }

      case 'CM_cyberneticsChangeRequest':
      case 'CM_cyberneticsChangeRequestToNPC': {
        return applyChangeRequestMessage(msg);
      }

      case 'CyberneticsWear':
      case 'ImplantDecay': {
        const slot = resolveSlot(msg.slot);
        if (!slot) return fail('invalid_slot', 'Unknown cybernetic slot.', { applied: false, type });
        const cur = installed.get(slot);
        if (!cur) return fail('slot_empty', 'No cybernetic implant installed in slot.', { applied: false, type });
        if (!isFiniteNumber(msg.amount) || msg.amount <= 0) {
          return fail('invalid_amount', 'Wear amount must be a finite positive number.', { applied: false, type });
        }
        const appliedWear = applyWearToEntry(cur, msg.amount);
        recordHistory({
          action: 'decay',
          slot,
          implantKey: cur.key,
          wearApplied: appliedWear,
          detail: `Condition decayed by ${appliedWear} on ${cur.name}`,
        });
        setLastAction(type, true, 'ok', `Applied ${appliedWear} wear to ${cur.name}.`);
        emit();
        return deepFreeze({ ok: true, applied: true, type, slot, wearApplied: appliedWear, condition: cur.condition });
      }

      case 'BaselinesMessage':
      case 'DeltasMessage': {
        const fields = isPlainObject(msg.fields) ? msg.fields : null;
        if (!fields) return deepFreeze({ ok: true, applied: false, type });

        if (msg.objectType === 'CREO' || msg.wireTag === OBJECT_TAGS.CREO) {
          if (isFiniteNumber(fields.cashBalance) && fields.cashBalance >= 0) {
            credits = Math.trunc(fields.cashBalance);
            setLastAction(type, true, 'ok', 'Credits updated from CREO baseline/delta.');
            emit();
            return deepFreeze({ ok: true, applied: true, type, credits });
          }
          return deepFreeze({ ok: true, applied: false, type });
        }

        if (msg.objectType === 'TANO' || msg.wireTag === OBJECT_TAGS.TANO) {
          const objId = normalizeId(msg.objectId);
          const entry = findInstalledByKeyOrObjectId(objId);
          if (!entry) return deepFreeze({ ok: true, applied: false, type });

          let changed = false;
          if (isFiniteNumber(fields.maxHitPoints) && fields.maxHitPoints > 0 && fields.maxHitPoints <= limits.maxCondition) {
            entry.maxCondition = Math.trunc(fields.maxHitPoints);
            changed = true;
          }
          if (isFiniteNumber(fields.damageTaken) && fields.damageTaken >= 0) {
            entry.condition = Math.max(0, Math.min(entry.maxCondition, entry.maxCondition - Math.trunc(fields.damageTaken)));
            changed = true;
          } else if (isFiniteNumber(fields.condition) && fields.condition >= 0) {
            entry.condition = Math.max(0, Math.min(entry.maxCondition, Math.trunc(fields.condition)));
            changed = true;
          }
          if (changed) {
            if (entry.condition <= 0) entry.needsDestroyedOverhaul = true;
            else if (entry.condition >= entry.maxCondition) entry.needsDestroyedOverhaul = false;
            if (CORE_SLOT_SET.has(entry.slot)) syncCoreModelEntry(entry);
            setLastAction(type, true, 'ok', `Updated condition for ${entry.name} from TANO.`);
            emit();
            return deepFreeze({ ok: true, applied: true, type, slot: entry.slot, condition: entry.condition });
          }
        }
        return deepFreeze({ ok: true, applied: false, type });
      }

      default:
        return deepFreeze({ ok: true, applied: false, type });
    }
  }

  function applyPacket(bytes) {
    const viewBytes = assertPacketBytes(bytes);
    if (viewBytes.byteLength < 6) throw new LoginError('protocol');
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);

    if (cmd === OBJ_CONTROLLER_OPCODE) {
      if (viewBytes.byteLength < 26 || memberCount !== 5) {
        throw new LoginError('protocol');
      }
      const controllerId = dv.getUint32(10, true);
      if (
        controllerId === CYBERNETICS_CONTROLLER_CODES.CM_cyberneticsOpen
        || controllerId === CYBERNETICS_CONTROLLER_CODES.CM_cyberneticsChangeRequest
      ) {
        const parsed = parseParityControllerPayload(controllerId, viewBytes.subarray(26));
        if (!parsed) return deepFreeze({ ok: true, applied: false, type: null, message: null });
        const result = applyMessage(parsed);
        return deepFreeze({ ...result, message: parsed });
      }
      if (controllerId === CYBERNETICS_CONTROLLER_CODES.CM_cyberneticsChangeRequestToNPC) {
        const payload = viewBytes.subarray(26);
        if (payload.byteLength !== 20) throw new LoginError('protocol');
        const pdv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
        const parsed = {
          code: controllerId,
          type: 'CM_cyberneticsChangeRequestToNPC',
          changeType: pdv.getInt32(0, true),
          cyberneticPiece: readInt64LeAsString(pdv, 4),
          target: readInt64LeAsString(pdv, 12),
        };
        const result = applyMessage(parsed);
        return deepFreeze({ ...result, message: parsed });
      }
      return deepFreeze({ ok: true, applied: false, type: null, message: null });
    }

    if (cmd === BASELINES_OPCODE || cmd === DELTAS_OPCODE) {
      const parsed = parseParityObjectMessage(viewBytes);
      if (!parsed) return deepFreeze({ ok: true, applied: false, type: null, message: null });
      const result = applyMessage(parsed);
      return deepFreeze({ ...result, message: parsed });
    }

    const parsed = parseParityMessage(viewBytes);
    if (!parsed) return deepFreeze({ ok: true, applied: false, type: null, message: null });
    const result = applyMessage(parsed);
    return deepFreeze({ ...result, message: parsed });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= limits.maxSubscribers && !subscribers.has(fn)) {
      return () => {};
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    model = new CyberneticsModel();
    installed = new Map();
    catalog = new Map();
    terminal = emptyTerminal();
    selectedSlot = initialSelectedSlot;
    feeQuote = initialFeeQuote;
    credits = initialCredits;
    totalRepairSpent = 0;
    history = [];
    seq = 0;
    lastAction = null;
    seedInitialState();
    setLastAction('reset', true, 'ok', 'Cybernetics runtime reset.');
    return emit();
  }

  seedInitialState();

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectSlot,
    installImplant,
    removeImplant,
    repairImplant,
    triggerImplantAbility,
    setFeeQuote,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

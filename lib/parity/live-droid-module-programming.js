// Live SWG Droid Engineer Module Programming, Chassis & Battery runtime.
// Wired directly to existing SWG parity modules:
//   - SAFE_KEY_RE from ./ui-mediators.js
//   - DroidCommandModel & SWG_DROID_LIMITS from ./ui-mediators-tier6.js
//   - UI_MEDIATOR_MODEL_NAMES, PARITY_OBJECT_TAGS, getParityCoverageSummary from ./index.js
//
// Pure, zero-host-path ESM (browser-safe, zero Node-only APIs).
// Deterministic with injectable opts.clock and explicit nowMs parameters.

import {
  PARITY_OBJECT_TAGS,
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
} from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import {
  DroidCommandModel,
  SWG_DROID_LIMITS,
} from './ui-mediators-tier6.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SLOT_INDEX_RE = /^(?:slot_|cmd_)?(\d{1,3})$/i;

export const DROID_MODULE_LIMITS = Object.freeze({
  maxModuleSlots: 12,
  maxCommandSlots: SWG_DROID_LIMITS.maxSlots,
  maxPhraseLength: 64,
  maxLabelLength: 48,
  maxBatteryCapacity: 100_000,
  maxDrainPerSec: 1_000,
  maxModulePowerDraw: 250,
  maxModuleRating: 100,
  maxStorageBonus: 500,
  maxCooldownMs: 300_000,
  maxHistory: 64,
  maxSubscribers: 32,
});

function freezeModuleSpec(spec) {
  return Object.freeze({
    type: spec.type,
    label: spec.label,
    category: spec.category,
    powerDraw: spec.powerDraw,
    commandSlotsBonus: spec.commandSlotsBonus,
    storageBonus: spec.storageBonus,
    defaultCooldownMs: spec.defaultCooldownMs,
    requiresTarget: Boolean(spec.requiresTarget),
    defaultPhrase: spec.defaultPhrase,
  });
}

export const DROID_MODULE_TYPES = Object.freeze({
  combat: freezeModuleSpec({
    type: 'combat',
    label: 'Combat Module',
    category: 'combat',
    powerDraw: 1.8,
    commandSlotsBonus: 1,
    storageBonus: 0,
    defaultCooldownMs: 2_000,
    requiresTarget: true,
    defaultPhrase: 'attack',
  }),
  crafting: freezeModuleSpec({
    type: 'crafting',
    label: 'Crafting Station Module',
    category: 'utility',
    powerDraw: 1.2,
    commandSlotsBonus: 1,
    storageBonus: 0,
    defaultCooldownMs: 3_000,
    requiresTarget: false,
    defaultPhrase: 'craft',
  }),
  medical: freezeModuleSpec({
    type: 'medical',
    label: 'Medical Support Module',
    category: 'support',
    powerDraw: 1.5,
    commandSlotsBonus: 1,
    storageBonus: 0,
    defaultCooldownMs: 5_000,
    requiresTarget: true,
    defaultPhrase: 'heal',
  }),
  repair: freezeModuleSpec({
    type: 'repair',
    label: 'Structural Repair Module',
    category: 'support',
    powerDraw: 1.4,
    commandSlotsBonus: 1,
    storageBonus: 0,
    defaultCooldownMs: 10_000,
    requiresTarget: true,
    defaultPhrase: 'repair',
  }),
  storage: freezeModuleSpec({
    type: 'storage',
    label: 'Data Storage Module',
    category: 'storage',
    powerDraw: 0.4,
    commandSlotsBonus: 0,
    storageBonus: 10,
    defaultCooldownMs: 1_500,
    requiresTarget: false,
    defaultPhrase: 'open storage',
  }),
  playback: freezeModuleSpec({
    type: 'playback',
    label: 'Playback Module',
    category: 'social',
    powerDraw: 0.3,
    commandSlotsBonus: 1,
    storageBonus: 0,
    defaultCooldownMs: 4_000,
    requiresTarget: false,
    defaultPhrase: 'play track',
  }),
  'auto-repair': freezeModuleSpec({
    type: 'auto-repair',
    label: 'Auto-Repair Module',
    category: 'support',
    powerDraw: 1.6,
    commandSlotsBonus: 0,
    storageBonus: 0,
    defaultCooldownMs: 8_000,
    requiresTarget: false,
    defaultPhrase: 'auto repair',
  }),
  harvest: freezeModuleSpec({
    type: 'harvest',
    label: 'Harvest Module',
    category: 'utility',
    powerDraw: 1.1,
    commandSlotsBonus: 1,
    storageBonus: 5,
    defaultCooldownMs: 5_000,
    requiresTarget: true,
    defaultPhrase: 'harvest',
  }),
  'item-storage': freezeModuleSpec({
    type: 'item-storage',
    label: 'Item Storage Module',
    category: 'storage',
    powerDraw: 0.6,
    commandSlotsBonus: 0,
    storageBonus: 20,
    defaultCooldownMs: 1_500,
    requiresTarget: false,
    defaultPhrase: 'store item',
  }),
  merchant: freezeModuleSpec({
    type: 'merchant',
    label: 'Merchant Barker Module',
    category: 'commerce',
    powerDraw: 0.8,
    commandSlotsBonus: 1,
    storageBonus: 0,
    defaultCooldownMs: 6_000,
    requiresTarget: false,
    defaultPhrase: 'announce wares',
  }),
});

const MODULE_TYPE_LIST = Object.freeze(Object.values(DROID_MODULE_TYPES));
const MODULE_TYPE_MAP = new Map(MODULE_TYPE_LIST.map((spec) => [spec.type, spec]));

function freezeChassisSpec(spec) {
  return Object.freeze({
    id: spec.id,
    name: spec.name,
    category: spec.category,
    moduleSlots: spec.moduleSlots,
    baseCommandSlots: spec.baseCommandSlots,
    batteryCapacity: spec.batteryCapacity,
    baseDrainPerSec: spec.baseDrainPerSec,
    maxStorageCapacity: spec.maxStorageCapacity,
  });
}

export const DROID_CHASSIS_CATALOG = Object.freeze([
  freezeChassisSpec({
    id: 'mse6',
    name: 'MSE-6 Mouse Droid',
    category: 'courier',
    moduleSlots: 2,
    baseCommandSlots: 2,
    batteryCapacity: 120,
    baseDrainPerSec: 0.4,
    maxStorageCapacity: 5,
  }),
  freezeChassisSpec({
    id: 'r2_astromech',
    name: 'R2 Astromech',
    category: 'astromech',
    moduleSlots: 5,
    baseCommandSlots: 4,
    batteryCapacity: 400,
    baseDrainPerSec: 0.8,
    maxStorageCapacity: 20,
  }),
  freezeChassisSpec({
    id: 'r3_astromech',
    name: 'R3 Astromech',
    category: 'astromech',
    moduleSlots: 6,
    baseCommandSlots: 5,
    batteryCapacity: 480,
    baseDrainPerSec: 0.9,
    maxStorageCapacity: 25,
  }),
  freezeChassisSpec({
    id: 'r4_astromech',
    name: 'R4 Astromech',
    category: 'astromech',
    moduleSlots: 6,
    baseCommandSlots: 5,
    batteryCapacity: 520,
    baseDrainPerSec: 1.0,
    maxStorageCapacity: 30,
  }),
  freezeChassisSpec({
    id: 'r5_astromech',
    name: 'R5 Astromech',
    category: 'astromech',
    moduleSlots: 4,
    baseCommandSlots: 3,
    batteryCapacity: 320,
    baseDrainPerSec: 0.7,
    maxStorageCapacity: 15,
  }),
  freezeChassisSpec({
    id: 'eg6_power',
    name: 'EG-6 Power Droid',
    category: 'power',
    moduleSlots: 4,
    baseCommandSlots: 3,
    batteryCapacity: 1_200,
    baseDrainPerSec: 0.5,
    maxStorageCapacity: 10,
  }),
  freezeChassisSpec({
    id: 'probot',
    name: 'Viper Probe Droid',
    category: 'recon',
    moduleSlots: 5,
    baseCommandSlots: 5,
    batteryCapacity: 450,
    baseDrainPerSec: 1.2,
    maxStorageCapacity: 10,
  }),
  freezeChassisSpec({
    id: 'cll8_load_lifter',
    name: 'CLL-8 Load Lifter',
    category: 'utility',
    moduleSlots: 7,
    baseCommandSlots: 4,
    batteryCapacity: 700,
    baseDrainPerSec: 1.4,
    maxStorageCapacity: 60,
  }),
  freezeChassisSpec({
    id: 'le_repair',
    name: 'LE Repair Droid',
    category: 'support',
    moduleSlots: 6,
    baseCommandSlots: 5,
    batteryCapacity: 600,
    baseDrainPerSec: 1.1,
    maxStorageCapacity: 25,
  }),
]);

const CHASSIS_BY_ID = new Map(DROID_CHASSIS_CATALOG.map((spec) => [spec.id, spec]));
const DEFAULT_CHASSIS_ID = 'r2_astromech';

function defaultClock() {
  return 0;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of FORBIDDEN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) return true;
  }
  return false;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round4(value) {
  return Math.round(value * 10_000) / 10_000;
}

function sanitizeLine(input, maxLength = DROID_MODULE_LIMITS.maxLabelLength) {
  if (typeof input !== 'string') return '';
  const cleaned = input
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : DROID_MODULE_LIMITS.maxLabelLength;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function toBoundedInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return clamp(Math.trunc(value), min, max);
}

function parseModuleSlot(slot, maxSlots) {
  if (typeof slot === 'number') {
    if (!Number.isInteger(slot) || slot < 0 || slot >= maxSlots) return null;
    return slot;
  }
  if (typeof slot === 'string') {
    const trimmed = slot.trim();
    if (!isSafeKey(trimmed)) return null;
    const match = /^(?:slot_)?(\d{1,3})$/i.exec(trimmed);
    if (!match) return null;
    const idx = Number(match[1]);
    if (!Number.isInteger(idx) || idx < 0 || idx >= maxSlots) return null;
    return idx;
  }
  return null;
}

function parseCommandSlot(slot, maxSlots) {
  if (typeof slot === 'number') {
    if (!Number.isInteger(slot) || slot < 0 || slot >= maxSlots) {
      return { ok: false, code: 'invalid_command_slot', error: `Command slot must be between 0 and ${maxSlots - 1}.` };
    }
    return { ok: true, slotKey: `cmd_${slot}`, index: slot };
  }
  if (typeof slot === 'string') {
    const trimmed = slot.trim();
    if (!isSafeKey(trimmed)) {
      return { ok: false, code: 'invalid_command_slot', error: 'Invalid or forbidden command slot key.' };
    }
    const idxMatch = SLOT_INDEX_RE.exec(trimmed);
    if (idxMatch) {
      const idx = Number(idxMatch[1]);
      if (!Number.isInteger(idx) || idx < 0 || idx >= maxSlots) {
        return { ok: false, code: 'invalid_command_slot', error: `Command slot index must be between 0 and ${maxSlots - 1}.` };
      }
      return { ok: true, slotKey: trimmed.includes('_') ? trimmed : `cmd_${idx}`, index: idx };
    }
    return { ok: true, slotKey: trimmed, index: null };
  }
  return { ok: false, code: 'invalid_command_slot', error: 'Command slot must be an integer index or safe key.' };
}

function buildParityMeta() {
  const summary = getParityCoverageSummary();
  return deepFreeze({
    hasDroidCommandModel: UI_MEDIATOR_MODEL_NAMES.includes('DroidCommandModel'),
    uiMediatorModels: summary.uiMediatorModels,
    objectTags: PARITY_OBJECT_TAGS.length,
    maxDroidSlots: SWG_DROID_LIMITS.maxSlots,
  });
}

const PARITY_META = buildParityMeta();

export function createDroidModuleProgrammingRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !hasForbiddenOwnKey(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : defaultClock;

  const maxModuleCap = toBoundedInt(options.maxModules, DROID_MODULE_LIMITS.maxModuleSlots, 1, DROID_MODULE_LIMITS.maxModuleSlots);
  const maxCommandCap = toBoundedInt(options.maxCommandSlots, DROID_MODULE_LIMITS.maxCommandSlots, 1, DROID_MODULE_LIMITS.maxCommandSlots);
  const maxBatteryCap = toBoundedInt(options.maxBatteryCapacity, DROID_MODULE_LIMITS.maxBatteryCapacity, 10, DROID_MODULE_LIMITS.maxBatteryCapacity);
  const maxHistory = toBoundedInt(options.maxHistory, DROID_MODULE_LIMITS.maxHistory, 1, DROID_MODULE_LIMITS.maxHistory);
  const maxSubscribers = toBoundedInt(options.maxSubscribers, DROID_MODULE_LIMITS.maxSubscribers, 1, DROID_MODULE_LIMITS.maxSubscribers);

  const initialChassisId = typeof options.initialChassisId === 'string' && CHASSIS_BY_ID.has(options.initialChassisId)
    ? options.initialChassisId
    : DEFAULT_CHASSIS_ID;

  let chassis = CHASSIS_BY_ID.get(initialChassisId);
  const modules = new Map(); // slotIndex (number) -> frozen module entry
  const commandMeta = new Map(); // slotKey (string) -> frozen metadata
  const commandCooldowns = new Map(); // slotKey (string) -> readyAtMs preserved across rebuilds
  let commandModel = new DroidCommandModel({ clock: () => lastTickMs });

  let battery = 0;
  let poweredOn = true;
  let shutdownReason = null;
  let lastTickMs = 0;
  let clockInitialized = false;
  let lastError = null;
  let historySeq = 0;
  const history = [];
  const subscribers = new Set();

  function effectiveModuleSlots() {
    return Math.min(chassis.moduleSlots, maxModuleCap);
  }

  function effectiveMaxBattery() {
    return Math.min(chassis.batteryCapacity, maxBatteryCap);
  }

  function computeDrainBreakdown() {
    const baseDrainPerSec = round4(clamp(chassis.baseDrainPerSec, 0, DROID_MODULE_LIMITS.maxDrainPerSec));
    let moduleDrainPerSec = 0;
    for (const mod of modules.values()) {
      moduleDrainPerSec += mod.powerDraw;
    }
    moduleDrainPerSec = round4(clamp(moduleDrainPerSec, 0, DROID_MODULE_LIMITS.maxDrainPerSec));
    const totalDrainPerSec = round4(clamp(baseDrainPerSec + moduleDrainPerSec, 0, DROID_MODULE_LIMITS.maxDrainPerSec));
    return { baseDrainPerSec, moduleDrainPerSec, totalDrainPerSec };
  }

  function computeCommandSlots() {
    let bonus = 0;
    for (const mod of modules.values()) {
      bonus += mod.commandSlotsBonus;
    }
    return clamp(chassis.baseCommandSlots + bonus, 1, maxCommandCap);
  }

  function computeStorageCapacity() {
    let total = chassis.maxStorageCapacity;
    for (const mod of modules.values()) {
      total += mod.storageBonus;
    }
    return clamp(total, 0, 10_000);
  }

  function readClockNow(explicitNow) {
    const raw = explicitNow !== undefined ? explicitNow : clockFn();
    if (!isFiniteNumber(raw)) return null;
    if (!clockInitialized) {
      clockInitialized = true;
      lastTickMs = raw;
      return raw;
    }
    return raw < lastTickMs ? lastTickMs : raw;
  }

  function recordEvent(kind, detail, atMs = lastTickMs) {
    historySeq += 1;
    history.push(deepFreeze({
      seq: historySeq,
      kind,
      atMs,
      detail,
    }));
    while (history.length > maxHistory) {
      history.shift();
    }
  }

  function setError(code, error, extra = {}) {
    lastError = deepFreeze({ code, error });
    return fail(code, error, extra);
  }

  function clearError() {
    lastError = null;
  }

  function rebuildCommandModel(forceReset = false) {
    const allowedSlots = computeCommandSlots();
    const keys = [...commandMeta.keys()];
    const trimmed = keys.length > allowedSlots;
    if (trimmed) {
      const keep = new Set(keys.slice(0, allowedSlots));
      for (const key of keys) {
        if (!keep.has(key)) {
          commandMeta.delete(key);
          commandCooldowns.delete(key);
        }
      }
    }
    if (!forceReset && !trimmed) {
      commandModel.setStored(!poweredOn);
      return;
    }
    if (!forceReset) {
      const prevSnap = commandModel.getSnapshot({ now: lastTickMs });
      for (const cmd of prevSnap.commands) {
        if (cmd.remainingMs > 0 && commandMeta.has(cmd.slotKey)) {
          const readyAt = lastTickMs + cmd.remainingMs;
          const existing = commandCooldowns.get(cmd.slotKey) ?? 0;
          if (readyAt > existing) commandCooldowns.set(cmd.slotKey, readyAt);
        }
      }
      for (const key of [...commandCooldowns.keys()]) {
        if (!commandMeta.has(key) || commandCooldowns.get(key) <= lastTickMs) {
          commandCooldowns.delete(key);
        }
      }
    }
    const nextModel = new DroidCommandModel({ clock: () => lastTickMs });
    nextModel.setStored(!poweredOn);
    for (const entry of commandMeta.values()) {
      nextModel.setCommand(entry.slotKey, {
        name: entry.phrase,
        cooldownMs: entry.cooldownMs,
        requiresTarget: entry.requiresTarget,
      });
    }
    commandModel = nextModel;
  }

  function initState() {
    chassis = CHASSIS_BY_ID.get(initialChassisId);
    modules.clear();
    commandMeta.clear();
    commandCooldowns.clear();
    const maxBat = effectiveMaxBattery();
    battery = options.initialBattery !== undefined && isFiniteNumber(options.initialBattery)
      ? round4(clamp(options.initialBattery, 0, maxBat))
      : maxBat;
    poweredOn = options.poweredOn !== undefined ? Boolean(options.poweredOn) : battery > 0;
    if (battery <= 0 && poweredOn) {
      poweredOn = false;
      shutdownReason = 'battery_depleted';
    } else {
      shutdownReason = null;
    }
    clockInitialized = false;
    if (isFiniteNumber(options.initialNowMs)) {
      lastTickMs = options.initialNowMs;
      clockInitialized = true;
    } else {
      lastTickMs = 0;
    }
    lastError = null;
    history.length = 0;
    historySeq = 0;
    rebuildCommandModel(true);
  }

  initState();

  function buildSnapshot(nowOverride) {
    const hasOverride = nowOverride !== undefined && isFiniteNumber(nowOverride);
    const effectiveNow = hasOverride
      ? (clockInitialized ? Math.max(lastTickMs, nowOverride) : nowOverride)
      : lastTickMs;

    const { baseDrainPerSec, moduleDrainPerSec, totalDrainPerSec } = computeDrainBreakdown();
    const maxBattery = effectiveMaxBattery();

    let viewBattery = battery;
    let viewPoweredOn = poweredOn;
    let viewShutdownReason = shutdownReason;

    if (hasOverride && clockInitialized && poweredOn && effectiveNow > lastTickMs && totalDrainPerSec > 0) {
      const dtSec = (effectiveNow - lastTickMs) / 1000;
      const drained = totalDrainPerSec * dtSec;
      viewBattery = round4(Math.max(0, battery - drained));
      if (viewBattery <= 0) {
        viewPoweredOn = false;
        viewShutdownReason = 'battery_depleted';
      }
    }

    const slotCount = effectiveModuleSlots();
    const slotViews = [];
    const installedModules = [];
    for (let i = 0; i < slotCount; i += 1) {
      const mod = modules.get(i) ?? null;
      if (mod) installedModules.push(mod);
      slotViews.push({
        slot: i,
        slotKey: `slot_${i}`,
        installed: mod !== null,
        module: mod,
      });
    }

    const modelSnap = commandModel.getSnapshot({ now: effectiveNow });
    const commandViews = modelSnap.commands.map((cmd) => {
      const meta = commandMeta.get(cmd.slotKey);
      const preservedReadyAt = commandCooldowns.get(cmd.slotKey);
      const preservedRemaining = preservedReadyAt !== undefined
        ? Math.max(0, preservedReadyAt - effectiveNow)
        : 0;
      const remainingMs = Math.max(cmd.remainingMs, preservedRemaining);
      return {
        slotKey: cmd.slotKey,
        index: meta?.index ?? null,
        phrase: meta?.phrase ?? cmd.name,
        name: cmd.name,
        cooldownMs: cmd.cooldownMs,
        requiresTarget: cmd.requiresTarget,
        remainingMs,
        ready: remainingMs === 0,
      };
    });

    const batteryRatio = maxBattery > 0 ? round4(clamp(viewBattery / maxBattery, 0, 1)) : 0;
    const batteryPercent = round4(batteryRatio * 100);
    const estimatedRuntimeSec = totalDrainPerSec > 0 ? round4(viewBattery / totalDrainPerSec) : null;

    return deepFreeze({
      chassis: {
        id: chassis.id,
        name: chassis.name,
        category: chassis.category,
        moduleSlots: slotCount,
        baseCommandSlots: chassis.baseCommandSlots,
        batteryCapacity: maxBattery,
        baseDrainPerSec,
        maxStorageCapacity: chassis.maxStorageCapacity,
      },
      chassisCatalog: DROID_CHASSIS_CATALOG,
      moduleTypes: MODULE_TYPE_LIST,
      moduleSlots: slotCount,
      modules: slotViews,
      installedModules,
      installedCount: installedModules.length,
      commandSlots: computeCommandSlots(),
      commandCount: commandViews.length,
      commands: commandViews,
      storageCapacity: computeStorageCapacity(),
      battery: viewBattery,
      maxBattery,
      batteryRatio,
      batteryPercent,
      poweredOn: viewPoweredOn,
      stored: modelSnap.stored,
      shutdownReason: viewShutdownReason,
      baseDrainPerSec,
      moduleDrainPerSec,
      totalDrainPerSec,
      estimatedRuntimeSec,
      lastTickMs,
      nowMs: effectiveNow,
      lastError,
      history: [...history],
      parity: PARITY_META,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function applyShutdown() {
    poweredOn = false;
    shutdownReason = 'battery_depleted';
    commandModel.setStored(true);
    recordEvent('power_shutdown', { reason: shutdownReason, battery });
  }

  function selectChassis(chassisId) {
    if (!isSafeKey(chassisId)) {
      return setError('invalid_chassis', 'Chassis ID is invalid or contains forbidden characters.');
    }
    const next = CHASSIS_BY_ID.get(chassisId);
    if (!next) {
      return setError('unknown_chassis', `Unknown droid chassis: ${chassisId}`);
    }

    chassis = next;
    const slotLimit = effectiveModuleSlots();
    const ejectedSlots = [];
    for (const slotIdx of [...modules.keys()]) {
      if (slotIdx >= slotLimit) {
        modules.delete(slotIdx);
        ejectedSlots.push(slotIdx);
      }
    }

    const maxBat = effectiveMaxBattery();
    if (battery > maxBat) battery = maxBat;

    rebuildCommandModel();
    clearError();
    recordEvent('select_chassis', { chassisId: next.id, ejectedCount: ejectedSlots.length });
    notify();

    return deepFreeze({
      ok: true,
      chassis: {
        id: chassis.id,
        name: chassis.name,
        category: chassis.category,
        moduleSlots: slotLimit,
        baseCommandSlots: chassis.baseCommandSlots,
        batteryCapacity: maxBat,
        baseDrainPerSec: chassis.baseDrainPerSec,
        maxStorageCapacity: chassis.maxStorageCapacity,
      },
      battery,
      maxBattery: maxBat,
      moduleSlots: slotLimit,
      commandSlots: computeCommandSlots(),
      ejectedSlots,
    });
  }

  function installModule(slot, mod) {
    const slotLimit = effectiveModuleSlots();
    const slotIdx = parseModuleSlot(slot, slotLimit);
    if (slotIdx === null) {
      return setError('invalid_slot', `Module slot must be between 0 and ${slotLimit - 1}.`);
    }

    let rawType = null;
    let rawId = null;
    let rawName = null;
    let rawRating = 50;
    let rawPowerDraw = undefined;
    let rawCommandBonus = undefined;
    let rawStorageBonus = undefined;
    let rawCooldownMs = undefined;
    let rawRequiresTarget = undefined;

    if (typeof mod === 'string') {
      rawType = mod.trim();
    } else if (mod && typeof mod === 'object' && !Array.isArray(mod)) {
      if (hasForbiddenOwnKey(mod)) {
        return setError('invalid_module', 'Module definition contains forbidden prototype keys.');
      }
      rawType = typeof mod.type === 'string' ? mod.type.trim() : null;
      if (mod.id !== undefined) {
        if (!isSafeKey(mod.id)) {
          return setError('invalid_module_id', 'Module ID is invalid or contains forbidden characters.');
        }
        rawId = mod.id;
      }
      if (mod.name !== undefined) rawName = mod.name;
      if (mod.rating !== undefined) {
        if (!isFiniteNumber(mod.rating) || mod.rating < 0 || mod.rating > DROID_MODULE_LIMITS.maxModuleRating) {
          return setError('invalid_rating', `Module rating must be a finite number in [0, ${DROID_MODULE_LIMITS.maxModuleRating}].`);
        }
        rawRating = round4(mod.rating);
      }
      if (mod.powerDraw !== undefined) {
        if (!isFiniteNumber(mod.powerDraw) || mod.powerDraw < 0 || mod.powerDraw > DROID_MODULE_LIMITS.maxModulePowerDraw) {
          return setError('invalid_power_draw', `Module powerDraw must be a finite number in [0, ${DROID_MODULE_LIMITS.maxModulePowerDraw}].`);
        }
        rawPowerDraw = round4(mod.powerDraw);
      }
      if (mod.commandSlotsBonus !== undefined) {
        if (!isFiniteNumber(mod.commandSlotsBonus) || mod.commandSlotsBonus < 0 || mod.commandSlotsBonus > DROID_MODULE_LIMITS.maxCommandSlots) {
          return setError('invalid_command_bonus', 'Module commandSlotsBonus must be a non-negative finite number.');
        }
        rawCommandBonus = Math.trunc(mod.commandSlotsBonus);
      }
      if (mod.storageBonus !== undefined) {
        if (!isFiniteNumber(mod.storageBonus) || mod.storageBonus < 0 || mod.storageBonus > DROID_MODULE_LIMITS.maxStorageBonus) {
          return setError('invalid_storage_bonus', 'Module storageBonus must be a non-negative finite number.');
        }
        rawStorageBonus = Math.trunc(mod.storageBonus);
      }
      if (mod.cooldownMs !== undefined) {
        if (!isFiniteNumber(mod.cooldownMs) || mod.cooldownMs < 0 || mod.cooldownMs > DROID_MODULE_LIMITS.maxCooldownMs) {
          return setError('invalid_cooldown', 'Module cooldownMs must be a non-negative finite number.');
        }
        rawCooldownMs = Math.trunc(mod.cooldownMs);
      }
      if (mod.requiresTarget !== undefined) {
        rawRequiresTarget = Boolean(mod.requiresTarget);
      }
    } else {
      return setError('invalid_module', 'Module must be a module type string or specification object.');
    }

    if (!isSafeKey(rawType) || !MODULE_TYPE_MAP.has(rawType)) {
      return setError('unknown_module_type', `Unsupported droid module type: ${String(rawType)}`);
    }

    const spec = MODULE_TYPE_MAP.get(rawType);
    const slotKey = `slot_${slotIdx}`;
    const cleanName = sanitizeLine(rawName ?? spec.label, DROID_MODULE_LIMITS.maxLabelLength) || spec.label;
    const entry = deepFreeze({
      id: rawId ?? `${spec.type}_${slotIdx}`,
      type: spec.type,
      name: cleanName,
      category: spec.category,
      rating: rawRating,
      powerDraw: rawPowerDraw !== undefined ? rawPowerDraw : spec.powerDraw,
      commandSlotsBonus: rawCommandBonus !== undefined ? rawCommandBonus : spec.commandSlotsBonus,
      storageBonus: rawStorageBonus !== undefined ? rawStorageBonus : spec.storageBonus,
      cooldownMs: rawCooldownMs !== undefined ? rawCooldownMs : spec.defaultCooldownMs,
      requiresTarget: rawRequiresTarget !== undefined ? rawRequiresTarget : spec.requiresTarget,
      slot: slotIdx,
      slotKey,
    });

    modules.set(slotIdx, entry);
    rebuildCommandModel();
    clearError();
    recordEvent('install_module', { slot: slotIdx, type: entry.type, id: entry.id });
    notify();

    return deepFreeze({
      ok: true,
      slot: slotIdx,
      slotKey,
      module: entry,
      commandSlots: computeCommandSlots(),
      totalDrainPerSec: computeDrainBreakdown().totalDrainPerSec,
    });
  }

  function removeModule(slot) {
    const slotLimit = effectiveModuleSlots();
    const slotIdx = parseModuleSlot(slot, slotLimit);
    if (slotIdx === null) {
      return setError('invalid_slot', `Module slot must be between 0 and ${slotLimit - 1}.`);
    }
    const existing = modules.get(slotIdx);
    if (!existing) {
      return setError('empty_slot', `Module slot ${slotIdx} is already empty.`);
    }

    modules.delete(slotIdx);
    rebuildCommandModel();
    clearError();
    recordEvent('remove_module', { slot: slotIdx, type: existing.type, id: existing.id });
    notify();

    return deepFreeze({
      ok: true,
      slot: slotIdx,
      slotKey: `slot_${slotIdx}`,
      removed: existing,
      commandSlots: computeCommandSlots(),
      totalDrainPerSec: computeDrainBreakdown().totalDrainPerSec,
    });
  }

  function programCommand(slot, phrase) {
    const allowedSlots = computeCommandSlots();
    const parsed = parseCommandSlot(slot, allowedSlots);
    if (!parsed.ok) {
      return setError(parsed.code, parsed.error);
    }

    if (typeof phrase !== 'string') {
      return setError('invalid_phrase', 'Command phrase must be a string.');
    }
    const cleanPhrase = sanitizeLine(phrase, DROID_MODULE_LIMITS.maxPhraseLength);
    if (!cleanPhrase) {
      return setError('invalid_phrase', 'Command phrase cannot be empty.');
    }

    if (!commandMeta.has(parsed.slotKey) && commandMeta.size >= allowedSlots) {
      return setError('slot_limit_reached', `All ${allowedSlots} command memory slots are currently programmed.`);
    }

    const cooldownMs = 2_000;
    const requiresTarget = false;
    const okSet = commandModel.setCommand(parsed.slotKey, {
      name: cleanPhrase,
      cooldownMs,
      requiresTarget,
    });
    if (!okSet) {
      return setError('command_model_rejected', 'Droid command model rejected command slot.');
    }

    const entry = deepFreeze({
      slotKey: parsed.slotKey,
      index: parsed.index,
      phrase: cleanPhrase,
      cooldownMs,
      requiresTarget,
    });
    commandCooldowns.delete(parsed.slotKey);
    commandMeta.set(parsed.slotKey, entry);
    clearError();
    recordEvent('program_command', { slotKey: entry.slotKey, phrase: entry.phrase });
    notify();

    return deepFreeze({
      ok: true,
      slotKey: entry.slotKey,
      command: entry,
      commandCount: commandMeta.size,
      commandSlots: allowedSlots,
    });
  }

  function rechargeBattery(units) {
    if (!isFiniteNumber(units) || units <= 0 || units > DROID_MODULE_LIMITS.maxBatteryCapacity) {
      return setError('invalid_units', 'Recharge units must be a positive finite number within bounds.');
    }
    const maxBat = effectiveMaxBattery();
    const prev = battery;
    battery = round4(clamp(battery + units, 0, maxBat));
    const added = round4(battery - prev);
    if (battery > 0 && shutdownReason === 'battery_depleted') {
      shutdownReason = null;
    }
    clearError();
    recordEvent('recharge_battery', { requested: round4(units), added, battery });
    notify();

    return deepFreeze({
      ok: true,
      added,
      battery,
      maxBattery: maxBat,
      ratio: maxBat > 0 ? round4(battery / maxBat) : 0,
    });
  }

  function togglePower(on) {
    const nextState = on === undefined ? !poweredOn : Boolean(on);
    if (nextState && battery <= 0) {
      return setError('battery_depleted', 'Cannot power on droid with a depleted battery.');
    }
    poweredOn = nextState;
    if (poweredOn) {
      shutdownReason = null;
    } else if (shutdownReason !== 'battery_depleted') {
      shutdownReason = 'manual_off';
    }
    commandModel.setStored(!poweredOn);
    clearError();
    recordEvent('toggle_power', { poweredOn, battery });
    notify();

    return deepFreeze({
      ok: true,
      poweredOn,
      battery,
      maxBattery: effectiveMaxBattery(),
      shutdownReason,
    });
  }

  function consumePower(units) {
    if (!isFiniteNumber(units) || units <= 0 || units > DROID_MODULE_LIMITS.maxBatteryCapacity) {
      return setError('invalid_units', 'Consume units must be a positive finite number within bounds.');
    }
    const prev = battery;
    battery = round4(Math.max(0, battery - units));
    const consumed = round4(prev - battery);
    let shutdown = false;
    if (battery <= 0 && poweredOn) {
      applyShutdown();
      shutdown = true;
    }
    clearError();
    recordEvent('consume_power', { requested: round4(units), consumed, battery, shutdown });
    notify();

    return deepFreeze({
      ok: true,
      consumed,
      battery,
      maxBattery: effectiveMaxBattery(),
      poweredOn,
      shutdown,
      shutdownReason,
    });
  }

  function tick(nowMs) {
    if (nowMs !== undefined && !isFiniteNumber(nowMs)) {
      return setError('invalid_clock', 'Tick timestamp must be a finite number.');
    }
    const hadInit = clockInitialized;
    const prevMs = lastTickMs;
    const nextNow = readClockNow(nowMs);
    if (nextNow === null) {
      return setError('invalid_clock', 'Clock returned a non-finite timestamp.');
    }
    const dtMs = hadInit ? Math.max(0, nextNow - prevMs) : 0;
    lastTickMs = nextNow;

    let drained = 0;
    let shutdown = false;
    if (poweredOn && dtMs > 0 && battery > 0) {
      const { totalDrainPerSec } = computeDrainBreakdown();
      const rawDrain = totalDrainPerSec * (dtMs / 1000);
      const prevBat = battery;
      battery = round4(Math.max(0, battery - rawDrain));
      drained = round4(prevBat - battery);
      if (battery <= 0) {
        applyShutdown();
        shutdown = true;
      }
    }

    if (drained > 0 || shutdown) {
      notify();
    }

    return deepFreeze({
      ok: true,
      nowMs: lastTickMs,
      dtMs,
      drained,
      battery,
      maxBattery: effectiveMaxBattery(),
      poweredOn,
      shutdown,
      shutdownReason,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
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
    initState();
    notify();
    return deepFreeze({
      ok: true,
      snapshot: buildSnapshot(),
    });
  }

  return Object.freeze({
    selectChassis,
    installModule,
    removeModule,
    programCommand,
    rechargeBattery,
    togglePower,
    consumePower,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

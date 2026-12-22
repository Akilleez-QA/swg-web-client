// Live Smuggler Slicing, Contraband & Lockpick Minigame runtime.
// Pure, zero-host-path ESM (browser/Node-safe, zero Node-only APIs, no DOM globals).
// Reuses sui-page-model.js, ui-mediators.js SAFE_KEY_RE, and lib/parity/index.js.

import {
  SUI_COMMAND_TYPES,
  SuiPageState,
} from './sui-page-model.js';
import {
  SAFE_KEY_RE,
} from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  getParityWireOwner,
} from './index.js';

export const SLICE_TARGET_KINDS = Object.freeze({
  WEAPON: 'weapon',
  ARMOR: 'armor',
  CONTAINER: 'container',
  TERMINAL: 'terminal',
});

export const SLICE_PHASES = Object.freeze({
  IDLE: 'idle',
  ACTIVE: 'active',
  RESOLVED: 'resolved',
  ABORTED: 'aborted',
  LOCKED_OUT: 'locked_out',
});

export const CONTRABAND_CATEGORIES = Object.freeze([
  'spice',
  'weapon_part',
  'sliced_core',
  'forged_doc',
  'imperial_data',
  'rebel_intel',
]);

export const WIRE_COLORS = Object.freeze([
  Object.freeze({ id: 'wire_red', color: 'red', label: 'Red Power Lead' }),
  Object.freeze({ id: 'wire_blue', color: 'blue', label: 'Blue Relay Line' }),
  Object.freeze({ id: 'wire_green', color: 'green', label: 'Green Data Bus' }),
  Object.freeze({ id: 'wire_yellow', color: 'yellow', label: 'Yellow Ground Loop' }),
  Object.freeze({ id: 'wire_white', color: 'white', label: 'White Lock Line' }),
  Object.freeze({ id: 'wire_purple', color: 'purple', label: 'Purple Cipher Trace' }),
  Object.freeze({ id: 'wire_amber', color: 'amber', label: 'Amber Capacitor Feed' }),
  Object.freeze({ id: 'wire_cyan', color: 'cyan', label: 'Cyan Signal Channel' }),
]);

export const PRECISION_CLAMPS = Object.freeze([
  Object.freeze({
    id: 'flow_stabilizer',
    label: 'Flow Stabilizer',
    summary: 'Eliminates one intact decoy wire safely',
    effect: 'eliminate_decoy',
    scoreBonus: 10,
    tierBoost: 0,
    lockoutScale: 1,
    heatScale: 1,
    heatDelta: 0,
    maxUses: 1,
  }),
  Object.freeze({
    id: 'signal_bypass',
    label: 'Signal Bypass',
    summary: 'Probes and reveals the hazard trap wire',
    effect: 'reveal_trap',
    scoreBonus: 5,
    tierBoost: 0,
    lockoutScale: 1,
    heatScale: 1,
    heatDelta: 4,
    maxUses: 1,
  }),
  Object.freeze({
    id: 'molecular_clamp',
    label: 'Molecular Clamp',
    summary: 'Stabilizes bypass output (+1 bonus tier)',
    effect: 'boost_tier',
    scoreBonus: 25,
    tierBoost: 1,
    lockoutScale: 1,
    heatScale: 1,
    heatDelta: 2,
    maxUses: 1,
  }),
  Object.freeze({
    id: 'thermal_shunt',
    label: 'Thermal Shunt',
    summary: 'Halves lockout timer and dampens heat by 40%',
    effect: 'dampen_lockout',
    scoreBonus: 5,
    tierBoost: 0,
    lockoutScale: 0.5,
    heatScale: 0.6,
    heatDelta: 0,
    maxUses: 1,
  }),
]);

export const SLICE_BONUS_TIERS = Object.freeze([
  Object.freeze({ id: 'none', rank: 0, label: 'None', minScore: -Infinity }),
  Object.freeze({ id: 'standard', rank: 1, label: 'Standard', minScore: 0 }),
  Object.freeze({ id: 'enhanced', rank: 2, label: 'Enhanced', minScore: 30 }),
  Object.freeze({ id: 'exceptional', rank: 3, label: 'Exceptional', minScore: 55 }),
  Object.freeze({ id: 'masterwork', rank: 4, label: 'Masterwork', minScore: 80 }),
]);

export const SMUGGLER_SLICING_LIMITS = Object.freeze({
  minWires: 3,
  maxWires: 8,
  maxClampsPerSlice: 2,
  maxHistory: 32,
  maxContraband: 48,
  maxSubscribers: 64,
  maxWarnings: 32,
  maxStringLength: 128,
  defaultLockoutMs: 30_000,
  maxLockoutMs: 300_000,
  maxHeat: 100,
  heatDecayPerSecIdle: 2.0,
  heatDecayPerSecFactionCheck: 0.5,
  inspectionFlagThreshold: 70,
});

const MAX_LIMIT_CAPS = Object.freeze({
  maxWires: 8,
  maxClampsPerSlice: 4,
  maxHistory: 128,
  maxContraband: 256,
  maxSubscribers: 256,
  maxWarnings: 128,
  maxStringLength: 512,
  defaultLockoutMs: 120_000,
  maxHeat: 100,
});

const SUI_WIRE_FILTER = Object.freeze([
  'SuiCreatePageMessage',
  'SuiUpdatePageMessage',
  'SuiForceClosePage',
  'SuiEventNotification',
]);

export const SMUGGLER_SLICING_SUI_WIRE_MESSAGES = Object.freeze(
  PARITY_WIRE_MESSAGE_NAMES
    .filter((name) => SUI_WIRE_FILTER.includes(name))
    .map((name) => Object.freeze({
      name,
      owner: getParityWireOwner(name) ?? 'unknown',
    })),
);

const TARGET_DEFAULTS = Object.freeze({
  weapon: Object.freeze({
    kind: 'weapon',
    label: 'Weapon',
    defaultDifficulty: 2,
    defaultWireCount: 4,
    baseHeat: 4,
    lockoutScale: 1.0,
  }),
  armor: Object.freeze({
    kind: 'armor',
    label: 'Armor',
    defaultDifficulty: 2,
    defaultWireCount: 4,
    baseHeat: 4,
    lockoutScale: 1.0,
  }),
  container: Object.freeze({
    kind: 'container',
    label: 'Container',
    defaultDifficulty: 3,
    defaultWireCount: 5,
    baseHeat: 10,
    lockoutScale: 1.25,
  }),
  terminal: Object.freeze({
    kind: 'terminal',
    label: 'Terminal',
    defaultDifficulty: 4,
    defaultWireCount: 5,
    baseHeat: 18,
    lockoutScale: 1.5,
  }),
});

const BONUS_TABLES = Object.freeze({
  weapon: Object.freeze({
    none: Object.freeze({ stat: 'none', damagePct: 0, speedPct: 0, summary: 'No modification' }),
    standard: Object.freeze({ stat: 'damage_speed', damagePct: 8, speedPct: 5, summary: '+8% damage, +5% speed' }),
    enhanced: Object.freeze({ stat: 'damage_speed', damagePct: 16, speedPct: 10, summary: '+16% damage, +10% speed' }),
    exceptional: Object.freeze({ stat: 'damage_speed', damagePct: 24, speedPct: 15, summary: '+24% damage, +15% speed' }),
    masterwork: Object.freeze({ stat: 'damage_speed', damagePct: 32, speedPct: 20, summary: '+32% damage, +20% speed' }),
  }),
  armor: Object.freeze({
    none: Object.freeze({ stat: 'none', effectivenessPct: 0, encumbranceReductionPct: 0, summary: 'No modification' }),
    standard: Object.freeze({ stat: 'armor_tune', effectivenessPct: 8, encumbranceReductionPct: 10, summary: '+8% effectiveness, -10% encumbrance' }),
    enhanced: Object.freeze({ stat: 'armor_tune', effectivenessPct: 15, encumbranceReductionPct: 18, summary: '+15% effectiveness, -18% encumbrance' }),
    exceptional: Object.freeze({ stat: 'armor_tune', effectivenessPct: 22, encumbranceReductionPct: 26, summary: '+22% effectiveness, -26% encumbrance' }),
    masterwork: Object.freeze({ stat: 'armor_tune', effectivenessPct: 30, encumbranceReductionPct: 35, summary: '+30% effectiveness, -35% encumbrance' }),
  }),
  container: Object.freeze({
    none: Object.freeze({ stat: 'none', unlocked: false, bonusLootSlots: 0, summary: 'Remains locked' }),
    standard: Object.freeze({ stat: 'unlock_loot', unlocked: true, bonusLootSlots: 0, summary: 'Unlocked cleanly' }),
    enhanced: Object.freeze({ stat: 'unlock_loot', unlocked: true, bonusLootSlots: 1, summary: 'Unlocked, +1 bonus loot roll' }),
    exceptional: Object.freeze({ stat: 'unlock_loot', unlocked: true, bonusLootSlots: 2, summary: 'Unlocked, +2 bonus loot rolls' }),
    masterwork: Object.freeze({ stat: 'unlock_loot', unlocked: true, bonusLootSlots: 3, summary: 'Unlocked, +3 bonus loot rolls' }),
  }),
  terminal: Object.freeze({
    none: Object.freeze({ stat: 'none', creditBonusPct: 0, securityBypass: false, summary: 'Access denied' }),
    standard: Object.freeze({ stat: 'mission_payout', creditBonusPct: 15, securityBypass: false, summary: '+15% mission payout' }),
    enhanced: Object.freeze({ stat: 'mission_payout', creditBonusPct: 25, securityBypass: true, summary: '+25% mission payout, alarm delayed' }),
    exceptional: Object.freeze({ stat: 'mission_payout', creditBonusPct: 35, securityBypass: true, summary: '+35% mission payout, trace masked' }),
    masterwork: Object.freeze({ stat: 'mission_payout', creditBonusPct: 50, securityBypass: true, summary: '+50% mission payout, zero trace' }),
  }),
});

const CLAMP_BY_ID = new Map(PRECISION_CLAMPS.map((c) => [c.id, c]));
const CONTRABAND_CATEGORY_SET = new Set(CONTRABAND_CATEGORIES);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function isForbiddenKey(key) {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  return (
    FORBIDDEN_KEYS.has(key)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Reflect.ownKeys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (typeof k === 'string' && isForbiddenKey(k)) {
      return true;
    }
  }
  return false;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !isForbiddenKey(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function sanitizeLabel(input, maxLength, fallback = '') {
  if (typeof input !== 'string') return fallback;
  const wellFormed = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function fnv1a32(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Deterministic wire layout generator (zero Math.random).
 * Produces exactly one 'trap' wire, one 'bypass' wire, and (wireCount - 2) 'decoy' wires.
 */
export function computeWireLayout(targetId, kind, difficulty, wireCount, seed = 'swg-source') {
  const count = clampInt(wireCount, 4, SMUGGLER_SLICING_LIMITS.minWires, SMUGGLER_SLICING_LIMITS.maxWires);
  const key = `${String(seed)}|${String(kind)}|${String(targetId)}|${String(difficulty)}|${count}`;
  const h1 = fnv1a32(key);
  const h2 = fnv1a32(`${key}|bypass`);

  const trapIndex = h1 % count;
  let bypassIndex = h2 % count;
  if (bypassIndex === trapIndex) {
    bypassIndex = (trapIndex + 1 + ((h2 >>> 4) % (count - 1))) % count;
  }

  const wires = [];
  for (let i = 0; i < count; i += 1) {
    const spec = WIRE_COLORS[i];
    const role = i === trapIndex ? 'trap' : (i === bypassIndex ? 'bypass' : 'decoy');
    wires.push(Object.freeze({
      id: spec.id,
      color: spec.color,
      label: spec.label,
      role,
    }));
  }
  return Object.freeze({
    wires: Object.freeze(wires),
    trapIndex,
    bypassIndex,
    wireCount: count,
  });
}

function computeBonusTier(score, tierBoost) {
  let rank = 1; // standard minimum for resolved slice
  for (let i = 0; i < SLICE_BONUS_TIERS.length; i += 1) {
    const tier = SLICE_BONUS_TIERS[i];
    if (tier.rank >= 1 && score >= tier.minScore) {
      rank = tier.rank;
    }
  }
  const boostedRank = clamp(rank + tierBoost, 1, SLICE_BONUS_TIERS.length - 1);
  return SLICE_BONUS_TIERS[boostedRank];
}

function buildSuiSlicePage(pageId, target, wires, nowMs) {
  const commands = [
    {
      type: SUI_COMMAND_TYPES.SCT_addChildWidget,
      parametersNarrow: ['', 'Page', 'SlicingMinigame'],
      parametersWide: [],
    },
    {
      type: SUI_COMMAND_TYPES.SCT_setProperty,
      parametersNarrow: ['bg.caption.lblTitle', 'Text'],
      parametersWide: [`Slice: ${target.label}`],
    },
    {
      type: SUI_COMMAND_TYPES.SCT_addChildWidget,
      parametersNarrow: ['comp', 'List', 'lstWires'],
      parametersWide: [],
    },
    {
      type: SUI_COMMAND_TYPES.SCT_clearDataSource,
      parametersNarrow: ['comp.lstWires.dataList'],
      parametersWide: [],
    },
  ];
  for (let i = 0; i < wires.length; i += 1) {
    commands.push({
      type: SUI_COMMAND_TYPES.SCT_addDataItem,
      parametersNarrow: ['comp.lstWires.dataList', wires[i].id],
      parametersWide: [wires[i].label],
    });
  }
  commands.push({
    type: SUI_COMMAND_TYPES.SCT_subscribeToEvent,
    parametersNarrow: ['btnOk', '1', 'onSliceChoice', 'comp.lstWires', 'SelectedRow'],
    parametersWide: [],
  });
  return new SuiPageState(
    {
      pageId,
      pageName: 'Script.listBox',
      commands,
      associatedObjectId: target.associatedObjectId || '0',
      associatedLocation: { x: 0, y: 0, z: 0 },
      maxRangeFromObject: 0,
    },
    { nowMs },
  );
}

function summarizeSuiPage(suiPage) {
  if (!suiPage) return null;
  return {
    pageId: suiPage.pageId,
    pageName: suiPage.pageName,
    subscriptionCount: suiPage.subscriptionCount,
    createdAtMs: suiPage.createdAtMs,
    updatedAtMs: suiPage.updatedAtMs,
    commandTypesUsed: [
      SUI_COMMAND_TYPES.SCT_addChildWidget,
      SUI_COMMAND_TYPES.SCT_setProperty,
      SUI_COMMAND_TYPES.SCT_clearDataSource,
      SUI_COMMAND_TYPES.SCT_addDataItem,
      SUI_COMMAND_TYPES.SCT_subscribeToEvent,
    ],
  };
}

function buildLimits(opts) {
  return Object.freeze({
    maxWires: clampInt(opts.maxWires, SMUGGLER_SLICING_LIMITS.maxWires, SMUGGLER_SLICING_LIMITS.minWires, MAX_LIMIT_CAPS.maxWires),
    maxClampsPerSlice: clampInt(opts.maxClampsPerSlice, SMUGGLER_SLICING_LIMITS.maxClampsPerSlice, 1, MAX_LIMIT_CAPS.maxClampsPerSlice),
    maxHistory: clampInt(opts.maxHistory, SMUGGLER_SLICING_LIMITS.maxHistory, 1, MAX_LIMIT_CAPS.maxHistory),
    maxContraband: clampInt(opts.maxContraband, SMUGGLER_SLICING_LIMITS.maxContraband, 1, MAX_LIMIT_CAPS.maxContraband),
    maxSubscribers: clampInt(opts.maxSubscribers, SMUGGLER_SLICING_LIMITS.maxSubscribers, 1, MAX_LIMIT_CAPS.maxSubscribers),
    maxWarnings: clampInt(opts.maxWarnings, SMUGGLER_SLICING_LIMITS.maxWarnings, 1, MAX_LIMIT_CAPS.maxWarnings),
    maxStringLength: clampInt(opts.maxStringLength, SMUGGLER_SLICING_LIMITS.maxStringLength, 16, MAX_LIMIT_CAPS.maxStringLength),
    defaultLockoutMs: isFiniteNumber(opts.defaultLockoutMs) && opts.defaultLockoutMs >= 0
      ? Math.min(Math.trunc(opts.defaultLockoutMs), MAX_LIMIT_CAPS.defaultLockoutMs)
      : SMUGGLER_SLICING_LIMITS.defaultLockoutMs,
    maxHeat: SMUGGLER_SLICING_LIMITS.maxHeat,
  });
}

export function createSmugglerSlicingRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const limits = buildLimits(options);
  const seed = typeof options.seed === 'string' && options.seed.length > 0
    ? sanitizeLabel(options.seed, 64, 'swg-source')
    : (isFiniteNumber(options.seed) ? String(options.seed) : 'swg-source');
  const smugglerSkill = isFiniteNumber(options.smugglerSkill)
    ? clamp(Math.trunc(options.smugglerSkill), 0, 100)
    : 50;
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.nowMs) ? options.nowMs : 0;

  let lastNowMs = initialNowMs;
  let phase = SLICE_PHASES.IDLE;
  let activeSlice = null;
  let lastOutcome = null;
  let lockoutUntilMs = 0;
  let lockoutReason = null;
  let heat = 0;
  let factionCheck = options.factionCheck === true;
  let inspectionCount = 0;
  let evadedCount = 0;
  let flaggedCount = 0;
  let sliceSeq = 0;
  let contrabandSeq = 0;
  let totalResolved = 0;
  let totalFailed = 0;
  let totalAborted = 0;
  let suiPageSeq = 0x2000;
  let history = [];
  let contraband = [];
  let warnings = [];
  const listeners = new Set();

  function readNow(overrideNowMs) {
    if (overrideNowMs !== undefined) {
      if (!isFiniteNumber(overrideNowMs)) return null;
      return overrideNowMs;
    }
    if (clockFn) {
      const val = clockFn();
      if (!isFiniteNumber(val)) return lastNowMs;
      return Math.max(lastNowMs, val);
    }
    return lastNowMs;
  }

  function addWarning(code, detail, nowMs) {
    const entry = {
      code: String(code),
      detail: sanitizeLabel(String(detail ?? ''), limits.maxStringLength, ''),
      atMs: isFiniteNumber(nowMs) ? nowMs : lastNowMs,
    };
    warnings.push(entry);
    if (warnings.length > limits.maxWarnings) {
      warnings = warnings.slice(warnings.length - limits.maxWarnings);
    }
  }

  function pushHistory(entry) {
    history.push(entry);
    if (history.length > limits.maxHistory) {
      history = history.slice(history.length - limits.maxHistory);
    }
  }

  function computeDecayedHeat(currentHeat, elapsedMs, isFactionCheck) {
    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || currentHeat <= 0) {
      return clamp(currentHeat, 0, limits.maxHeat);
    }
    const rate = isFactionCheck
      ? SMUGGLER_SLICING_LIMITS.heatDecayPerSecFactionCheck
      : SMUGGLER_SLICING_LIMITS.heatDecayPerSecIdle;
    return clamp(round1(currentHeat - (elapsedMs / 1000) * rate), 0, limits.maxHeat);
  }

  function applyElapsed(targetNowMs) {
    let changed = false;
    if (targetNowMs > lastNowMs) {
      const elapsed = targetNowMs - lastNowMs;
      const nextHeat = computeDecayedHeat(heat, elapsed, factionCheck);
      if (nextHeat !== heat) {
        heat = nextHeat;
        changed = true;
      }
      lastNowMs = targetNowMs;
    }
    if (phase === SLICE_PHASES.LOCKED_OUT && targetNowMs >= lockoutUntilMs) {
      phase = SLICE_PHASES.IDLE;
      lockoutUntilMs = 0;
      lockoutReason = null;
      changed = true;
    }
    return changed;
  }

  function buildWirePublicView(wire) {
    return {
      id: wire.id,
      color: wire.color,
      label: wire.label,
      state: wire.state,
      hint: wire.hint,
      cutOrder: wire.cutOrder,
    };
  }

  function buildClampPublicView() {
    return PRECISION_CLAMPS.map((spec) => {
      const usedCount = activeSlice ? (activeSlice.clampsUsed.get(spec.id) ?? 0) : 0;
      const totalClamps = activeSlice ? activeSlice.totalClampsUsed : 0;
      const canApply = Boolean(
        activeSlice
        && phase === SLICE_PHASES.ACTIVE
        && usedCount < spec.maxUses
        && totalClamps < limits.maxClampsPerSlice,
      );
      return {
        id: spec.id,
        label: spec.label,
        summary: spec.summary,
        effect: spec.effect,
        scoreBonus: spec.scoreBonus,
        tierBoost: spec.tierBoost,
        heatDelta: spec.heatDelta,
        usedCount,
        maxUses: spec.maxUses,
        remainingUses: Math.max(0, spec.maxUses - usedCount),
        canApply,
      };
    });
  }

  function computeEffectiveHeatLevel(value) {
    if (value >= SMUGGLER_SLICING_LIMITS.inspectionFlagThreshold) return 'critical';
    if (value >= 35) return 'elevated';
    return 'low';
  }

  function buildSnapshotInternal(evalNowMs) {
    const nowMs = isFiniteNumber(evalNowMs) && evalNowMs >= lastNowMs ? evalNowMs : lastNowMs;
    const elapsedMs = Math.max(0, nowMs - lastNowMs);
    const viewHeat = computeDecayedHeat(heat, elapsedMs, factionCheck);
    const viewLockedOut = phase === SLICE_PHASES.LOCKED_OUT && nowMs < lockoutUntilMs;
    const viewPhase = phase === SLICE_PHASES.LOCKED_OUT && !viewLockedOut ? SLICE_PHASES.IDLE : phase;
    const lockoutRemainingMs = viewLockedOut ? Math.max(0, Math.round(lockoutUntilMs - nowMs)) : 0;

    let activeView = null;
    if (activeSlice) {
      const decoyTotal = activeSlice.wires.filter((w) => w.role === 'decoy').length;
      const decoyCleared = activeSlice.wires.filter((w) => w.role === 'decoy' && (w.state === 'cut' || w.state === 'eliminated')).length;
      const bypassCut = activeSlice.wires.some((w) => w.role === 'bypass' && w.state === 'cut');
      const remainingIntact = activeSlice.wires.filter((w) => w.state === 'intact').length;
      const readyToResolve = bypassCut || (decoyCleared === decoyTotal && decoyTotal > 0);
      const progressRatio = decoyTotal > 0
        ? clamp(bypassCut ? 1 : round1((decoyCleared / decoyTotal) * 100) / 100, 0, 1)
        : (bypassCut ? 1 : 0);

      activeView = {
        sliceId: activeSlice.sliceId,
        target: {
          id: activeSlice.target.id,
          kind: activeSlice.target.kind,
          label: activeSlice.target.label,
          difficulty: activeSlice.target.difficulty,
          skillLevel: activeSlice.target.skillLevel,
        },
        startedAtMs: activeSlice.startedAtMs,
        wires: activeSlice.wires.map(buildWirePublicView),
        wireCount: activeSlice.wires.length,
        wiresCut: activeSlice.cutCount,
        decoyTotal,
        decoyCleared,
        remainingIntact,
        bypassFound: bypassCut,
        readyToResolve,
        progressRatio,
        clampsUsed: [...activeSlice.clampsUsed.entries()].map(([id, count]) => ({ id, count })),
        totalClampsUsed: activeSlice.totalClampsUsed,
        maxClampsPerSlice: limits.maxClampsPerSlice,
        scorePreview: activeSlice.score,
        tierBoost: activeSlice.tierBoost,
        lockoutScale: activeSlice.lockoutScale,
        heatScale: activeSlice.heatScale,
        projectedTier: computeBonusTier(activeSlice.score, activeSlice.tierBoost).id,
        suiPage: summarizeSuiPage(activeSlice.suiPage),
      };
    }

    const evasionRating = clamp(
      Math.round(smugglerSkill * 0.8 + (factionCheck ? -15 : 15) + (100 - viewHeat) * 0.2),
      0,
      100,
    );

    const snapshot = {
      nowMs,
      phase: viewPhase,
      lockedOut: viewLockedOut,
      lockoutUntilMs: viewLockedOut ? lockoutUntilMs : 0,
      lockoutRemainingMs,
      lockoutReason: viewLockedOut ? lockoutReason : null,
      activeSlice: activeView,
      clamps: buildClampPublicView(),
      lastOutcome: lastOutcome ? { ...lastOutcome, bonus: lastOutcome.bonus ? { ...lastOutcome.bonus } : null } : null,
      heat: viewHeat,
      maxHeat: limits.maxHeat,
      heatLevel: computeEffectiveHeatLevel(viewHeat),
      factionCheck,
      evasionRating,
      inspectionCount,
      evadedCount,
      flaggedCount,
      contraband: contraband.map((entry) => ({ ...entry })),
      contrabandCount: contraband.length,
      history: history.map((entry) => ({ ...entry, bonus: entry.bonus ? { ...entry.bonus } : null })),
      stats: {
        totalResolved,
        totalFailed,
        totalAborted,
        sliceSeq,
        smugglerSkill,
      },
      warnings: warnings.map((w) => ({ ...w })),
      limits: { ...limits },
      suiWireBacking: SMUGGLER_SLICING_SUI_WIRE_MESSAGES.map((m) => ({ ...m })),
    };

    return deepFreeze(snapshot);
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = buildSnapshotInternal(lastNowMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Keep runtime resilient to faulty subscriber callbacks.
      }
    }
  }

  function failResult(reason, extra = {}) {
    return deepFreeze({
      ok: false,
      reason,
      ...extra,
      snapshot: buildSnapshotInternal(lastNowMs),
    });
  }

  function okResult(extra = {}) {
    const snapshot = buildSnapshotInternal(lastNowMs);
    emit();
    return deepFreeze({
      ok: true,
      ...extra,
      snapshot,
    });
  }

  function startSlice(targetInput) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'startSlice clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (phase === SLICE_PHASES.LOCKED_OUT && lastNowMs < lockoutUntilMs) {
      return failResult('locked_out', {
        lockoutRemainingMs: Math.max(0, Math.round(lockoutUntilMs - lastNowMs)),
      });
    }
    if (phase === SLICE_PHASES.ACTIVE && activeSlice) {
      return failResult('already_active');
    }
    if (!isPlainObject(targetInput) || hasForbiddenOwnKey(targetInput)) {
      addWarning('invalid_target', 'target must be a safe plain object', lastNowMs);
      return failResult('invalid_target');
    }

    const rawKind = typeof targetInput.kind === 'string' ? targetInput.kind.trim().toLowerCase() : '';
    const spec = TARGET_DEFAULTS[rawKind];
    if (!spec) {
      addWarning('invalid_target_kind', String(targetInput.kind ?? ''), lastNowMs);
      return failResult('invalid_target_kind');
    }

    const rawId = targetInput.id;
    let targetId;
    if (rawId === undefined) {
      targetId = `${spec.kind}_${sliceSeq + 1}`;
    } else if (!isSafeKey(rawId)) {
      addWarning('invalid_target_id', String(rawId), lastNowMs);
      return failResult('invalid_target_id');
    } else {
      targetId = rawId;
    }

    const label = sanitizeLabel(
      targetInput.label,
      limits.maxStringLength,
      `${spec.label} ${sliceSeq + 1}`,
    );

    let difficulty = spec.defaultDifficulty;
    if (targetInput.difficulty !== undefined) {
      if (!isFiniteNumber(targetInput.difficulty)) {
        addWarning('invalid_difficulty', 'non-finite difficulty', lastNowMs);
        return failResult('invalid_difficulty');
      }
      difficulty = clamp(Math.trunc(targetInput.difficulty), 1, 5);
    }

    let skillLevel = smugglerSkill;
    if (targetInput.skillLevel !== undefined) {
      if (!isFiniteNumber(targetInput.skillLevel)) {
        addWarning('invalid_skill_level', 'non-finite skillLevel', lastNowMs);
        return failResult('invalid_skill_level');
      }
      skillLevel = clamp(Math.trunc(targetInput.skillLevel), 0, 100);
    }

    let wireCount = spec.defaultWireCount;
    if (targetInput.wireCount !== undefined) {
      if (!isFiniteNumber(targetInput.wireCount)) {
        addWarning('invalid_wire_count', 'non-finite wireCount', lastNowMs);
        return failResult('invalid_wire_count');
      }
      wireCount = clamp(Math.trunc(targetInput.wireCount), SMUGGLER_SLICING_LIMITS.minWires, limits.maxWires);
    } else {
      wireCount = clamp(spec.defaultWireCount + (difficulty >= 5 ? 1 : 0), SMUGGLER_SLICING_LIMITS.minWires, limits.maxWires);
    }

    sliceSeq += 1;
    suiPageSeq += 1;

    const layoutSeed = `${seed}|seq:${sliceSeq}`;
    const layout = computeWireLayout(targetId, spec.kind, difficulty, wireCount, layoutSeed);
    const wires = layout.wires.map((w) => ({
      id: w.id,
      color: w.color,
      label: w.label,
      role: w.role,
      state: 'intact',
      hint: 'unknown',
      cutOrder: null,
    }));

    const target = {
      id: targetId,
      kind: spec.kind,
      label,
      difficulty,
      skillLevel,
      baseHeat: spec.baseHeat,
      lockoutScale: spec.lockoutScale,
      associatedObjectId: typeof targetInput.associatedObjectId === 'string' ? targetInput.associatedObjectId : '0',
    };

    const suiPage = buildSuiSlicePage(suiPageSeq, target, wires, lastNowMs);

    activeSlice = {
      sliceId: `slice_${sliceSeq}`,
      target,
      startedAtMs: lastNowMs,
      wires,
      cutCount: 0,
      clampsUsed: new Map(),
      totalClampsUsed: 0,
      score: Math.round(skillLevel * 0.2),
      tierBoost: 0,
      lockoutScale: 1,
      heatScale: 1,
      suiPage,
    };

    phase = SLICE_PHASES.ACTIVE;
    lockoutUntilMs = 0;
    lockoutReason = null;

    return okResult({ sliceId: activeSlice.sliceId });
  }

  function applyHeatDelta(delta) {
    if (!isFiniteNumber(delta) || delta === 0) return;
    heat = clamp(round1(heat + delta), 0, limits.maxHeat);
  }

  function finalizeLockout(reason, durationMs, heatGain) {
    const clampedDuration = clamp(Math.round(durationMs), 0, SMUGGLER_SLICING_LIMITS.maxLockoutMs);
    lockoutUntilMs = lastNowMs + clampedDuration;
    lockoutReason = reason;
    phase = clampedDuration > 0 ? SLICE_PHASES.LOCKED_OUT : SLICE_PHASES.ABORTED;
    applyHeatDelta(heatGain);

    const outcome = {
      sliceId: activeSlice.sliceId,
      targetId: activeSlice.target.id,
      kind: activeSlice.target.kind,
      label: activeSlice.target.label,
      difficulty: activeSlice.target.difficulty,
      outcome: reason === 'aborted' ? 'aborted' : 'failed',
      bonusTier: 'none',
      bonus: { ...BONUS_TABLES[activeSlice.target.kind].none },
      clampsUsed: activeSlice.totalClampsUsed,
      wiresCut: activeSlice.cutCount,
      lockoutMs: clampedDuration,
      heatDelta: round1(heatGain),
      atMs: lastNowMs,
    };
    lastOutcome = outcome;
    pushHistory(outcome);
    if (reason === 'aborted') {
      totalAborted += 1;
    } else {
      totalFailed += 1;
    }
    activeSlice = null;
    return outcome;
  }

  function cutWire(wireId) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'cutWire clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (phase === SLICE_PHASES.LOCKED_OUT && lastNowMs < lockoutUntilMs) {
      return failResult('locked_out', {
        lockoutRemainingMs: Math.max(0, Math.round(lockoutUntilMs - lastNowMs)),
      });
    }
    if (phase !== SLICE_PHASES.ACTIVE || !activeSlice) {
      return failResult('no_active_slice');
    }
    if (!isSafeKey(wireId)) {
      addWarning('invalid_wire_id', String(wireId ?? ''), lastNowMs);
      return failResult('invalid_wire_id');
    }

    const wire = activeSlice.wires.find((w) => w.id === wireId);
    if (!wire) {
      addWarning('unknown_wire', wireId, lastNowMs);
      return failResult('unknown_wire');
    }
    if (wire.state !== 'intact') {
      return failResult('wire_already_handled');
    }

    activeSlice.cutCount += 1;
    wire.state = 'cut';
    wire.cutOrder = activeSlice.cutCount;

    if (wire.role === 'trap') {
      wire.hint = 'hazard';
      const difficultyFactor = 0.75 + activeSlice.target.difficulty * 0.25;
      const lockoutMs = limits.defaultLockoutMs
        * activeSlice.target.lockoutScale
        * difficultyFactor
        * activeSlice.lockoutScale;
      const heatGain = activeSlice.target.baseHeat
        * (factionCheck ? 2.0 : 1.25)
        * activeSlice.heatScale;
      const outcome = finalizeLockout('trap_triggered', lockoutMs, heatGain);
      return okResult({
        wireId,
        wireOutcome: 'trap',
        triggeredLockout: true,
        lockoutMs: outcome.lockoutMs,
        outcome,
      });
    }

    if (wire.role === 'bypass') {
      wire.hint = 'hot';
      activeSlice.score += 20;
      for (let i = 0; i < activeSlice.wires.length; i += 1) {
        const other = activeSlice.wires[i];
        if (other.id !== wire.id && other.role === 'decoy' && other.state === 'intact') {
          other.state = 'eliminated';
          other.hint = 'safe';
        }
      }
      return okResult({
        wireId,
        wireOutcome: 'bypass',
        readyToResolve: true,
      });
    }

    // Decoy wire cut cleanly: eliminate it and boost precision score.
    wire.hint = 'safe';
    activeSlice.score += 12;
    const decoyTotal = activeSlice.wires.filter((w) => w.role === 'decoy').length;
    const decoyCleared = activeSlice.wires.filter((w) => w.role === 'decoy' && (w.state === 'cut' || w.state === 'eliminated')).length;
    const readyToResolve = decoyCleared === decoyTotal;

    // When only trap & bypass remain intact, mark the remaining non-hazard clue as hot.
    if (readyToResolve) {
      for (let i = 0; i < activeSlice.wires.length; i += 1) {
        const w = activeSlice.wires[i];
        if (w.state === 'intact' && w.role === 'bypass') {
          w.hint = 'hot';
        } else if (w.state === 'intact' && w.role === 'trap') {
          w.hint = 'hazard';
        }
      }
    }

    return okResult({
      wireId,
      wireOutcome: 'decoy',
      readyToResolve,
    });
  }

  function applyPrecisionClamp(clampId) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'applyPrecisionClamp clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (phase === SLICE_PHASES.LOCKED_OUT && lastNowMs < lockoutUntilMs) {
      return failResult('locked_out', {
        lockoutRemainingMs: Math.max(0, Math.round(lockoutUntilMs - lastNowMs)),
      });
    }
    if (phase !== SLICE_PHASES.ACTIVE || !activeSlice) {
      return failResult('no_active_slice');
    }
    if (!isSafeKey(clampId)) {
      addWarning('invalid_clamp_id', String(clampId ?? ''), lastNowMs);
      return failResult('invalid_clamp_id');
    }

    const spec = CLAMP_BY_ID.get(clampId);
    if (!spec) {
      addWarning('unknown_clamp', clampId, lastNowMs);
      return failResult('unknown_clamp');
    }

    const usedCount = activeSlice.clampsUsed.get(spec.id) ?? 0;
    if (usedCount >= spec.maxUses) {
      return failResult('clamp_already_used');
    }
    if (activeSlice.totalClampsUsed >= limits.maxClampsPerSlice) {
      return failResult('clamp_limit_reached');
    }

    activeSlice.clampsUsed.set(spec.id, usedCount + 1);
    activeSlice.totalClampsUsed += 1;
    activeSlice.score += spec.scoreBonus;
    activeSlice.tierBoost += spec.tierBoost;
    activeSlice.lockoutScale *= spec.lockoutScale;
    activeSlice.heatScale *= spec.heatScale;

    let effectDetail = spec.effect;
    let affectedWireId = null;

    if (spec.effect === 'eliminate_decoy') {
      const candidate = activeSlice.wires.find((w) => w.state === 'intact' && w.role === 'decoy');
      if (candidate) {
        candidate.state = 'eliminated';
        candidate.hint = 'safe';
        affectedWireId = candidate.id;
        effectDetail = `eliminated:${candidate.id}`;
      } else {
        effectDetail = 'no_decoy_remaining';
      }
    } else if (spec.effect === 'reveal_trap') {
      const trapWire = activeSlice.wires.find((w) => w.role === 'trap');
      if (trapWire) {
        trapWire.hint = 'hazard';
        affectedWireId = trapWire.id;
        effectDetail = `revealed_trap:${trapWire.id}`;
      }
    }

    if (spec.heatDelta > 0) {
      applyHeatDelta(spec.heatDelta * (factionCheck ? 1.5 : 1) * activeSlice.heatScale);
    }

    return okResult({
      clampId: spec.id,
      effect: effectDetail,
      affectedWireId,
    });
  }

  function resolveSlice() {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'resolveSlice clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (phase === SLICE_PHASES.LOCKED_OUT && lastNowMs < lockoutUntilMs) {
      return failResult('locked_out', {
        lockoutRemainingMs: Math.max(0, Math.round(lockoutUntilMs - lastNowMs)),
      });
    }
    if (phase !== SLICE_PHASES.ACTIVE || !activeSlice) {
      return failResult('no_active_slice');
    }

    const decoyTotal = activeSlice.wires.filter((w) => w.role === 'decoy').length;
    const decoyCleared = activeSlice.wires.filter((w) => w.role === 'decoy' && (w.state === 'cut' || w.state === 'eliminated')).length;
    const bypassCut = activeSlice.wires.some((w) => w.role === 'bypass' && w.state === 'cut');

    if (!bypassCut && decoyCleared < decoyTotal) {
      return failResult('circuit_incomplete');
    }

    const tier = computeBonusTier(activeSlice.score, activeSlice.tierBoost);
    const bonus = { ...BONUS_TABLES[activeSlice.target.kind][tier.id] };
    const heatGain = round1(
      activeSlice.target.baseHeat
      * (factionCheck ? 1.75 : 1.0)
      * activeSlice.heatScale,
    );
    applyHeatDelta(heatGain);

    const outcome = {
      sliceId: activeSlice.sliceId,
      targetId: activeSlice.target.id,
      kind: activeSlice.target.kind,
      label: activeSlice.target.label,
      difficulty: activeSlice.target.difficulty,
      outcome: 'success',
      bonusTier: tier.id,
      bonus,
      score: activeSlice.score,
      clampsUsed: activeSlice.totalClampsUsed,
      wiresCut: activeSlice.cutCount,
      lockoutMs: 0,
      heatDelta: heatGain,
      atMs: lastNowMs,
    };

    lastOutcome = outcome;
    pushHistory(outcome);
    totalResolved += 1;
    activeSlice = null;
    phase = SLICE_PHASES.RESOLVED;

    return okResult({ outcome });
  }

  function abortSlice() {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'abortSlice clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (phase !== SLICE_PHASES.ACTIVE || !activeSlice) {
      return failResult('no_active_slice');
    }

    const lockoutMs = activeSlice.cutCount > 0
      ? limits.defaultLockoutMs * 0.25 * activeSlice.lockoutScale
      : 0;
    const heatGain = activeSlice.cutCount > 0
      ? round1(activeSlice.target.baseHeat * 0.5 * activeSlice.heatScale)
      : 0;

    const outcome = finalizeLockout('aborted', lockoutMs, heatGain);
    return okResult({
      aborted: true,
      lockoutMs: outcome.lockoutMs,
      outcome,
    });
  }

  function recordContraband(itemInput) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'recordContraband clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (!isPlainObject(itemInput) || hasForbiddenOwnKey(itemInput)) {
      addWarning('invalid_contraband', 'item must be a safe plain object', lastNowMs);
      return failResult('invalid_contraband');
    }

    let itemId;
    if (itemInput.id === undefined) {
      itemId = `contraband_${contrabandSeq + 1}`;
    } else if (!isSafeKey(itemInput.id)) {
      addWarning('invalid_contraband_id', String(itemInput.id), lastNowMs);
      return failResult('invalid_contraband_id');
    } else {
      itemId = itemInput.id;
    }

    const rawCategory = typeof itemInput.category === 'string'
      ? itemInput.category.trim().toLowerCase()
      : 'spice';
    if (!CONTRABAND_CATEGORY_SET.has(rawCategory)) {
      addWarning('invalid_contraband_category', String(itemInput.category ?? ''), lastNowMs);
      return failResult('invalid_contraband_category');
    }

    let quantity = 1;
    if (itemInput.quantity !== undefined) {
      if (!isFiniteNumber(itemInput.quantity) || itemInput.quantity < 1) {
        addWarning('invalid_quantity', 'quantity must be a finite positive number', lastNowMs);
        return failResult('invalid_quantity');
      }
      quantity = clamp(Math.trunc(itemInput.quantity), 1, 9999);
    }

    let value = 0;
    if (itemInput.value !== undefined) {
      if (!isFiniteNumber(itemInput.value) || itemInput.value < 0) {
        addWarning('invalid_value', 'value must be a finite non-negative number', lastNowMs);
        return failResult('invalid_value');
      }
      value = Math.min(Math.round(itemInput.value), 1_000_000_000);
    }

    let riskLevel = 2;
    if (itemInput.riskLevel !== undefined) {
      if (!isFiniteNumber(itemInput.riskLevel)) {
        addWarning('invalid_risk_level', 'riskLevel must be finite', lastNowMs);
        return failResult('invalid_risk_level');
      }
      riskLevel = clamp(Math.trunc(itemInput.riskLevel), 1, 5);
    }

    const label = sanitizeLabel(
      itemInput.label,
      limits.maxStringLength,
      `${rawCategory} #${contrabandSeq + 1}`,
    );

    const baseHeatDelta = round1(riskLevel * 4 + Math.min(quantity, 20) * 0.5);
    let outcome = 'stashed';
    let appliedHeatDelta = baseHeatDelta;

    if (factionCheck) {
      inspectionCount += 1;
      const projectedHeat = heat + baseHeatDelta * 1.25;
      if (projectedHeat >= SMUGGLER_SLICING_LIMITS.inspectionFlagThreshold) {
        outcome = 'flagged';
        flaggedCount += 1;
        appliedHeatDelta = round1(baseHeatDelta * 1.5);
      } else {
        outcome = 'evaded';
        evadedCount += 1;
        appliedHeatDelta = round1(baseHeatDelta * 0.75);
      }
    }

    applyHeatDelta(appliedHeatDelta);
    contrabandSeq += 1;

    const record = {
      id: itemId,
      seq: contrabandSeq,
      label,
      category: rawCategory,
      quantity,
      value,
      riskLevel,
      heatDelta: appliedHeatDelta,
      outcome,
      factionCheck,
      atMs: lastNowMs,
    };

    contraband.push(record);
    if (contraband.length > limits.maxContraband) {
      contraband = contraband.slice(contraband.length - limits.maxContraband);
    }

    return okResult({ item: record, inspectionOutcome: outcome });
  }

  function setFactionCheck(flag) {
    if (typeof flag !== 'boolean') {
      addWarning('invalid_faction_check', 'flag must be boolean', lastNowMs);
      return failResult('invalid_faction_check');
    }
    factionCheck = flag;
    return okResult({ factionCheck });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      addWarning('invalid_now_ms', 'tick requires finite nowMs', lastNowMs);
      return buildSnapshotInternal(lastNowMs);
    }
    if (nowMs < lastNowMs) {
      addWarning('non_monotonic_clock', `ignored ${nowMs} < ${lastNowMs}`, lastNowMs);
      return buildSnapshotInternal(lastNowMs);
    }
    const changed = applyElapsed(nowMs);
    const snap = buildSnapshotInternal(lastNowMs);
    if (changed) emit();
    return snap;
  }

  function getSnapshot(nowMs) {
    if (nowMs !== undefined && !isFiniteNumber(nowMs)) {
      return buildSnapshotInternal(lastNowMs);
    }
    return buildSnapshotInternal(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('Subscriber must be a function');
    }
    if (listeners.size >= limits.maxSubscribers && !listeners.has(fn)) {
      throw new RangeError('Subscriber limit exceeded');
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
    phase = SLICE_PHASES.IDLE;
    activeSlice = null;
    lastOutcome = null;
    lockoutUntilMs = 0;
    lockoutReason = null;
    heat = 0;
    factionCheck = false;
    inspectionCount = 0;
    evadedCount = 0;
    flaggedCount = 0;
    sliceSeq = 0;
    contrabandSeq = 0;
    totalResolved = 0;
    totalFailed = 0;
    totalAborted = 0;
    suiPageSeq = 0x2000;
    history = [];
    contraband = [];
    warnings = [];
    emit();
    return buildSnapshotInternal(lastNowMs);
  }

  return Object.freeze({
    startSlice,
    cutWire,
    applyPrecisionClamp,
    resolveSlice,
    abortSlice,
    recordContraband,
    setFactionCheck,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

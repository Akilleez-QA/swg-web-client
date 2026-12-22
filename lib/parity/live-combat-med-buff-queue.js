// Live Combat Medic Ranged Poison/Disease/Area-Heal Dispenser & Rotation Queue runtime.
// Reuses canonical lib/parity/ exports:
//   - combat-state-rules.js (ATTRIBUTES, CREATURE_STATES, HAM_POOL_INDICES, POSTURES, computeHamPoolState)
//   - ui-mediators.js       (SAFE_KEY_RE, HudCooldownTracker, BuffDisplayModel)
//   - index.js              (PARITY_OBJECT_TAGS, getParityCoverageSummary)
//
// Pure, zero-host-path browser ES module: zero Node built-in imports, zero DOM globals,
// deterministic clock (no PRNG or wall-clock fallback) via opts.clock / initialNowMs / tick(nowMs).

import {
  ATTRIBUTES,
  CREATURE_STATES,
  HAM_POOL_INDICES,
  POSTURES,
  computeHamPoolState,
} from './combat-state-rules.js';
import {
  BuffDisplayModel,
  HudCooldownTracker,
  SAFE_KEY_RE,
} from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const DISPENSER_KINDS = Object.freeze([
  'poison',
  'disease',
  'mind-disease',
  'area-heal',
  'area-buff',
]);

export const DISPENSER_ROLE_BY_KIND = Object.freeze({
  poison: 'enemy',
  disease: 'enemy',
  'mind-disease': 'enemy',
  'area-heal': 'ally',
  'area-buff': 'ally',
});

export const DISPENSER_POOL_BY_KIND = Object.freeze({
  poison: 'health',
  disease: 'action',
  'mind-disease': 'mind',
  'area-heal': 'health',
  'area-buff': 'mind',
});

export const DISPENSER_POOL_INDEX_BY_NAME = Object.freeze({
  health: HAM_POOL_INDICES[0],
  action: HAM_POOL_INDICES[1],
  mind: HAM_POOL_INDICES[2],
});

export const DISPENSER_ATTRIBUTE_BY_POOL = Object.freeze({
  health: ATTRIBUTES.Health,
  action: ATTRIBUTES.Action,
  mind: ATTRIBUTES.Mind,
});

export const DISPENSER_STATE_BY_KIND = Object.freeze({
  poison: CREATURE_STATES.Poisoned,
  disease: CREATURE_STATES.Diseased,
  'mind-disease': CREATURE_STATES.Diseased,
  'area-heal': null,
  'area-buff': CREATURE_STATES.Rallied,
});

export const CM_COST_POOLS = Object.freeze(['mind', 'action']);

export const CM_QUEUE_LIMITS = Object.freeze({
  maxDispensers: 32,
  maxQueueLength: 32,
  maxTargets: 32,
  defaultAoeTargetCap: 6,
  maxAoeTargetCap: 16,
  defaultAoeRadiusMeters: 16,
  maxAoeRadiusMeters: 64,
  defaultRangeMeters: 48,
  maxRangeMeters: 64,
  minCharges: 1,
  maxCharges: 50,
  defaultCharges: 10,
  minCooldownMs: 250,
  maxCooldownMs: 120_000,
  defaultCooldownMs: 6_000,
  minDurationMs: 1_000,
  maxDurationMs: 3_600_000,
  defaultDurationMs: 30_000,
  maxPotency: 100_000,
  maxHamCost: 10_000,
  maxPoolValue: 500_000,
  maxSkillMod: 250,
  maxCostReductionPct: 60,
  minMedEffectiveness: 1,
  maxMedEffectiveness: 200,
  defaultMedEffectiveness: 50,
  minFalloffPct: 0,
  maxFalloffPct: 90,
  defaultFalloffPct: 15,
  minFalloffFloor: 0.1,
  maxLogEntries: 100,
  maxSubscribers: 64,
  maxLabelLength: 64,
});

export const CM_DEFAULT_SKILL_MODS = Object.freeze({
  combatMedicineSkill: 0,
  combatMedicineRange: 0,
  medicineUse: 0,
  areaHealPotency: 0,
  mindCostReduction: 0,
  actionCostReduction: 0,
  buffDurationBonus: 0,
  medEffectiveness: CM_QUEUE_LIMITS.defaultMedEffectiveness,
});

export const DEFAULT_DISPENSER_SPECS = Object.freeze({
  poison: Object.freeze({
    label: 'Ranged Poison Dispenser',
    rangeMeters: 48,
    aoeRadiusMeters: 12,
    aoeTargetCap: 6,
    basePotency: 120,
    baseDurationMs: 24_000,
    baseCooldownMs: 6_000,
    baseCharges: 10,
    mindCost: 90,
    actionCost: 60,
    falloffPct: 15,
    effectKind: 'debuff',
  }),
  disease: Object.freeze({
    label: 'Ranged Disease Dispenser',
    rangeMeters: 48,
    aoeRadiusMeters: 14,
    aoeTargetCap: 6,
    basePotency: 100,
    baseDurationMs: 45_000,
    baseCooldownMs: 7_500,
    baseCharges: 10,
    mindCost: 105,
    actionCost: 55,
    falloffPct: 15,
    effectKind: 'debuff',
  }),
  'mind-disease': Object.freeze({
    label: 'Mind Disease Dispenser',
    rangeMeters: 48,
    aoeRadiusMeters: 12,
    aoeTargetCap: 5,
    basePotency: 85,
    baseDurationMs: 40_000,
    baseCooldownMs: 9_000,
    baseCharges: 8,
    mindCost: 140,
    actionCost: 45,
    falloffPct: 15,
    effectKind: 'debuff',
  }),
  'area-heal': Object.freeze({
    label: 'Area Stimpack Dispenser',
    rangeMeters: 32,
    aoeRadiusMeters: 16,
    aoeTargetCap: 8,
    basePotency: 260,
    baseDurationMs: 1_000,
    baseCooldownMs: 5_000,
    baseCharges: 12,
    mindCost: 110,
    actionCost: 75,
    falloffPct: 10,
    effectKind: 'heal',
  }),
  'area-buff': Object.freeze({
    label: 'Area Enhancer Dispenser',
    rangeMeters: 32,
    aoeRadiusMeters: 16,
    aoeTargetCap: 8,
    basePotency: 150,
    baseDurationMs: 120_000,
    baseCooldownMs: 10_000,
    baseCharges: 6,
    mindCost: 160,
    actionCost: 80,
    falloffPct: 10,
    effectKind: 'buff',
  }),
});

export const CM_SKILL_MOD_KEYS = Object.freeze(Object.keys(CM_DEFAULT_SKILL_MODS));

const DISPENSER_KIND_SET = new Set(DISPENSER_KINDS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const COOLDOWN_PREFIX = 'cm:disp:';

const PARITY_METADATA = Object.freeze({
  creoSupported: PARITY_OBJECT_TAGS.includes('OERC'),
  coverage: getParityCoverageSummary(),
  stateBits: Object.freeze({
    poisoned: CREATURE_STATES.Poisoned,
    diseased: CREATURE_STATES.Diseased,
    rallied: CREATURE_STATES.Rallied,
  }),
  poolIndices: Object.freeze({
    health: HAM_POOL_INDICES[0],
    action: HAM_POOL_INDICES[1],
    mind: HAM_POOL_INDICES[2],
  }),
});

const SKILL_MOD_BOUNDS = Object.freeze({
  combatMedicineSkill: Object.freeze({ min: 0, max: CM_QUEUE_LIMITS.maxSkillMod }),
  combatMedicineRange: Object.freeze({ min: 0, max: 32 }),
  medicineUse: Object.freeze({ min: 0, max: CM_QUEUE_LIMITS.maxSkillMod }),
  areaHealPotency: Object.freeze({ min: 0, max: CM_QUEUE_LIMITS.maxSkillMod }),
  mindCostReduction: Object.freeze({ min: 0, max: CM_QUEUE_LIMITS.maxCostReductionPct }),
  actionCostReduction: Object.freeze({ min: 0, max: CM_QUEUE_LIMITS.maxCostReductionPct }),
  buffDurationBonus: Object.freeze({ min: 0, max: CM_QUEUE_LIMITS.maxSkillMod }),
  medEffectiveness: Object.freeze({
    min: CM_QUEUE_LIMITS.minMedEffectiveness,
    max: CM_QUEUE_LIMITS.maxMedEffectiveness,
  }),
});

function round4(value) {
  return Math.round(value * 10_000) / 10_000;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isForbiddenKey(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return (
    !trimmed ||
    FORBIDDEN_KEYS.has(value) ||
    FORBIDDEN_KEYS.has(trimmed) ||
    FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function normalizeSafeKey(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeDispenserKind(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (isForbiddenKey(trimmed)) return null;
  return DISPENSER_KIND_SET.has(trimmed) ? trimmed : null;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function sanitizeLabel(value, fallback) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  const raw = String(value);
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > CM_QUEUE_LIMITS.maxLabelLength
    ? cleaned.slice(0, CM_QUEUE_LIMITS.maxLabelLength)
    : cleaned;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function zeroKindMap() {
  return {
    poison: 0,
    disease: 0,
    'mind-disease': 0,
    'area-heal': 0,
    'area-buff': 0,
  };
}

function fail(code, error, snapshot) {
  const out = { ok: false, code, error };
  if (snapshot !== undefined) out.snapshot = snapshot;
  return Object.freeze(out);
}

function makeDefaultCasterPools(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const readPool = (curKey, maxKey, woundKey, fallbackMax) => {
    const max = isFiniteNumber(src[maxKey]) ? clamp(src[maxKey], 0, CM_QUEUE_LIMITS.maxPoolValue) : fallbackMax;
    const wounds = isFiniteNumber(src[woundKey]) ? clamp(src[woundKey], 0, max) : 0;
    const current = isFiniteNumber(src[curKey]) ? clamp(src[curKey], 0, max) : max;
    return { current, max, wounds };
  };
  return {
    health: readPool('health', 'maxHealth', 'healthWounds', 1200),
    action: readPool('action', 'maxAction', 'actionWounds', 1200),
    mind: readPool('mind', 'maxMind', 'mindWounds', 1200),
  };
}

function computeDispenserMetrics(dispenser, skillMods) {
  const medEff = dispenser.medicineEffectiveness !== null
    ? dispenser.medicineEffectiveness
    : skillMods.medEffectiveness;
  const effScale = medEff / CM_QUEUE_LIMITS.defaultMedEffectiveness;

  const potencyScale =
    1 +
    skillMods.combatMedicineSkill / 200 +
    skillMods.medicineUse / 400 +
    (dispenser.kind === 'area-heal' ? skillMods.areaHealPotency / 200 : 0);

  const scaledPotency = round4(
    Math.min(CM_QUEUE_LIMITS.maxPotency, dispenser.basePotency * potencyScale * effScale),
  );

  const durationScale =
    1 +
    skillMods.combatMedicineSkill / 250 +
    (dispenser.kind === 'area-buff' ? skillMods.buffDurationBonus / 100 : 0);

  const effectiveDurationMs = Math.min(
    CM_QUEUE_LIMITS.maxDurationMs,
    Math.round(dispenser.baseDurationMs * durationScale),
  );

  const potencyCostFactor = 1 + Math.max(0, medEff - CM_QUEUE_LIMITS.defaultMedEffectiveness) / 200;
  const mindCost = round4(
    Math.max(
      0,
      dispenser.mindCost * potencyCostFactor * (1 - skillMods.mindCostReduction / 100),
    ),
  );
  const actionCost = round4(
    Math.max(
      0,
      dispenser.actionCost * potencyCostFactor * (1 - skillMods.actionCostReduction / 100),
    ),
  );

  const effectiveRangeMeters = round4(
    Math.min(CM_QUEUE_LIMITS.maxRangeMeters, dispenser.rangeMeters + skillMods.combatMedicineRange),
  );

  return {
    medEff,
    scaledPotency,
    effectiveDurationMs,
    mindCost,
    actionCost,
    effectiveRangeMeters,
    potencyScale: round4(potencyScale),
    durationScale: round4(durationScale),
  };
}

function sortQueueEntries(a, b) {
  if (b.priority !== a.priority) return b.priority - a.priority;
  return a.seq - b.seq;
}

function sortTargetsDeterministically(a, b) {
  if (a.distanceMeters !== b.distanceMeters) return a.distanceMeters - b.distanceMeters;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

function sortDispensersById(a, b) {
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

function isTargetEligible(target, dispenser, effectiveRangeMeters, targetIdFilter) {
  if (!target.active) return false;
  if (target.posture === POSTURES.Dead) return false;
  if (targetIdFilter && !targetIdFilter.has(target.id)) return false;
  if (target.distanceMeters > effectiveRangeMeters) return false;
  const expectedRole = DISPENSER_ROLE_BY_KIND[dispenser.kind];
  if (expectedRole === 'ally' && target.role === 'enemy') return false;
  if (expectedRole === 'enemy' && target.role === 'ally') return false;
  return true;
}

function makeTotals() {
  return {
    castsExecuted: 0,
    castsCancelled: 0,
    castsFailed: 0,
    targetsHit: 0,
    targetsCappedOut: 0,
    mindSpent: 0,
    actionSpent: 0,
    totalPotencyApplied: 0,
    healApplied: 0,
    chargesConsumed: 0,
    byKind: zeroKindMap(),
  };
}

export function createCombatMedBuffQueueRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs)
    ? options.initialNowMs
    : clockFn
      ? (() => {
          const val = clockFn();
          return isFiniteNumber(val) ? val : 0;
        })()
      : 0;

  const maxDispensers = clampInt(options.maxDispensers, CM_QUEUE_LIMITS.maxDispensers, 1, 128);
  const maxQueueLength = clampInt(options.maxQueueLength, CM_QUEUE_LIMITS.maxQueueLength, 1, 128);
  const maxTargets = clampInt(options.maxTargets, CM_QUEUE_LIMITS.maxTargets, 1, 128);
  const maxAoeTargetCap = clampInt(options.maxAoeTargetCap, CM_QUEUE_LIMITS.maxAoeTargetCap, 1, 64);
  const maxLogEntries = clampInt(options.maxLogEntries, CM_QUEUE_LIMITS.maxLogEntries, 1, 500);
  const maxSubscribers = clampInt(options.maxSubscribers, CM_QUEUE_LIMITS.maxSubscribers, 1, 256);
  const enforceHamCost = options.enforceHamCost !== false;
  const globalCooldownMs = isFiniteNumber(options.globalCooldownMs)
    ? clamp(options.globalCooldownMs, 0, CM_QUEUE_LIMITS.maxCooldownMs)
    : 0;

  const initialSkillMods = { ...CM_DEFAULT_SKILL_MODS };
  if (isPlainObject(options.initialSkillMods)) {
    for (let i = 0; i < CM_SKILL_MOD_KEYS.length; i += 1) {
      const key = CM_SKILL_MOD_KEYS[i];
      if (!Object.hasOwn(options.initialSkillMods, key)) continue;
      const raw = options.initialSkillMods[key];
      if (isFiniteNumber(raw)) {
        const b = SKILL_MOD_BOUNDS[key];
        initialSkillMods[key] = round4(clamp(raw, b.min, b.max));
      }
    }
  }

  const initialCasterPools = makeDefaultCasterPools(options.casterPools);

  let lastNowMs = initialNowMs;
  let revision = 0;
  let nextCastSeq = 1;
  let nextLogSeq = 1;
  let skillMods = { ...initialSkillMods };
  let casterPools = {
    health: { ...initialCasterPools.health },
    action: { ...initialCasterPools.action },
    mind: { ...initialCasterPools.mind },
  };
  let totals = makeTotals();
  let queue = [];
  let log = [];

  const dispensers = new Map();
  const targets = new Map();
  const subscribers = new Set();

  // Pass deterministic monotonic clock reader so HudCooldownTracker / BuffDisplayModel avoid wall-clock fallback.
  const cooldowns = new HudCooldownTracker({
    maxEntries: maxDispensers + 8,
    clock: () => lastNowMs,
  });
  const effects = new BuffDisplayModel({
    maxBuffs: 32,
    maxDebuffs: 32,
    maxStates: 32,
    maxTotal: 96,
    clock: () => lastNowMs,
  });

  function readClockRaw() {
    if (clockFn) {
      const val = clockFn();
      if (isFiniteNumber(val)) return val;
    }
    return lastNowMs;
  }

  function readNow() {
    const raw = readClockRaw();
    if (raw > lastNowMs) lastNowMs = raw;
    return lastNowMs;
  }

  function advanceNow(explicitNowMs) {
    const candidate = explicitNowMs !== undefined ? explicitNowMs : readClockRaw();
    if (isFiniteNumber(candidate) && candidate > lastNowMs) {
      lastNowMs = candidate;
    }
    return lastNowMs;
  }

  function pushLog(entry) {
    log.push({
      seq: nextLogSeq++,
      ...entry,
    });
    if (log.length > maxLogEntries) {
      log = log.slice(log.length - maxLogEntries);
    }
  }

  function buildCasterPoolSnapshot() {
    return {
      health: computeHamPoolState(casterPools.health.current, casterPools.health.max, casterPools.health.wounds),
      action: computeHamPoolState(casterPools.action.current, casterPools.action.max, casterPools.action.wounds),
      mind: computeHamPoolState(casterPools.mind.current, casterPools.mind.max, casterPools.mind.wounds),
    };
  }

  function projectDispenser(d, nowMs) {
    const metrics = computeDispenserMetrics(d, skillMods);
    const cd = cooldowns.getEffectiveState(`${COOLDOWN_PREFIX}${d.id}`, {
      includeGlobal: globalCooldownMs > 0,
      now: nowMs,
    });
    return {
      id: d.id,
      kind: d.kind,
      label: d.label,
      role: DISPENSER_ROLE_BY_KIND[d.kind],
      pool: DISPENSER_POOL_BY_KIND[d.kind],
      poolIndex: DISPENSER_POOL_INDEX_BY_NAME[DISPENSER_POOL_BY_KIND[d.kind]],
      stateBit: DISPENSER_STATE_BY_KIND[d.kind],
      charges: d.charges,
      maxCharges: d.maxCharges,
      cooldownMs: d.cooldownMs,
      cooldownReady: cd.ready,
      cooldownRemainingMs: cd.remainingMs,
      cooldownProgressPercent: cd.swgProgressPercent,
      rangeMeters: d.rangeMeters,
      effectiveRangeMeters: metrics.effectiveRangeMeters,
      aoeRadiusMeters: d.aoeRadiusMeters,
      aoeTargetCap: d.aoeTargetCap,
      falloffPct: d.falloffPct,
      basePotency: d.basePotency,
      scaledPotency: metrics.scaledPotency,
      baseDurationMs: d.baseDurationMs,
      effectiveDurationMs: metrics.effectiveDurationMs,
      medicineEffectiveness: metrics.medEff,
      mindCost: metrics.mindCost,
      actionCost: metrics.actionCost,
      potencyScale: metrics.potencyScale,
      durationScale: metrics.durationScale,
      loadedAtMs: d.loadedAtMs,
      lastFiredAtMs: d.lastFiredAtMs,
      castsFired: d.castsFired,
    };
  }

  function projectTarget(t) {
    return {
      id: t.id,
      label: t.label,
      role: t.role,
      distanceMeters: t.distanceMeters,
      posture: t.posture,
      active: t.active,
      activeStates: Array.from(t.activeStates).sort(),
      ham: {
        health: computeHamPoolState(t.health, t.maxHealth, t.healthWounds),
        action: computeHamPoolState(t.action, t.maxAction, t.actionWounds),
        mind: computeHamPoolState(t.mind, t.maxMind, t.mindWounds),
      },
    };
  }

  function buildSnapshot(explicitNowMs) {
    const nowMs =
      explicitNowMs !== undefined && isFiniteNumber(explicitNowMs)
        ? Math.max(lastNowMs, explicitNowMs)
        : lastNowMs;

    const dispenserList = Array.from(dispensers.values())
      .sort(sortDispensersById)
      .map((d) => projectDispenser(d, nowMs));

    const queueList = [...queue]
      .sort(sortQueueEntries)
      .map((entry, idx) => ({
        id: entry.id,
        dispenserId: entry.dispenserId,
        kind: entry.kind,
        label: entry.label,
        targetId: entry.targetId,
        targetIds: entry.targetIds ? [...entry.targetIds] : null,
        priority: entry.priority,
        position: idx,
        queuedAtMs: entry.queuedAtMs,
      }));

    const targetList = Array.from(targets.values())
      .sort(sortTargetsDeterministically)
      .map(projectTarget);

    const displayEffects = effects.getDisplay({ now: nowMs });

    return deepFreeze({
      nowMs,
      revision,
      skillMods: { ...skillMods },
      casterPools: buildCasterPoolSnapshot(),
      dispensers: dispenserList,
      queue: queueList,
      targets: targetList,
      effects: displayEffects,
      totals: {
        ...totals,
        byKind: { ...totals.byKind },
      },
      log: log.map((item) => ({ ...item })),
      limits: {
        maxDispensers,
        maxQueueLength,
        maxTargets,
        maxAoeTargetCap,
        maxLogEntries,
        maxSubscribers,
      },
      parity: PARITY_METADATA,
    });
  }

  function notify(snapshot) {
    for (const fn of Array.from(subscribers)) {
      fn(snapshot);
    }
  }

  function commit(nowMs) {
    revision += 1;
    const snap = buildSnapshot(nowMs);
    notify(snap);
    return snap;
  }

  function readOptionalFiniteInRange(obj, key, fallback, min, max) {
    if (!Object.hasOwn(obj, key) || obj[key] === undefined || obj[key] === null) {
      return { ok: true, value: fallback };
    }
    const raw = obj[key];
    if (!isFiniteNumber(raw)) {
      return { ok: false, error: `${key} must be a finite number` };
    }
    if (raw < min || raw > max) {
      return { ok: false, error: `${key} must be within [${min}, ${max}]` };
    }
    return { ok: true, value: raw };
  }

  function loadDispenser(spec) {
    if (!isPlainObject(spec)) {
      return fail('invalid_dispenser', 'Dispenser specification must be an object', buildSnapshot());
    }
    const id = normalizeSafeKey(spec.id);
    if (!id) {
      return fail('invalid_dispenser_id', 'Dispenser id must be a valid non-reserved key', buildSnapshot());
    }
    const kind = normalizeDispenserKind(spec.kind);
    if (!kind) {
      return fail('invalid_kind', 'Dispenser kind must be poison, disease, mind-disease, area-heal, or area-buff', buildSnapshot());
    }

    const exists = dispensers.has(id);
    if (!exists && dispensers.size >= maxDispensers) {
      return fail('dispenser_cap_reached', `Dispenser cap (${maxDispensers}) reached`, buildSnapshot());
    }

    const defaults = DEFAULT_DISPENSER_SPECS[kind];

    const maxChargesRes = readOptionalFiniteInRange(
      spec,
      'maxCharges',
      defaults.baseCharges,
      CM_QUEUE_LIMITS.minCharges,
      CM_QUEUE_LIMITS.maxCharges,
    );
    if (!maxChargesRes.ok) return fail('invalid_number', maxChargesRes.error, buildSnapshot());
    const maxCharges = Math.floor(maxChargesRes.value);

    const chargesRes = readOptionalFiniteInRange(
      spec,
      'charges',
      maxCharges,
      0,
      maxCharges,
    );
    if (!chargesRes.ok) return fail('invalid_number', chargesRes.error, buildSnapshot());
    const charges = Math.floor(chargesRes.value);

    const cooldownRes = readOptionalFiniteInRange(
      spec,
      'cooldownMs',
      defaults.baseCooldownMs,
      CM_QUEUE_LIMITS.minCooldownMs,
      CM_QUEUE_LIMITS.maxCooldownMs,
    );
    if (!cooldownRes.ok) return fail('invalid_number', cooldownRes.error, buildSnapshot());

    const rangeRes = readOptionalFiniteInRange(
      spec,
      'rangeMeters',
      defaults.rangeMeters,
      1,
      CM_QUEUE_LIMITS.maxRangeMeters,
    );
    if (!rangeRes.ok) return fail('invalid_number', rangeRes.error, buildSnapshot());

    const radiusRes = readOptionalFiniteInRange(
      spec,
      'aoeRadiusMeters',
      defaults.aoeRadiusMeters,
      1,
      CM_QUEUE_LIMITS.maxAoeRadiusMeters,
    );
    if (!radiusRes.ok) return fail('invalid_number', radiusRes.error, buildSnapshot());

    const capRes = readOptionalFiniteInRange(
      spec,
      'aoeTargetCap',
      defaults.aoeTargetCap,
      1,
      maxAoeTargetCap,
    );
    if (!capRes.ok) return fail('invalid_number', capRes.error, buildSnapshot());

    const potencyRes = readOptionalFiniteInRange(
      spec,
      'basePotency',
      defaults.basePotency,
      1,
      CM_QUEUE_LIMITS.maxPotency,
    );
    if (!potencyRes.ok) return fail('invalid_number', potencyRes.error, buildSnapshot());

    const durationRes = readOptionalFiniteInRange(
      spec,
      'baseDurationMs',
      defaults.baseDurationMs,
      CM_QUEUE_LIMITS.minDurationMs,
      CM_QUEUE_LIMITS.maxDurationMs,
    );
    if (!durationRes.ok) return fail('invalid_number', durationRes.error, buildSnapshot());

    const mindCostRes = readOptionalFiniteInRange(
      spec,
      'mindCost',
      defaults.mindCost,
      0,
      CM_QUEUE_LIMITS.maxHamCost,
    );
    if (!mindCostRes.ok) return fail('invalid_number', mindCostRes.error, buildSnapshot());

    const actionCostRes = readOptionalFiniteInRange(
      spec,
      'actionCost',
      defaults.actionCost,
      0,
      CM_QUEUE_LIMITS.maxHamCost,
    );
    if (!actionCostRes.ok) return fail('invalid_number', actionCostRes.error, buildSnapshot());

    const falloffRes = readOptionalFiniteInRange(
      spec,
      'falloffPct',
      defaults.falloffPct,
      CM_QUEUE_LIMITS.minFalloffPct,
      CM_QUEUE_LIMITS.maxFalloffPct,
    );
    if (!falloffRes.ok) return fail('invalid_number', falloffRes.error, buildSnapshot());

    const effRes = readOptionalFiniteInRange(
      spec,
      'medicineEffectiveness',
      null,
      CM_QUEUE_LIMITS.minMedEffectiveness,
      CM_QUEUE_LIMITS.maxMedEffectiveness,
    );
    if (!effRes.ok) return fail('invalid_number', effRes.error, buildSnapshot());

    const nowMs = readNow();
    const record = {
      id,
      kind,
      label: sanitizeLabel(spec.label, defaults.label),
      maxCharges,
      charges,
      cooldownMs: Math.round(cooldownRes.value),
      rangeMeters: round4(rangeRes.value),
      aoeRadiusMeters: round4(radiusRes.value),
      aoeTargetCap: Math.floor(capRes.value),
      basePotency: round4(potencyRes.value),
      baseDurationMs: Math.round(durationRes.value),
      mindCost: round4(mindCostRes.value),
      actionCost: round4(actionCostRes.value),
      falloffPct: round4(falloffRes.value),
      medicineEffectiveness: effRes.value !== null ? round4(effRes.value) : null,
      loadedAtMs: nowMs,
      lastFiredAtMs: null,
      castsFired: 0,
    };

    dispensers.set(id, record);
    pushLog({
      type: exists ? 'reload' : 'load',
      atMs: nowMs,
      dispenserId: id,
      kind,
      charges,
      label: record.label,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      id,
      kind,
      refreshed: exists,
      dispenser: projectDispenser(record, nowMs),
      snapshot,
    });
  }

  function removeDispenser(dispenserIdInput) {
    const id = normalizeSafeKey(dispenserIdInput);
    if (!id) {
      return fail('invalid_dispenser_id', 'Invalid dispenser id', buildSnapshot());
    }
    if (!dispensers.has(id)) {
      return fail('dispenser_not_found', `Dispenser "${id}" is not loaded`, buildSnapshot());
    }

    dispensers.delete(id);
    cooldowns.clear(`${COOLDOWN_PREFIX}${id}`);

    const beforeLen = queue.length;
    queue = queue.filter((entry) => entry.dispenserId !== id);
    const cancelledQueued = beforeLen - queue.length;
    if (cancelledQueued > 0) {
      totals.castsCancelled += cancelledQueued;
    }

    const nowMs = readNow();
    pushLog({
      type: 'remove',
      atMs: nowMs,
      dispenserId: id,
      cancelledQueued,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      id,
      cancelledQueued,
      snapshot,
    });
  }

  function queueCast(specInput) {
    const spec = typeof specInput === 'string' ? { dispenserId: specInput } : specInput;
    if (!isPlainObject(spec)) {
      return fail('invalid_cast', 'Cast specification must be an object or dispenser id', buildSnapshot());
    }
    const dispenserId = normalizeSafeKey(spec.dispenserId);
    if (!dispenserId) {
      return fail('invalid_dispenser_id', 'Invalid dispenserId', buildSnapshot());
    }
    const dispenser = dispensers.get(dispenserId);
    if (!dispenser) {
      return fail('dispenser_not_found', `Dispenser "${dispenserId}" is not loaded`, buildSnapshot());
    }
    if (queue.length >= maxQueueLength) {
      return fail('queue_cap_reached', `Rotation queue cap (${maxQueueLength}) reached`, buildSnapshot());
    }

    let castId = null;
    if (Object.hasOwn(spec, 'id') && spec.id !== undefined && spec.id !== null && spec.id !== '') {
      castId = normalizeSafeKey(spec.id);
      if (!castId) {
        return fail('invalid_cast_id', 'Cast id must be a valid non-reserved key', buildSnapshot());
      }
      if (queue.some((entry) => entry.id === castId)) {
        return fail('duplicate_cast_id', `Cast "${castId}" is already queued`, buildSnapshot());
      }
    } else {
      castId = `cast-${nextCastSeq}`;
    }

    let targetId = null;
    if (Object.hasOwn(spec, 'targetId') && spec.targetId !== undefined && spec.targetId !== null && spec.targetId !== '') {
      targetId = normalizeSafeKey(spec.targetId);
      if (!targetId) {
        return fail('invalid_target_id', 'Invalid targetId', buildSnapshot());
      }
    }

    let targetIds = null;
    if (Object.hasOwn(spec, 'targetIds') && spec.targetIds !== undefined && spec.targetIds !== null) {
      if (!Array.isArray(spec.targetIds)) {
        return fail('invalid_target_ids', 'targetIds must be an array', buildSnapshot());
      }
      targetIds = [];
      for (let i = 0; i < spec.targetIds.length; i += 1) {
        if (!Object.hasOwn(spec.targetIds, i)) continue;
        const tid = normalizeSafeKey(spec.targetIds[i]);
        if (!tid) {
          return fail('invalid_target_id', 'Invalid target id in targetIds', buildSnapshot());
        }
        if (!targetIds.includes(tid)) targetIds.push(tid);
      }
    }

    const priorityRes = readOptionalFiniteInRange(spec, 'priority', 0, -100, 100);
    if (!priorityRes.ok) {
      return fail('invalid_priority', priorityRes.error, buildSnapshot());
    }

    const nowMs = readNow();
    const entry = {
      id: castId,
      seq: nextCastSeq++,
      dispenserId,
      kind: dispenser.kind,
      label: sanitizeLabel(spec.label, dispenser.label),
      targetId,
      targetIds,
      priority: Math.trunc(priorityRes.value),
      queuedAtMs: nowMs,
    };

    queue.push(entry);
    queue.sort(sortQueueEntries);
    const position = queue.findIndex((item) => item.id === entry.id);

    pushLog({
      type: 'queue',
      atMs: nowMs,
      castId: entry.id,
      dispenserId,
      kind: dispenser.kind,
      priority: entry.priority,
      label: entry.label,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      castId: entry.id,
      position,
      entry: {
        id: entry.id,
        dispenserId: entry.dispenserId,
        kind: entry.kind,
        label: entry.label,
        targetId: entry.targetId,
        targetIds: entry.targetIds ? [...entry.targetIds] : null,
        priority: entry.priority,
        position,
        queuedAtMs: entry.queuedAtMs,
      },
      snapshot,
    });
  }

  function cancelCast(castIdInput) {
    const castId = normalizeSafeKey(castIdInput);
    if (!castId) {
      return fail('invalid_cast_id', 'Invalid cast id', buildSnapshot());
    }
    const idx = queue.findIndex((entry) => entry.id === castId);
    if (idx === -1) {
      return fail('cast_not_found', `Cast "${castId}" is not queued`, buildSnapshot());
    }
    const [removed] = queue.splice(idx, 1);
    totals.castsCancelled += 1;

    const nowMs = readNow();
    pushLog({
      type: 'cancel',
      atMs: nowMs,
      castId: removed.id,
      dispenserId: removed.dispenserId,
      kind: removed.kind,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      castId: removed.id,
      dispenserId: removed.dispenserId,
      snapshot,
    });
  }

  function setSkillMods(patch) {
    if (!isPlainObject(patch)) {
      return fail('invalid_skill_mods', 'Skill mods patch must be an object', buildSnapshot());
    }

    const keys = Object.keys(patch);
    const updates = {};
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (isForbiddenKey(key)) {
        return fail('forbidden_key', `Forbidden key "${key}" rejected`, buildSnapshot());
      }
      if (!Object.hasOwn(SKILL_MOD_BOUNDS, key)) {
        return fail('unknown_skill_mod', `Unknown skill mod "${key}"`, buildSnapshot());
      }
      const raw = patch[key];
      if (!isFiniteNumber(raw)) {
        return fail('invalid_number', `Skill mod "${key}" must be a finite number`, buildSnapshot());
      }
      const b = SKILL_MOD_BOUNDS[key];
      updates[key] = round4(clamp(raw, b.min, b.max));
    }

    skillMods = { ...skillMods, ...updates };
    const nowMs = readNow();
    pushLog({
      type: 'skill-mods',
      atMs: nowMs,
      updatedKeys: Object.keys(updates).sort(),
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      skillMods: { ...skillMods },
      snapshot,
    });
  }

  function setTargets(targetList) {
    if (!Array.isArray(targetList)) {
      return fail('invalid_targets', 'Targets must be an array', buildSnapshot());
    }

    const nextMap = new Map();
    for (let i = 0; i < targetList.length; i += 1) {
      if (!Object.hasOwn(targetList, i)) continue;
      const item = targetList[i];
      if (!isPlainObject(item)) {
        return fail('invalid_target', `Target at index ${i} must be an object`, buildSnapshot());
      }
      const id = normalizeSafeKey(item.id);
      if (!id) {
        return fail('invalid_target_id', `Invalid target id at index ${i}`, buildSnapshot());
      }
      if (!nextMap.has(id) && nextMap.size >= maxTargets) {
        return fail('target_cap_reached', `Target cap (${maxTargets}) reached`, buildSnapshot());
      }

      const distRes = readOptionalFiniteInRange(item, 'distanceMeters', 10, 0, 512);
      if (!distRes.ok) return fail('invalid_distance', distRes.error, buildSnapshot());

      const maxHealthRes = readOptionalFiniteInRange(item, 'maxHealth', 1000, 1, CM_QUEUE_LIMITS.maxPoolValue);
      if (!maxHealthRes.ok) return fail('invalid_number', maxHealthRes.error, buildSnapshot());
      const maxHealth = maxHealthRes.value;

      const healthRes = readOptionalFiniteInRange(item, 'health', maxHealth, 0, maxHealth);
      if (!healthRes.ok) return fail('invalid_number', healthRes.error, buildSnapshot());

      const maxActionRes = readOptionalFiniteInRange(item, 'maxAction', 1000, 1, CM_QUEUE_LIMITS.maxPoolValue);
      if (!maxActionRes.ok) return fail('invalid_number', maxActionRes.error, buildSnapshot());
      const maxAction = maxActionRes.value;

      const actionRes = readOptionalFiniteInRange(item, 'action', maxAction, 0, maxAction);
      if (!actionRes.ok) return fail('invalid_number', actionRes.error, buildSnapshot());

      const maxMindRes = readOptionalFiniteInRange(item, 'maxMind', 1000, 1, CM_QUEUE_LIMITS.maxPoolValue);
      if (!maxMindRes.ok) return fail('invalid_number', maxMindRes.error, buildSnapshot());
      const maxMind = maxMindRes.value;

      const mindRes = readOptionalFiniteInRange(item, 'mind', maxMind, 0, maxMind);
      if (!mindRes.ok) return fail('invalid_number', mindRes.error, buildSnapshot());

      const healthWoundsRes = readOptionalFiniteInRange(item, 'healthWounds', 0, 0, maxHealth);
      if (!healthWoundsRes.ok) return fail('invalid_number', healthWoundsRes.error, buildSnapshot());

      const actionWoundsRes = readOptionalFiniteInRange(item, 'actionWounds', 0, 0, maxAction);
      if (!actionWoundsRes.ok) return fail('invalid_number', actionWoundsRes.error, buildSnapshot());

      const mindWoundsRes = readOptionalFiniteInRange(item, 'mindWounds', 0, 0, maxMind);
      if (!mindWoundsRes.ok) return fail('invalid_number', mindWoundsRes.error, buildSnapshot());

      const roleRaw = typeof item.role === 'string' ? item.role.trim().toLowerCase() : '';
      let role = 'neutral';
      if (roleRaw === 'ally' || item.isAlly === true) role = 'ally';
      else if (roleRaw === 'enemy' || item.isEnemy === true) role = 'enemy';

      const posture =
        isFiniteNumber(item.posture) && Number.isInteger(item.posture)
          ? item.posture
          : POSTURES.Upright;

      nextMap.set(id, {
        id,
        label: sanitizeLabel(item.label, id),
        role,
        distanceMeters: round4(distRes.value),
        posture,
        active: item.active !== false,
        activeStates: new Set(),
        health: round4(healthRes.value),
        maxHealth: round4(maxHealth),
        healthWounds: round4(healthWoundsRes.value),
        action: round4(actionRes.value),
        maxAction: round4(maxAction),
        actionWounds: round4(actionWoundsRes.value),
        mind: round4(mindRes.value),
        mindWounds: round4(mindWoundsRes.value),
      });
    }

    targets.clear();
    for (const [id, rec] of nextMap) {
      targets.set(id, rec);
    }

    const nowMs = readNow();
    pushLog({
      type: 'targets',
      atMs: nowMs,
      targetCount: targets.size,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      count: targets.size,
      snapshot,
    });
  }

  function triggerNextCast(castOpts = {}) {
    const optsObj = isPlainObject(castOpts) ? castOpts : {};
    if (Object.hasOwn(optsObj, 'nowMs') && optsObj.nowMs !== undefined && !isFiniteNumber(optsObj.nowMs)) {
      return fail('invalid_time', 'nowMs must be a finite number', buildSnapshot());
    }
    const nowMs = optsObj.nowMs !== undefined ? advanceNow(optsObj.nowMs) : readNow();

    if (queue.length === 0) {
      return fail('queue_empty', 'Rotation queue is empty', buildSnapshot(nowMs));
    }

    let queueIdx = 0;
    if (Object.hasOwn(optsObj, 'castId') && optsObj.castId !== undefined && optsObj.castId !== null) {
      const wanted = normalizeSafeKey(optsObj.castId);
      if (!wanted) {
        return fail('invalid_cast_id', 'Invalid castId', buildSnapshot(nowMs));
      }
      queueIdx = queue.findIndex((item) => item.id === wanted);
      if (queueIdx === -1) {
        return fail('cast_not_found', `Cast "${wanted}" is not queued`, buildSnapshot(nowMs));
      }
    }

    const entry = queue[queueIdx];
    const dispenser = dispensers.get(entry.dispenserId);
    if (!dispenser) {
      queue.splice(queueIdx, 1);
      totals.castsFailed += 1;
      const snap = commit(nowMs);
      return fail('dispenser_not_found', `Dispenser "${entry.dispenserId}" is no longer loaded`, snap);
    }

    if (dispenser.charges <= 0) {
      totals.castsFailed += 1;
      pushLog({
        type: 'fail',
        atMs: nowMs,
        castId: entry.id,
        dispenserId: dispenser.id,
        code: 'no_charges',
      });
      const snap = commit(nowMs);
      return fail('no_charges', `Dispenser "${dispenser.id}" has no charges left`, snap);
    }

    const cdGroup = `${COOLDOWN_PREFIX}${dispenser.id}`;
    const cdState = cooldowns.getEffectiveState(cdGroup, {
      includeGlobal: globalCooldownMs > 0,
      now: nowMs,
    });
    if (!cdState.ready) {
      totals.castsFailed += 1;
      pushLog({
        type: 'fail',
        atMs: nowMs,
        castId: entry.id,
        dispenserId: dispenser.id,
        code: 'on_cooldown',
        remainingMs: cdState.remainingMs,
      });
      const snap = commit(nowMs);
      return deepFreeze({
        ok: false,
        code: 'on_cooldown',
        error: `Dispenser "${dispenser.id}" is on cooldown (${Math.ceil(cdState.remainingMs)}ms remaining)`,
        remainingMs: cdState.remainingMs,
        snapshot: snap,
      });
    }

    const metrics = computeDispenserMetrics(dispenser, skillMods);
    if (enforceHamCost) {
      if (casterPools.mind.current < metrics.mindCost) {
        totals.castsFailed += 1;
        pushLog({
          type: 'fail',
          atMs: nowMs,
          castId: entry.id,
          dispenserId: dispenser.id,
          code: 'insufficient_mind',
        });
        const snap = commit(nowMs);
        return fail('insufficient_mind', 'Insufficient mind pool for cast', snap);
      }
      if (casterPools.action.current < metrics.actionCost) {
        totals.castsFailed += 1;
        pushLog({
          type: 'fail',
          atMs: nowMs,
          castId: entry.id,
          dispenserId: dispenser.id,
          code: 'insufficient_action',
        });
        const snap = commit(nowMs);
        return fail('insufficient_action', 'Insufficient action pool for cast', snap);
      }
    }

    // Build target filter (optional explicit targetIds or single targetId).
    let targetIdFilter = null;
    if (Array.isArray(entry.targetIds) && entry.targetIds.length > 0) {
      targetIdFilter = new Set(entry.targetIds);
    } else if (entry.targetId && dispenser.aoeTargetCap === 1) {
      targetIdFilter = new Set([entry.targetId]);
    }

    const eligible = Array.from(targets.values())
      .filter((t) => isTargetEligible(t, dispenser, metrics.effectiveRangeMeters, targetIdFilter))
      .sort(sortTargetsDeterministically);

    const aoeCap = Math.min(dispenser.aoeTargetCap, maxAoeTargetCap);
    const chosen = eligible.slice(0, aoeCap);
    const cappedOutCount = Math.max(0, eligible.length - chosen.length);

    // Commit cost, charge, and cooldown.
    queue.splice(queueIdx, 1);
    dispenser.charges -= 1;
    dispenser.lastFiredAtMs = nowMs;
    dispenser.castsFired += 1;
    casterPools.mind.current = round4(Math.max(0, casterPools.mind.current - metrics.mindCost));
    casterPools.action.current = round4(Math.max(0, casterPools.action.current - metrics.actionCost));

    cooldowns.start(cdGroup, dispenser.cooldownMs, {
      now: nowMs,
      globalDurationMs: globalCooldownMs > 0 ? globalCooldownMs : undefined,
    });

    const specMeta = DEFAULT_DISPENSER_SPECS[dispenser.kind];
    const stateBit = DISPENSER_STATE_BY_KIND[dispenser.kind];
    const pool = DISPENSER_POOL_BY_KIND[dispenser.kind];
    const hits = [];
    let totalAppliedThisCast = 0;
    let healRestoredThisCast = 0;

    for (let i = 0; i < chosen.length; i += 1) {
      const target = chosen[i];
      const falloffMultiplier = Math.max(
        CM_QUEUE_LIMITS.minFalloffFloor,
        round4(1 - (i * dispenser.falloffPct) / 100),
      );
      const appliedPotency = round4(metrics.scaledPotency * falloffMultiplier);
      totalAppliedThisCast = round4(totalAppliedThisCast + appliedPotency);

      let healedAmount = 0;
      if (dispenser.kind === 'area-heal') {
        const hamState = computeHamPoolState(target.health, target.maxHealth, target.healthWounds);
        const before = hamState.clampedCurrent;
        const after = Math.min(hamState.effectiveMax, round4(before + appliedPotency));
        healedAmount = round4(Math.max(0, after - before));
        target.health = after;
        healRestoredThisCast = round4(healRestoredThisCast + healedAmount);
      } else {
        if (stateBit !== null) {
          target.activeStates.add(stateBit);
        }
        effects.upsert(
          {
            id: `${dispenser.kind}:${dispenser.id}:${target.id}`,
            name: `${dispenser.label} (${target.id})`,
            group: dispenser.kind,
            kind: specMeta.effectKind === 'buff' ? 'buff' : 'debuff',
            stacks: 1,
            priority: specMeta.effectKind === 'buff' ? 1 : 2,
            appliedAtMs: nowMs,
            durationMs: metrics.effectiveDurationMs,
          },
          { now: nowMs },
        );
      }

      hits.push({
        targetId: target.id,
        label: target.label,
        role: target.role,
        distanceMeters: target.distanceMeters,
        falloffMultiplier,
        appliedPotency,
        healedAmount,
        pool,
        stateBit,
      });
    }

    totals.castsExecuted += 1;
    totals.targetsHit += hits.length;
    totals.targetsCappedOut += cappedOutCount;
    totals.mindSpent = round4(totals.mindSpent + metrics.mindCost);
    totals.actionSpent = round4(totals.actionSpent + metrics.actionCost);
    totals.totalPotencyApplied = round4(totals.totalPotencyApplied + totalAppliedThisCast);
    totals.healApplied = round4(totals.healApplied + healRestoredThisCast);
    totals.chargesConsumed += 1;
    totals.byKind[dispenser.kind] += 1;

    pushLog({
      type: 'cast',
      atMs: nowMs,
      castId: entry.id,
      dispenserId: dispenser.id,
      kind: dispenser.kind,
      label: dispenser.label,
      hits: hits.length,
      cappedOutCount,
      scaledPotency: metrics.scaledPotency,
      totalPotencyApplied: totalAppliedThisCast,
      mindCost: metrics.mindCost,
      actionCost: metrics.actionCost,
      chargesRemaining: dispenser.charges,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      castId: entry.id,
      dispenserId: dispenser.id,
      kind: dispenser.kind,
      atMs: nowMs,
      mindCost: metrics.mindCost,
      actionCost: metrics.actionCost,
      scaledPotency: metrics.scaledPotency,
      effectiveDurationMs: metrics.effectiveDurationMs,
      effectiveRangeMeters: metrics.effectiveRangeMeters,
      hits,
      cappedOutCount,
      totalPotencyApplied: totalAppliedThisCast,
      healRestored: healRestoredThisCast,
      chargesRemaining: dispenser.charges,
      cooldownMs: dispenser.cooldownMs,
      snapshot,
    });
  }

  function tick(explicitNowMs, tickOpts = {}) {
    if (explicitNowMs !== undefined && !isFiniteNumber(explicitNowMs)) {
      return fail('invalid_time', 'nowMs must be a finite number', buildSnapshot());
    }

    const prevNowMs = lastNowMs;
    const nowMs = advanceNow(explicitNowMs);
    const advancedMs = nowMs - prevNowMs;

    const cooldownsExpired = cooldowns.prune(nowMs);
    const effectsExpired = effects.prune(nowMs);

    const optsObj = isPlainObject(tickOpts) ? tickOpts : {};
    let autoExecuted = 0;
    if (optsObj.autoExecute === true && queue.length > 0) {
      const next = triggerNextCast({ nowMs });
      if (next.ok) autoExecuted = 1;
    }

    const snapshot =
      cooldownsExpired > 0 || effectsExpired > 0
        ? commit(nowMs)
        : buildSnapshot(nowMs);

    return deepFreeze({
      ok: true,
      nowMs,
      advancedMs,
      cooldownsExpired,
      effectsExpired,
      autoExecuted,
      snapshot,
    });
  }

  function getSnapshot(explicitNowMs) {
    return buildSnapshot(explicitNowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap (${maxSubscribers}) reached`);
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
    dispensers.clear();
    targets.clear();
    queue = [];
    log = [];
    cooldowns.reset();
    effects.clear();
    lastNowMs = initialNowMs;
    revision = 0;
    nextCastSeq = 1;
    nextLogSeq = 1;
    skillMods = { ...initialSkillMods };
    casterPools = {
      health: { ...initialCasterPools.health },
      action: { ...initialCasterPools.action },
      mind: { ...initialCasterPools.mind },
    };
    totals = makeTotals();

    const snapshot = buildSnapshot(lastNowMs);
    notify(snapshot);
    return snapshot;
  }

  return Object.freeze({
    loadDispenser,
    removeDispenser,
    queueCast,
    cancelCast,
    setSkillMods,
    setTargets,
    triggerNextCast,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

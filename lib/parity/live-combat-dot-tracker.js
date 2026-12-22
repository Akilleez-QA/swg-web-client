// Live Combat DoT Stacking, Cure Potency & Tick Forecast runtime.
// Reuses canonical lib/parity/ exports:
//   - combat-state-rules.js (HAM_POOL_INDICES, CREATURE_STATES)
//   - ui-mediators.js       (SAFE_KEY_RE)
//   - index.js              (PARITY_OBJECT_TAGS, getParityCoverageSummary)
//
// Pure, zero-host-path ESM: zero Node built-in imports, zero DOM globals.
// Deterministic with injectable opts.clock / opts.initialNowMs / tick(nowMs).

import { CREATURE_STATES, HAM_POOL_INDICES } from './combat-state-rules.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';

export const DOT_KINDS = Object.freeze(['bleed', 'poison', 'disease', 'fire']);
export const DOT_POOLS = Object.freeze(['health', 'action', 'mind']);

export const DOT_POOL_INDEX_BY_NAME = Object.freeze({
  health: HAM_POOL_INDICES[0],
  action: HAM_POOL_INDICES[1],
  mind: HAM_POOL_INDICES[2],
});

const POOL_NAME_BY_INDEX = new Map([
  [HAM_POOL_INDICES[0], 'health'],
  [HAM_POOL_INDICES[1], 'action'],
  [HAM_POOL_INDICES[2], 'mind'],
]);

export const DOT_STATE_BY_KIND = Object.freeze({
  bleed: CREATURE_STATES.Bleeding,
  poison: CREATURE_STATES.Poisoned,
  disease: CREATURE_STATES.Diseased,
  fire: CREATURE_STATES.OnFire,
});

export const DOT_DEFAULT_POOL_BY_KIND = Object.freeze({
  bleed: 'health',
  poison: 'health',
  disease: 'action',
  fire: 'health',
});

export const DOT_LIMITS = Object.freeze({
  maxDots: 128,
  maxDotsPerTarget: 32,
  maxTargets: 64,
  maxStrength: 100_000,
  maxPotency: 100_000,
  minTickIntervalMs: 250,
  maxTickIntervalMs: 60_000,
  defaultTickIntervalMs: 3_000,
  minDurationMs: 250,
  maxDurationMs: 600_000,
  defaultDurationMs: 15_000,
  minResistancePct: 0,
  maxResistancePct: 100,
  defaultForecastHorizonMs: 15_000,
  maxForecastHorizonMs: 600_000,
  maxSubscribers: 64,
  maxHistoryEntries: 100,
  maxLabelLength: 64,
});

const DOT_KIND_SET = new Set(DOT_KINDS);
const DOT_POOL_SET = new Set(DOT_POOLS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const PARITY_METADATA = Object.freeze({
  creoSupported: PARITY_OBJECT_TAGS.includes('OERC'),
  coverage: getParityCoverageSummary(),
});

function round4(value) {
  return Math.round(value * 10_000) / 10_000;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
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
  return cleaned.length > DOT_LIMITS.maxLabelLength
    ? cleaned.slice(0, DOT_LIMITS.maxLabelLength)
    : cleaned;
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

function normalizeKind(value, { allowAll = false } = {}) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (isForbiddenKey(trimmed)) return null;
  if (allowAll && trimmed === 'all') return 'all';
  return DOT_KIND_SET.has(trimmed) ? trimmed : null;
}

function normalizePool(poolName, poolIndex, kind) {
  if (poolName !== undefined && poolName !== null) {
    if (typeof poolName !== 'string') return null;
    const trimmed = poolName.trim().toLowerCase();
    if (isForbiddenKey(trimmed) || !DOT_POOL_SET.has(trimmed)) return null;
    return { pool: trimmed, poolIndex: DOT_POOL_INDEX_BY_NAME[trimmed] };
  }
  if (poolIndex !== undefined && poolIndex !== null) {
    if (!Number.isInteger(poolIndex) || !POOL_NAME_BY_INDEX.has(poolIndex)) return null;
    return { pool: POOL_NAME_BY_INDEX.get(poolIndex), poolIndex };
  }
  const fallbackPool = DOT_DEFAULT_POOL_BY_KIND[kind] ?? 'health';
  return { pool: fallbackPool, poolIndex: DOT_POOL_INDEX_BY_NAME[fallbackPool] };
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

function zeroPoolMap() {
  return { health: 0, action: 0, mind: 0 };
}

function zeroKindMap() {
  return { bleed: 0, poison: 0, disease: 0, fire: 0 };
}

function computeMitigated(strength, resistPct) {
  return round4(strength * (1 - resistPct / 100));
}

function fail(code, error, snapshot) {
  const res = { ok: false, code, error };
  if (snapshot !== undefined) res.snapshot = snapshot;
  return Object.freeze(res);
}

function compareDotsDeterministically(a, b) {
  if (a.targetId !== b.targetId) return a.targetId < b.targetId ? -1 : 1;
  if (a.appliedAtMs !== b.appliedAtMs) return a.appliedAtMs - b.appliedAtMs;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

export function createCombatDotTrackerRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const hasClockFn = typeof options.clock === 'function';
  const clockFn = hasClockFn ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs)
    ? options.initialNowMs
    : clockFn
      ? (() => {
          const val = clockFn();
          return isFiniteNumber(val) ? val : 0;
        })()
      : 0;

  const defaultTargetId = normalizeSafeKey(options.defaultTargetId) ?? 'target-1';
  const maxDots = clampInt(options.maxDots, DOT_LIMITS.maxDots, 1, 1024);
  const maxDotsPerTarget = clampInt(options.maxDotsPerTarget, DOT_LIMITS.maxDotsPerTarget, 1, maxDots);
  const maxTargets = clampInt(options.maxTargets, DOT_LIMITS.maxTargets, 1, 256);
  const maxSubscribers = clampInt(options.maxSubscribers, DOT_LIMITS.maxSubscribers, 1, 256);
  const maxHistoryEntries = clampInt(options.maxHistoryEntries, DOT_LIMITS.maxHistoryEntries, 1, 500);
  const defaultForecastHorizonMs = clampInt(
    options.defaultForecastHorizonMs,
    DOT_LIMITS.defaultForecastHorizonMs,
    0,
    DOT_LIMITS.maxForecastHorizonMs,
  );
  const resistanceCapPct = isFiniteNumber(options.resistanceCapPct)
    ? Math.max(DOT_LIMITS.minResistancePct, Math.min(DOT_LIMITS.maxResistancePct, options.resistanceCapPct))
    : DOT_LIMITS.maxResistancePct;

  const initialResistances = zeroKindMap();
  if (isPlainObject(options.initialResistances)) {
    for (let i = 0; i < DOT_KINDS.length; i += 1) {
      const kind = DOT_KINDS[i];
      const raw = options.initialResistances[kind];
      if (isFiniteNumber(raw)) {
        initialResistances[kind] = round4(
          Math.max(DOT_LIMITS.minResistancePct, Math.min(resistanceCapPct, raw)),
        );
      }
    }
  }

  let lastNowMs = initialNowMs;
  let nextSeq = 1;
  let revision = 0;
  let history = [];
  const dots = new Map();
  const subscribers = new Set();
  const resistances = new Map(DOT_KINDS.map((k) => [k, initialResistances[k]]));

  let totals = {
    dotsApplied: 0,
    dotsCured: 0,
    dotsWeakened: 0,
    dotsExpired: 0,
    ticksApplied: 0,
    damageDealt: 0,
    poolDamageDealt: zeroPoolMap(),
    kindDamageDealt: zeroKindMap(),
  };

  function readNow() {
    if (!clockFn) return lastNowMs;
    const raw = clockFn();
    if (!isFiniteNumber(raw)) return lastNowMs;
    return raw >= lastNowMs ? raw : lastNowMs;
  }

  function advanceNow(explicitNowMs) {
    const candidate = explicitNowMs !== undefined ? explicitNowMs : readNow();
    if (!isFiniteNumber(candidate)) return null;
    if (candidate > lastNowMs) lastNowMs = candidate;
    return lastNowMs;
  }

  function pushHistory(entry) {
    history.push(entry);
    if (history.length > maxHistoryEntries) {
      history = history.slice(history.length - maxHistoryEntries);
    }
  }

  function countActiveTargets() {
    const ids = new Set();
    for (const d of dots.values()) ids.add(d.targetId);
    return ids;
  }

  function countDotsForTarget(targetId) {
    let count = 0;
    for (const d of dots.values()) {
      if (d.targetId === targetId) count += 1;
    }
    return count;
  }

  function pruneExpiredAt(nowMs) {
    let expired = 0;
    for (const [id, dot] of Array.from(dots.entries())) {
      if (nowMs >= dot.expiresAtMs) {
        dots.delete(id);
        expired += 1;
        totals.dotsExpired += 1;
        pushHistory({
          type: 'expire',
          atMs: nowMs,
          dotId: dot.id,
          targetId: dot.targetId,
          kind: dot.kind,
          pool: dot.pool,
          damageDealt: dot.damageDealt,
        });
      }
    }
    return expired;
  }

  function computeForecastForTarget(targetId, horizonMs, nowMs) {
    const windowEndCap = nowMs + horizonMs;
    const byPool = zeroPoolMap();
    const byKind = zeroKindMap();
    const perDot = [];
    let totalTicks = 0;
    let totalRawDamage = 0;
    let totalDamage = 0;

    const matching = [];
    for (const d of dots.values()) {
      if (targetId !== null && d.targetId !== targetId) continue;
      if (d.expiresAtMs <= nowMs) continue;
      matching.push(d);
    }
    matching.sort(compareDotsDeterministically);

    for (let i = 0; i < matching.length; i += 1) {
      const d = matching[i];
      const windowEnd = Math.min(windowEndCap, d.expiresAtMs);
      let upcomingTicks = 0;
      if (d.nextTickAtMs <= windowEnd) {
        upcomingTicks = Math.floor((windowEnd - d.nextTickAtMs) / d.tickIntervalMs) + 1;
      }
      const resistPct = resistances.get(d.kind) ?? 0;
      const damagePerTick = computeMitigated(d.strength, resistPct);
      const rawDamage = round4(upcomingTicks * d.strength);
      const damage = round4(upcomingTicks * damagePerTick);
      const resistedDamage = round4(rawDamage - damage);

      totalTicks += upcomingTicks;
      totalRawDamage = round4(totalRawDamage + rawDamage);
      totalDamage = round4(totalDamage + damage);
      byPool[d.pool] = round4(byPool[d.pool] + damage);
      byKind[d.kind] = round4(byKind[d.kind] + damage);

      perDot.push({
        id: d.id,
        targetId: d.targetId,
        kind: d.kind,
        pool: d.pool,
        poolIndex: d.poolIndex,
        label: d.label,
        upcomingTicks,
        damagePerTick,
        rawDamage,
        damage,
        resistedDamage,
        expiresAtMs: d.expiresAtMs,
      });
    }

    return {
      targetId,
      nowMs,
      horizonMs,
      totalTicks,
      totalRawDamage,
      totalDamage,
      totalResistedDamage: round4(totalRawDamage - totalDamage),
      byPool,
      byKind,
      perDot,
    };
  }

  function buildSnapshot(explicitNowMs) {
    const nowMs =
      explicitNowMs !== undefined && isFiniteNumber(explicitNowMs)
        ? Math.max(lastNowMs, explicitNowMs)
        : readNow();

    const resistObj = zeroKindMap();
    for (let i = 0; i < DOT_KINDS.length; i += 1) {
      const kind = DOT_KINDS[i];
      resistObj[kind] = resistances.get(kind) ?? 0;
    }

    const activeDots = [];
    const targetIds = new Set();
    const byPool = {
      health: { count: 0, poolIndex: DOT_POOL_INDEX_BY_NAME.health, damagePerTick: 0, forecastDamage: 0 },
      action: { count: 0, poolIndex: DOT_POOL_INDEX_BY_NAME.action, damagePerTick: 0, forecastDamage: 0 },
      mind: { count: 0, poolIndex: DOT_POOL_INDEX_BY_NAME.mind, damagePerTick: 0, forecastDamage: 0 },
    };
    const byKind = {};
    for (let i = 0; i < DOT_KINDS.length; i += 1) {
      const k = DOT_KINDS[i];
      byKind[k] = {
        count: 0,
        stateBit: DOT_STATE_BY_KIND[k],
        totalStrength: 0,
        effectiveDamagePerTick: 0,
        resistancePct: resistObj[k],
      };
    }

    const sorted = Array.from(dots.values()).sort(compareDotsDeterministically);
    for (let i = 0; i < sorted.length; i += 1) {
      const d = sorted[i];
      if (d.expiresAtMs <= nowMs) continue;
      const resistPct = resistObj[d.kind] ?? 0;
      const effectiveDamagePerTick = computeMitigated(d.strength, resistPct);
      const remainingMs = Math.max(0, d.expiresAtMs - nowMs);
      const nextTickInMs = Math.max(0, d.nextTickAtMs - nowMs);

      targetIds.add(d.targetId);
      byPool[d.pool].count += 1;
      byPool[d.pool].damagePerTick = round4(byPool[d.pool].damagePerTick + effectiveDamagePerTick);
      byKind[d.kind].count += 1;
      byKind[d.kind].totalStrength = round4(byKind[d.kind].totalStrength + d.strength);
      byKind[d.kind].effectiveDamagePerTick = round4(
        byKind[d.kind].effectiveDamagePerTick + effectiveDamagePerTick,
      );

      activeDots.push({
        id: d.id,
        targetId: d.targetId,
        sourceId: d.sourceId,
        kind: d.kind,
        stateBit: DOT_STATE_BY_KIND[d.kind],
        pool: d.pool,
        poolIndex: d.poolIndex,
        label: d.label,
        strength: d.strength,
        resistPct,
        effectiveDamagePerTick,
        tickIntervalMs: d.tickIntervalMs,
        durationMs: d.durationMs,
        appliedAtMs: d.appliedAtMs,
        expiresAtMs: d.expiresAtMs,
        remainingMs,
        nextTickAtMs: d.nextTickAtMs,
        nextTickInMs,
        ticksApplied: d.ticksApplied,
        damageDealt: d.damageDealt,
        refreshCount: d.refreshCount,
      });
    }

    const forecast = computeForecastForTarget(null, defaultForecastHorizonMs, nowMs);
    byPool.health.forecastDamage = forecast.byPool.health;
    byPool.action.forecastDamage = forecast.byPool.action;
    byPool.mind.forecastDamage = forecast.byPool.mind;

    const snap = {
      nowMs,
      defaultTargetId,
      revision,
      parity: {
        creoSupported: PARITY_METADATA.creoSupported,
        coverage: { ...PARITY_METADATA.coverage },
      },
      resistances: resistObj,
      activeCount: activeDots.length,
      targetCount: targetIds.size,
      targets: Array.from(targetIds).sort(),
      dots: activeDots,
      byPool,
      byKind,
      totals: {
        dotsApplied: totals.dotsApplied,
        dotsCured: totals.dotsCured,
        dotsWeakened: totals.dotsWeakened,
        dotsExpired: totals.dotsExpired,
        ticksApplied: totals.ticksApplied,
        damageDealt: totals.damageDealt,
        poolDamageDealt: { ...totals.poolDamageDealt },
        kindDamageDealt: { ...totals.kindDamageDealt },
      },
      forecast: {
        horizonMs: forecast.horizonMs,
        totalTicks: forecast.totalTicks,
        totalRawDamage: forecast.totalRawDamage,
        totalDamage: forecast.totalDamage,
        totalResistedDamage: forecast.totalResistedDamage,
        byPool: { ...forecast.byPool },
        byKind: { ...forecast.byKind },
      },
      history: history.map((entry) => ({ ...entry })),
    };

    return deepFreeze(snap);
  }

  function notify(snap) {
    const list = Array.from(subscribers);
    for (let i = 0; i < list.length; i += 1) {
      list[i](snap);
    }
  }

  function commit(explicitNowMs) {
    revision += 1;
    const snap = buildSnapshot(explicitNowMs);
    notify(snap);
    return snap;
  }

  function applyDot(input) {
    if (!isPlainObject(input)) {
      return fail('invalid_dot', 'DoT descriptor must be a plain object', buildSnapshot());
    }

    const kind = normalizeKind(input.kind);
    if (!kind) {
      return fail('invalid_kind', 'DoT kind must be bleed, poison, disease, or fire', buildSnapshot());
    }

    const poolInfo = normalizePool(input.pool, input.poolIndex, kind);
    if (!poolInfo) {
      return fail('invalid_pool', 'DoT pool must be health, action, or mind', buildSnapshot());
    }

    const rawTargetId = input.targetId === undefined ? defaultTargetId : input.targetId;
    const targetId = normalizeSafeKey(rawTargetId);
    if (!targetId) {
      return fail('invalid_target_id', 'Invalid targetId', buildSnapshot());
    }

    const rawSourceId = input.sourceId === undefined ? 'unknown' : input.sourceId;
    const sourceId = normalizeSafeKey(rawSourceId);
    if (!sourceId) {
      return fail('invalid_source_id', 'Invalid sourceId', buildSnapshot());
    }

    let id = null;
    if (input.id !== undefined) {
      id = normalizeSafeKey(input.id);
      if (!id) {
        return fail('invalid_id', 'Invalid DoT id', buildSnapshot());
      }
    }

    const rawStrength =
      input.strength !== undefined
        ? input.strength
        : input.potency !== undefined
          ? input.potency
          : input.damagePerTick;
    if (!isFiniteNumber(rawStrength) || rawStrength <= 0 || rawStrength > DOT_LIMITS.maxStrength) {
      return fail(
        'invalid_strength',
        `DoT strength must be a finite number in (0, ${DOT_LIMITS.maxStrength}]`,
        buildSnapshot(),
      );
    }

    const tickIntervalMs =
      input.tickIntervalMs === undefined ? DOT_LIMITS.defaultTickIntervalMs : input.tickIntervalMs;
    if (
      !isFiniteNumber(tickIntervalMs) ||
      tickIntervalMs < DOT_LIMITS.minTickIntervalMs ||
      tickIntervalMs > DOT_LIMITS.maxTickIntervalMs
    ) {
      return fail(
        'invalid_tick_interval',
        `tickIntervalMs must be in [${DOT_LIMITS.minTickIntervalMs}, ${DOT_LIMITS.maxTickIntervalMs}]`,
        buildSnapshot(),
      );
    }

    const durationMs = input.durationMs === undefined ? DOT_LIMITS.defaultDurationMs : input.durationMs;
    if (
      !isFiniteNumber(durationMs) ||
      durationMs < DOT_LIMITS.minDurationMs ||
      durationMs > DOT_LIMITS.maxDurationMs
    ) {
      return fail(
        'invalid_duration',
        `durationMs must be in [${DOT_LIMITS.minDurationMs}, ${DOT_LIMITS.maxDurationMs}]`,
        buildSnapshot(),
      );
    }

    if (input.nowMs !== undefined && !isFiniteNumber(input.nowMs)) {
      return fail('invalid_time', 'nowMs must be a finite number', buildSnapshot());
    }

    const nowMs = advanceNow(input.nowMs);
    pruneExpiredAt(nowMs);

    const strength = round4(rawStrength);
    const label = sanitizeLabel(input.label, `${kind} (${poolInfo.pool})`);

    if (id !== null && dots.has(id)) {
      const existing = dots.get(id);
      if (existing.targetId !== targetId || existing.kind !== kind) {
        return fail('duplicate_id', `DoT id '${id}' already belongs to another target or kind`, buildSnapshot());
      }
      existing.strength = strength;
      existing.pool = poolInfo.pool;
      existing.poolIndex = poolInfo.poolIndex;
      existing.sourceId = sourceId;
      existing.label = label;
      existing.tickIntervalMs = tickIntervalMs;
      existing.durationMs = durationMs;
      existing.appliedAtMs = nowMs;
      existing.expiresAtMs = nowMs + durationMs;
      existing.nextTickAtMs = nowMs + tickIntervalMs;
      existing.refreshCount += 1;
      totals.dotsApplied += 1;

      const resistPct = resistances.get(kind) ?? 0;
      const effectiveDamagePerTick = computeMitigated(existing.strength, resistPct);
      pushHistory({
        type: 'refresh',
        atMs: nowMs,
        dotId: existing.id,
        targetId,
        kind,
        pool: poolInfo.pool,
        strength: existing.strength,
      });

      const snapshot = commit(nowMs);
      return deepFreeze({
        ok: true,
        id: existing.id,
        targetId,
        kind,
        pool: poolInfo.pool,
        poolIndex: poolInfo.poolIndex,
        refreshed: true,
        effectiveDamagePerTick,
        snapshot,
      });
    }

    if (dots.size >= maxDots) {
      return fail('dot_cap_reached', `Active DoT cap (${maxDots}) reached`, buildSnapshot());
    }

    const activeTargets = countActiveTargets();
    if (!activeTargets.has(targetId) && activeTargets.size >= maxTargets) {
      return fail('target_cap_reached', `Active target cap (${maxTargets}) reached`, buildSnapshot());
    }

    if (countDotsForTarget(targetId) >= maxDotsPerTarget) {
      return fail(
        'target_dot_cap_reached',
        `Target DoT cap (${maxDotsPerTarget}) reached for '${targetId}'`,
        buildSnapshot(),
      );
    }

    const assignedId = id ?? `dot-${nextSeq++}`;
    const entry = {
      id: assignedId,
      targetId,
      sourceId,
      kind,
      pool: poolInfo.pool,
      poolIndex: poolInfo.poolIndex,
      label,
      strength,
      tickIntervalMs,
      durationMs,
      appliedAtMs: nowMs,
      expiresAtMs: nowMs + durationMs,
      nextTickAtMs: nowMs + tickIntervalMs,
      ticksApplied: 0,
      damageDealt: 0,
      refreshCount: 0,
    };
    dots.set(assignedId, entry);
    totals.dotsApplied += 1;

    const resistPct = resistances.get(kind) ?? 0;
    const effectiveDamagePerTick = computeMitigated(entry.strength, resistPct);
    pushHistory({
      type: 'apply',
      atMs: nowMs,
      dotId: entry.id,
      targetId,
      kind,
      pool: poolInfo.pool,
      strength: entry.strength,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      id: entry.id,
      targetId,
      kind,
      pool: poolInfo.pool,
      poolIndex: poolInfo.poolIndex,
      refreshed: false,
      effectiveDamagePerTick,
      snapshot,
    });
  }

  function cureDot(kindInput, potency, targetIdInput) {
    const kind = normalizeKind(kindInput, { allowAll: true });
    if (!kind) {
      return fail('invalid_kind', 'Cure kind must be bleed, poison, disease, fire, or all', buildSnapshot());
    }

    if (!isFiniteNumber(potency) || potency <= 0 || potency > DOT_LIMITS.maxPotency) {
      return fail(
        'invalid_potency',
        `Cure potency must be a finite number in (0, ${DOT_LIMITS.maxPotency}]`,
        buildSnapshot(),
      );
    }

    let targetId = null;
    if (targetIdInput !== undefined && targetIdInput !== null) {
      targetId = normalizeSafeKey(targetIdInput);
      if (!targetId) {
        return fail('invalid_target_id', 'Invalid targetId', buildSnapshot());
      }
    }

    const nowMs = readNow();
    pruneExpiredAt(nowMs);

    const candidates = [];
    for (const d of dots.values()) {
      if (kind !== 'all' && d.kind !== kind) continue;
      if (targetId !== null && d.targetId !== targetId) continue;
      candidates.push(d);
    }
    candidates.sort((a, b) => {
      if (a.appliedAtMs !== b.appliedAtMs) return a.appliedAtMs - b.appliedAtMs;
      if (a.id !== b.id) return a.id < b.id ? -1 : 1;
      return 0;
    });

    let remainingPotency = round4(potency);
    let curedCount = 0;
    let weakenedCount = 0;
    let powerRemoved = 0;

    for (let i = 0; i < candidates.length && remainingPotency > 0; i += 1) {
      const d = candidates[i];
      if (remainingPotency >= d.strength) {
        remainingPotency = round4(remainingPotency - d.strength);
        powerRemoved = round4(powerRemoved + d.strength);
        dots.delete(d.id);
        curedCount += 1;
        totals.dotsCured += 1;
      } else {
        d.strength = round4(d.strength - remainingPotency);
        powerRemoved = round4(powerRemoved + remainingPotency);
        remainingPotency = 0;
        weakenedCount += 1;
        totals.dotsWeakened += 1;
      }
    }

    pushHistory({
      type: 'cure',
      atMs: nowMs,
      kind,
      targetId,
      potency: round4(potency),
      curedCount,
      weakenedCount,
      powerRemoved,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      kind,
      targetId,
      potency: round4(potency),
      curedCount,
      weakenedCount,
      powerRemoved,
      remainingPotency,
      snapshot,
    });
  }

  function clearTargetDots(targetIdInput) {
    const targetId = normalizeSafeKey(targetIdInput);
    if (!targetId) {
      return fail('invalid_target_id', 'Invalid targetId', buildSnapshot());
    }

    const nowMs = readNow();
    let removedCount = 0;
    for (const [id, d] of Array.from(dots.entries())) {
      if (d.targetId === targetId) {
        dots.delete(id);
        removedCount += 1;
      }
    }

    if (removedCount > 0) {
      pushHistory({
        type: 'clear',
        atMs: nowMs,
        targetId,
        removedCount,
      });
    }

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      targetId,
      removedCount,
      snapshot,
    });
  }

  function setResistance(kindInput, pct) {
    const kind = normalizeKind(kindInput);
    if (!kind) {
      return fail('invalid_kind', 'Resistance kind must be bleed, poison, disease, or fire', buildSnapshot());
    }

    if (!isFiniteNumber(pct)) {
      return fail('invalid_resistance', 'Resistance pct must be a finite number', buildSnapshot());
    }

    const previousPct = resistances.get(kind) ?? 0;
    const clampedPct = round4(
      Math.max(DOT_LIMITS.minResistancePct, Math.min(resistanceCapPct, pct)),
    );
    const clamped = clampedPct !== round4(pct);
    resistances.set(kind, clampedPct);

    const nowMs = readNow();
    pushHistory({
      type: 'resistance',
      atMs: nowMs,
      kind,
      previousPct,
      resistancePct: clampedPct,
    });

    const snapshot = commit(nowMs);
    return deepFreeze({
      ok: true,
      kind,
      previousPct,
      resistancePct: clampedPct,
      clamped,
      snapshot,
    });
  }

  function forecastDamage(targetIdInput, horizonMsInput) {
    const targetId = normalizeSafeKey(targetIdInput);
    if (!targetId) {
      return fail('invalid_target_id', 'Invalid targetId');
    }

    const horizonMs = horizonMsInput === undefined ? defaultForecastHorizonMs : horizonMsInput;
    if (!isFiniteNumber(horizonMs) || horizonMs < 0 || horizonMs > DOT_LIMITS.maxForecastHorizonMs) {
      return fail(
        'invalid_horizon',
        `horizonMs must be a finite number in [0, ${DOT_LIMITS.maxForecastHorizonMs}]`,
      );
    }

    const nowMs = readNow();
    return deepFreeze({
      ok: true,
      ...computeForecastForTarget(targetId, horizonMs, nowMs),
    });
  }

  function tick(explicitNowMs) {
    if (explicitNowMs !== undefined && !isFiniteNumber(explicitNowMs)) {
      return fail('invalid_time', 'nowMs must be a finite number', buildSnapshot());
    }

    const prevNowMs = lastNowMs;
    const nowMs = advanceNow(explicitNowMs);
    const advancedMs = nowMs - prevNowMs;

    let ticksFired = 0;
    let damageDealt = 0;
    const poolDamage = zeroPoolMap();
    const sorted = Array.from(dots.values()).sort(compareDotsDeterministically);

    for (let i = 0; i < sorted.length; i += 1) {
      const d = sorted[i];
      const resistPct = resistances.get(d.kind) ?? 0;
      const dmgPerTick = computeMitigated(d.strength, resistPct);

      while (d.nextTickAtMs <= nowMs && d.nextTickAtMs <= d.expiresAtMs) {
        d.ticksApplied += 1;
        d.damageDealt = round4(d.damageDealt + dmgPerTick);
        ticksFired += 1;
        damageDealt = round4(damageDealt + dmgPerTick);
        poolDamage[d.pool] = round4(poolDamage[d.pool] + dmgPerTick);

        totals.ticksApplied += 1;
        totals.damageDealt = round4(totals.damageDealt + dmgPerTick);
        totals.poolDamageDealt[d.pool] = round4(totals.poolDamageDealt[d.pool] + dmgPerTick);
        totals.kindDamageDealt[d.kind] = round4(totals.kindDamageDealt[d.kind] + dmgPerTick);

        d.nextTickAtMs += d.tickIntervalMs;
      }
    }

    const expiredCount = pruneExpiredAt(nowMs);

    if (ticksFired > 0) {
      pushHistory({
        type: 'tick',
        atMs: nowMs,
        ticksFired,
        damageDealt,
        expiredCount,
      });
    }

    const snapshot =
      ticksFired > 0 || expiredCount > 0 ? commit(nowMs) : buildSnapshot(nowMs);

    return deepFreeze({
      ok: true,
      nowMs,
      advancedMs,
      ticksFired,
      damageDealt,
      expiredCount,
      poolDamage,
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
    dots.clear();
    history = [];
    lastNowMs = initialNowMs;
    nextSeq = 1;
    revision = 0;
    for (let i = 0; i < DOT_KINDS.length; i += 1) {
      const k = DOT_KINDS[i];
      resistances.set(k, initialResistances[k]);
    }
    totals = {
      dotsApplied: 0,
      dotsCured: 0,
      dotsWeakened: 0,
      dotsExpired: 0,
      ticksApplied: 0,
      damageDealt: 0,
      poolDamageDealt: zeroPoolMap(),
      kindDamageDealt: zeroKindMap(),
    };
    const snapshot = buildSnapshot(lastNowMs);
    notify(snapshot);
    return snapshot;
  }

  return Object.freeze({
    applyDot,
    cureDot,
    clearTargetDots,
    setResistance,
    forecastDamage,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

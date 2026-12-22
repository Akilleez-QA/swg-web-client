// Live Multi-Harvester Power Grid, Upkeep Scheduler & Refill Alerts runtime.
// Reuses existing SWG parity modules:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.INSO, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS, parseExtObjectMessage)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, parseParityObjectMessage)
//
// Pure, zero-host-path ESM (zero node:* imports, zero direct global binary buffers).

import { OBJECT_TAGS, BASELINE_PACKAGE_IDS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS, parseExtObjectMessage } from './object-baselines-ext.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, parseParityObjectMessage } from './index.js';

const HOUR_MS = 3_600_000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const INSO_TAG = OBJECT_TAGS.INSO;
const INSO_SCHEMA = Object.hasOwn(EXT_OBJECT_SCHEMAS, INSO_TAG)
  ? EXT_OBJECT_SCHEMAS[INSO_TAG]
  : null;
const INSO_SHARED_SCHEMA = INSO_SCHEMA?.[BASELINE_PACKAGE_IDS.SHARED] ?? [];
const INSO_UI_SCHEMA = INSO_SCHEMA?.[BASELINE_PACKAGE_IDS.UI] ?? [];

export const SWG_INSO_SHARED_FIELDS = Object.freeze(INSO_SHARED_SCHEMA.map(([name]) => name));
export const SWG_INSO_UI_FIELDS = Object.freeze(INSO_UI_SCHEMA.map(([name]) => name));

export const HARVESTER_POWER_GRID_TABS = Object.freeze(['grid', 'refill', 'alerts']);

export const REFILL_STRATEGIES = Object.freeze(['equal', 'burn-rate', 'soonest-empty']);

export const HARVESTER_POWER_GRID_LIMITS = Object.freeze({
  defaultMaxUnits: 64,
  maxUnitsCap: 256,
  defaultMaxAlerts: 128,
  maxAlertsCap: 512,
  defaultMaxHistory: 64,
  maxHistoryCap: 256,
  defaultMaxListeners: 64,
  maxListenersCap: 256,
  defaultAlertThresholdHours: 24,
  minAlertThresholdHours: 0,
  maxAlertThresholdHours: 720,
  maxBalance: 1_000_000_000,
  maxRatePerHour: 1_000_000,
  maxAllocation: 1_000_000_000,
  maxNameLength: 96,
  maxPlanetLength: 48,
  maxResourceLength: 64,
  insoWireTag: INSO_TAG,
  insoPackageShared: BASELINE_PACKAGE_IDS.SHARED,
  insoPackageUi: BASELINE_PACKAGE_IDS.UI,
  insoSupported: Boolean(INSO_SCHEMA) && PARITY_OBJECT_TAGS.includes(INSO_TAG),
  insoSharedFieldCount: SWG_INSO_SHARED_FIELDS.length,
  insoUiFieldCount: SWG_INSO_UI_FIELDS.length,
});

const STRATEGY_SET = new Set(REFILL_STRATEGIES);

function isForbiddenKey(key) {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  return (
    FORBIDDEN_KEYS.has(key)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenKey(keys[i])) return true;
  }
  return false;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidSafeKey(value) {
  return typeof value === 'string' && !isForbiddenKey(value) && SAFE_KEY_RE.test(value);
}

function clampCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function clampNum(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isValidNonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function sanitizeText(input, maxLength) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return '';
  }
  const raw = String(input);
  if (!raw) return '';
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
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

function computeRunwayHours(balance, burnRatePerHour) {
  if (!Number.isFinite(burnRatePerHour) || burnRatePerHour <= 0) return null;
  if (!Number.isFinite(balance) || balance <= 0) return 0;
  return balance / burnRatePerHour;
}

function roundMetric(value, decimals = 4) {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function readOptionalNumeric(obj, keys, fallback) {
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (Object.hasOwn(obj, key) && obj[key] !== undefined) {
      const value = obj[key];
      if (!isValidNonNegativeFinite(value)) {
        return { ok: false, key };
      }
      return { ok: true, provided: true, value };
    }
  }
  return { ok: true, provided: false, value: fallback };
}

function parseInsoPacket(packet) {
  if (!(packet instanceof Uint8Array)) {
    return { ok: false, error: 'invalid-inso-packet' };
  }
  let decoded;
  try {
    decoded = parseParityObjectMessage(packet);
    if (!decoded) decoded = parseExtObjectMessage(packet);
  } catch {
    return { ok: false, error: 'invalid-inso-packet' };
  }
  if (!decoded || decoded.wireTag !== INSO_TAG || !decoded.supported || !isPlainObject(decoded.fields)) {
    return { ok: false, error: 'unsupported-inso-packet' };
  }
  return { ok: true, decoded };
}

function applyInsoDecodedFields(base, decoded) {
  const fields = decoded.fields;
  const next = { ...base };
  if (decoded.packageId === BASELINE_PACKAGE_IDS.SHARED) {
    if (Object.hasOwn(fields, 'activated') && typeof fields.activated === 'boolean') {
      next.active = fields.activated;
    }
    if (Object.hasOwn(fields, 'power')) {
      if (!isValidNonNegativeFinite(fields.power)) return { ok: false, error: 'invalid-inso-power' };
      next.power = clampNum(fields.power, 0, HARVESTER_POWER_GRID_LIMITS.maxBalance);
    }
    if (Object.hasOwn(fields, 'powerRate')) {
      if (!isValidNonNegativeFinite(fields.powerRate)) return { ok: false, error: 'invalid-inso-power-rate' };
      next.powerRatePerHour = clampNum(fields.powerRate, 0, HARVESTER_POWER_GRID_LIMITS.maxRatePerHour);
    }
  } else if (decoded.packageId === BASELINE_PACKAGE_IDS.UI) {
    if (Object.hasOwn(fields, 'active') && (typeof fields.active === 'number' || typeof fields.active === 'boolean')) {
      next.active = Boolean(fields.active);
    }
    if (Object.hasOwn(fields, 'condition')) {
      if (typeof fields.condition !== 'number' || !Number.isFinite(fields.condition)) {
        return { ok: false, error: 'invalid-inso-condition' };
      }
      next.condition = clampNum(fields.condition, 0, 100);
    }
    if (Object.hasOwn(fields, 'hopperContentsCur')) {
      if (!isValidNonNegativeFinite(fields.hopperContentsCur)) {
        return { ok: false, error: 'invalid-inso-hopper' };
      }
      next.hopperCur = clampNum(fields.hopperContentsCur, 0, HARVESTER_POWER_GRID_LIMITS.maxBalance);
    }
    if (Object.hasOwn(fields, 'hopperContentsMax')) {
      if (!isValidNonNegativeFinite(fields.hopperContentsMax)) {
        return { ok: false, error: 'invalid-inso-hopper-max' };
      }
      next.hopperMax = clampNum(fields.hopperContentsMax, 0, HARVESTER_POWER_GRID_LIMITS.maxBalance);
    }
  }
  return { ok: true, value: next };
}

function rebalanceExactIntegers(entries, total) {
  let sum = 0;
  for (let i = 0; i < entries.length; i += 1) {
    sum += entries[i].alloc;
  }
  let diff = total - sum;
  if (diff > 0) {
    const order = entries
      .map((e, idx) => ({ idx, frac: e.frac, id: e.id }))
      .sort((a, b) => (b.frac - a.frac) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let cursor = 0;
    while (diff > 0 && order.length > 0) {
      entries[order[cursor].idx].alloc += 1;
      diff -= 1;
      cursor = (cursor + 1) % order.length;
    }
  } else if (diff < 0) {
    const order = entries
      .map((e, idx) => ({ idx, frac: e.frac, id: e.id }))
      .sort((a, b) => (a.frac - b.frac) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let safety = 0;
    const maxLoops = Math.abs(diff) + entries.length * 2 + 1;
    let cursor = 0;
    while (diff < 0 && order.length > 0 && safety < maxLoops) {
      const entry = entries[order[cursor].idx];
      if (entry.alloc > 0) {
        entry.alloc -= 1;
        diff += 1;
      }
      cursor = (cursor + 1) % order.length;
      safety += 1;
    }
  }
}

function computeEqualAllocation(items, total) {
  const n = items.length;
  const base = Math.floor(total / n);
  const rem = total - base * n;
  return items.map((item, idx) => ({
    id: item.id,
    alloc: base + (idx < rem ? 1 : 0),
  }));
}

function computeBurnRateAllocation(items, total) {
  let totalRate = 0;
  for (let i = 0; i < items.length; i += 1) {
    totalRate += items[i].rate;
  }
  if (totalRate <= 0) {
    return {
      effectiveStrategy: 'equal',
      grants: computeEqualAllocation(items, total),
    };
  }
  const entries = items.map((item) => {
    const exact = (total * item.rate) / totalRate;
    const alloc = Math.floor(exact);
    return { id: item.id, alloc, frac: exact - alloc };
  });
  rebalanceExactIntegers(entries, total);
  return {
    effectiveStrategy: 'burn-rate',
    grants: entries.map((e) => ({ id: e.id, alloc: e.alloc })),
  };
}

function computeSoonestEmptyAllocation(items, total) {
  const burning = items
    .filter((item) => item.rate > 0)
    .map((item) => ({
      ...item,
      runwayHours: item.balance / item.rate,
    }))
    .sort((a, b) => (a.runwayHours - b.runwayHours) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  if (burning.length === 0) {
    return {
      effectiveStrategy: 'equal',
      grants: computeEqualAllocation(items, total),
    };
  }

  let remaining = total;
  let targetH = burning[0].runwayHours;
  let cumRate = burning[0].rate;

  for (let k = 1; k < burning.length; k += 1) {
    const nextH = burning[k].runwayHours;
    const need = (nextH - targetH) * cumRate;
    if (remaining >= need) {
      remaining -= need;
      targetH = nextH;
      cumRate += burning[k].rate;
    } else {
      targetH += remaining / cumRate;
      remaining = 0;
      break;
    }
  }
  if (remaining > 0) {
    targetH += remaining / cumRate;
  }

  const desiredById = new Map();
  for (let i = 0; i < burning.length; i += 1) {
    const b = burning[i];
    const desired = Math.max(0, targetH * b.rate - b.balance);
    desiredById.set(b.id, desired);
  }

  const entries = burning.map((b) => {
    const desired = desiredById.get(b.id) ?? 0;
    const alloc = Math.floor(desired);
    return { id: b.id, alloc, frac: desired - alloc };
  });
  rebalanceExactIntegers(entries, total);

  const allocById = new Map(entries.map((e) => [e.id, e.alloc]));
  return {
    effectiveStrategy: 'soonest-empty',
    grants: items.map((item) => ({
      id: item.id,
      alloc: allocById.get(item.id) ?? 0,
    })),
  };
}

function compareIds(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function createHarvesterPowerGridRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxUnits = clampCap(
    options.maxUnits,
    HARVESTER_POWER_GRID_LIMITS.defaultMaxUnits,
    1,
    HARVESTER_POWER_GRID_LIMITS.maxUnitsCap,
  );
  const maxAlerts = clampCap(
    options.maxAlerts,
    HARVESTER_POWER_GRID_LIMITS.defaultMaxAlerts,
    1,
    HARVESTER_POWER_GRID_LIMITS.maxAlertsCap,
  );
  const maxHistory = clampCap(
    options.maxHistory,
    HARVESTER_POWER_GRID_LIMITS.defaultMaxHistory,
    1,
    HARVESTER_POWER_GRID_LIMITS.maxHistoryCap,
  );
  const maxListeners = clampCap(
    options.maxListeners,
    HARVESTER_POWER_GRID_LIMITS.defaultMaxListeners,
    1,
    HARVESTER_POWER_GRID_LIMITS.maxListenersCap,
  );
  const clockFn = typeof options.clock === 'function' ? options.clock : null;

  let alertThresholdHours = isValidNonNegativeFinite(options.alertThresholdHours)
    ? clampNum(
      options.alertThresholdHours,
      HARVESTER_POWER_GRID_LIMITS.minAlertThresholdHours,
      HARVESTER_POWER_GRID_LIMITS.maxAlertThresholdHours,
    )
    : HARVESTER_POWER_GRID_LIMITS.defaultAlertThresholdHours;

  let lastTickMs = isValidNonNegativeFinite(options.initialNowMs) ? options.initialNowMs : null;
  let tickCount = 0;
  let alertSeq = 1;
  let historySeq = 1;
  let units = new Map();
  let alertHistory = [];
  let activeAlertKeys = new Set();
  let refillHistory = [];
  let lastAllocation = null;
  const listeners = new Set();

  function readClock() {
    if (!clockFn) return null;
    try {
      const value = clockFn();
      return isValidNonNegativeFinite(value) ? value : null;
    } catch {
      return null;
    }
  }

  function resolveSnapshotNow(nowMs) {
    if (isValidNonNegativeFinite(nowMs)) {
      if (lastTickMs === null) return nowMs;
      return nowMs >= lastTickMs ? nowMs : lastTickMs;
    }
    if (lastTickMs !== null) return lastTickMs;
    const fromClock = readClock();
    return fromClock !== null ? fromClock : 0;
  }

  function projectUnit(unit, nowMs) {
    const dtHours = lastTickMs !== null && nowMs > lastTickMs
      ? (nowMs - lastTickMs) / HOUR_MS
      : 0;
    const credits = Math.max(0, unit.credits - unit.maintenanceRatePerHour * dtHours);
    const powerBurnRate = unit.active ? unit.powerRatePerHour : 0;
    const power = Math.max(0, unit.power - powerBurnRate * dtHours);
    const creditsRunwayHours = computeRunwayHours(credits, unit.maintenanceRatePerHour);
    const powerRunwayHours = computeRunwayHours(power, powerBurnRate);
    const creditsDepleted = unit.maintenanceRatePerHour > 0 && credits <= 0;
    const powerDepleted = unit.active && unit.powerRatePerHour > 0 && power <= 0;

    let minRunwayHours = null;
    if (creditsRunwayHours !== null && powerRunwayHours !== null) {
      minRunwayHours = Math.min(creditsRunwayHours, powerRunwayHours);
    } else if (creditsRunwayHours !== null) {
      minRunwayHours = creditsRunwayHours;
    } else if (powerRunwayHours !== null) {
      minRunwayHours = powerRunwayHours;
    }

    let status = 'ok';
    if (creditsDepleted || powerDepleted) {
      status = 'critical';
    } else if (
      minRunwayHours !== null
      && alertThresholdHours > 0
      && minRunwayHours <= alertThresholdHours
    ) {
      status = 'warn';
    } else if (!unit.active && unit.maintenanceRatePerHour <= 0) {
      status = 'idle';
    }

    return {
      id: unit.id,
      name: unit.name,
      planet: unit.planet,
      resource: unit.resource,
      active: unit.active,
      credits: roundMetric(credits, 4),
      maintenanceRatePerHour: roundMetric(unit.maintenanceRatePerHour, 4),
      creditsRunwayHours: roundMetric(creditsRunwayHours, 4),
      creditsDepleted,
      power: roundMetric(power, 4),
      powerRatePerHour: roundMetric(unit.powerRatePerHour, 4),
      effectivePowerBurnPerHour: roundMetric(powerBurnRate, 4),
      powerRunwayHours: roundMetric(powerRunwayHours, 4),
      powerDepleted,
      minRunwayHours: roundMetric(minRunwayHours, 4),
      condition: roundMetric(unit.condition, 2),
      hopperCur: roundMetric(unit.hopperCur, 2),
      hopperMax: roundMetric(unit.hopperMax, 2),
      wireTag: unit.wireTag,
      status,
      addedAtMs: unit.addedAtMs,
      lastUpdatedMs: unit.lastUpdatedMs,
    };
  }

  function evaluateAlerts(projectedUnits, nowMs) {
    const alerts = [];
    for (let i = 0; i < projectedUnits.length; i += 1) {
      const u = projectedUnits[i];
      if (u.creditsRunwayHours !== null && (u.creditsDepleted || u.creditsRunwayHours <= alertThresholdHours)) {
        const severity = u.creditsDepleted || u.creditsRunwayHours <= alertThresholdHours * 0.25
          ? 'critical'
          : 'warn';
        alerts.push({
          key: `${u.id}:credits:${severity}`,
          unitId: u.id,
          unitName: u.name,
          kind: 'credits',
          severity,
          runwayHours: u.creditsRunwayHours,
          thresholdHours: alertThresholdHours,
          balance: u.credits,
          ratePerHour: u.maintenanceRatePerHour,
          timestampMs: nowMs,
          message: u.creditsDepleted
            ? `${u.name} maintenance credits depleted`
            : `${u.name} credits low (${roundMetric(u.creditsRunwayHours, 2)}h left)`,
        });
      }
      if (u.powerRunwayHours !== null && (u.powerDepleted || u.powerRunwayHours <= alertThresholdHours)) {
        const severity = u.powerDepleted || u.powerRunwayHours <= alertThresholdHours * 0.25
          ? 'critical'
          : 'warn';
        alerts.push({
          key: `${u.id}:power:${severity}`,
          unitId: u.id,
          unitName: u.name,
          kind: 'power',
          severity,
          runwayHours: u.powerRunwayHours,
          thresholdHours: alertThresholdHours,
          balance: u.power,
          ratePerHour: u.effectivePowerBurnPerHour,
          timestampMs: nowMs,
          message: u.powerDepleted
            ? `${u.name} power depleted`
            : `${u.name} power low (${roundMetric(u.powerRunwayHours, 2)}h left)`,
        });
      }
    }
    alerts.sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
      const ar = a.runwayHours ?? Number.POSITIVE_INFINITY;
      const br = b.runwayHours ?? Number.POSITIVE_INFINITY;
      if (ar !== br) return ar - br;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    return alerts;
  }

  function recordAlertTransitions(alerts, nowMs) {
    const nextKeys = new Set();
    for (let i = 0; i < alerts.length; i += 1) {
      const alert = alerts[i];
      nextKeys.add(alert.key);
      if (!activeAlertKeys.has(alert.key)) {
        alertHistory.push({
          seq: alertSeq,
          ...alert,
          timestampMs: nowMs,
        });
        alertSeq += 1;
        if (alertHistory.length > maxAlerts) {
          alertHistory = alertHistory.slice(alertHistory.length - maxAlerts);
        }
      }
    }
    activeAlertKeys = nextKeys;
  }

  function buildSnapshot(nowMs) {
    const effectiveNow = resolveSnapshotNow(nowMs);
    const orderedUnits = [...units.values()].sort(compareIds);
    const projectedUnits = orderedUnits.map((u) => projectUnit(u, effectiveNow));
    const alerts = evaluateAlerts(projectedUnits, effectiveNow);

    let activeUnits = 0;
    let totalCredits = 0;
    let totalPower = 0;
    let totalMaintenanceBurnPerHour = 0;
    let totalPowerBurnPerHour = 0;
    let minCreditsRunwayHours = null;
    let minPowerRunwayHours = null;
    let fleetMinRunwayHours = null;
    let criticalCount = 0;
    let warnCount = 0;

    for (let i = 0; i < projectedUnits.length; i += 1) {
      const u = projectedUnits[i];
      if (u.active) activeUnits += 1;
      totalCredits += u.credits;
      totalPower += u.power;
      totalMaintenanceBurnPerHour += u.maintenanceRatePerHour;
      totalPowerBurnPerHour += u.effectivePowerBurnPerHour;
      if (u.creditsRunwayHours !== null) {
        minCreditsRunwayHours = minCreditsRunwayHours === null
          ? u.creditsRunwayHours
          : Math.min(minCreditsRunwayHours, u.creditsRunwayHours);
      }
      if (u.powerRunwayHours !== null) {
        minPowerRunwayHours = minPowerRunwayHours === null
          ? u.powerRunwayHours
          : Math.min(minPowerRunwayHours, u.powerRunwayHours);
      }
      if (u.minRunwayHours !== null) {
        fleetMinRunwayHours = fleetMinRunwayHours === null
          ? u.minRunwayHours
          : Math.min(fleetMinRunwayHours, u.minRunwayHours);
      }
    }

    for (let i = 0; i < alerts.length; i += 1) {
      if (alerts[i].severity === 'critical') criticalCount += 1;
      else warnCount += 1;
    }

    const fleetCreditsRunwayHours = computeRunwayHours(totalCredits, totalMaintenanceBurnPerHour);
    const fleetPowerRunwayHours = computeRunwayHours(totalPower, totalPowerBurnPerHour);

    return deepFreeze({
      nowMs: effectiveNow,
      lastTickMs: lastTickMs ?? effectiveNow,
      tickCount,
      alertThresholdHours,
      limits: {
        maxUnits,
        maxAlerts,
        maxHistory,
        maxListeners,
        minAlertThresholdHours: HARVESTER_POWER_GRID_LIMITS.minAlertThresholdHours,
        maxAlertThresholdHours: HARVESTER_POWER_GRID_LIMITS.maxAlertThresholdHours,
      },
      schema: {
        wireTag: HARVESTER_POWER_GRID_LIMITS.insoWireTag,
        supported: HARVESTER_POWER_GRID_LIMITS.insoSupported,
        sharedFieldCount: HARVESTER_POWER_GRID_LIMITS.insoSharedFieldCount,
        uiFieldCount: HARVESTER_POWER_GRID_LIMITS.insoUiFieldCount,
      },
      summary: {
        unitCount: projectedUnits.length,
        activeUnits,
        totalCredits: roundMetric(totalCredits, 4),
        totalPower: roundMetric(totalPower, 4),
        totalMaintenanceBurnPerHour: roundMetric(totalMaintenanceBurnPerHour, 4),
        totalPowerBurnPerHour: roundMetric(totalPowerBurnPerHour, 4),
        fleetCreditsRunwayHours: roundMetric(fleetCreditsRunwayHours, 4),
        fleetPowerRunwayHours: roundMetric(fleetPowerRunwayHours, 4),
        minCreditsRunwayHours: roundMetric(minCreditsRunwayHours, 4),
        minPowerRunwayHours: roundMetric(minPowerRunwayHours, 4),
        fleetMinRunwayHours: roundMetric(fleetMinRunwayHours, 4),
        alertCount: alerts.length,
        criticalCount,
        warnCount,
      },
      units: projectedUnits,
      alerts,
      alertHistory: alertHistory.map((item) => ({ ...item })),
      lastAllocation: lastAllocation
        ? {
          ...lastAllocation,
          allocations: lastAllocation.allocations.map((row) => ({ ...row })),
        }
        : null,
      refillHistory: refillHistory.map((item) => ({
        ...item,
        allocations: item.allocations.map((row) => ({ ...row })),
      })),
    });
  }

  function notify(snapshot) {
    const snap = snapshot ?? buildSnapshot(lastTickMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not corrupt runtime state.
      }
    }
  }

  function addUnit(spec) {
    if (!isPlainObject(spec) || hasForbiddenOwnKey(spec)) {
      return deepFreeze({ ok: false, error: 'invalid-unit' });
    }
    if (!isValidSafeKey(spec.id)) {
      return deepFreeze({ ok: false, error: 'invalid-unit-id' });
    }
    if (units.has(spec.id)) {
      return deepFreeze({ ok: false, error: 'duplicate-unit' });
    }
    if (units.size >= maxUnits) {
      return deepFreeze({ ok: false, error: 'unit-cap-reached' });
    }

    const creditsCheck = readOptionalNumeric(spec, ['credits', 'maintenance'], 0);
    if (!creditsCheck.ok) return deepFreeze({ ok: false, error: 'invalid-number', field: creditsCheck.key });

    const maintRateCheck = readOptionalNumeric(
      spec,
      ['maintenanceRatePerHour', 'maintenanceRate', 'creditsPerHour'],
      0,
    );
    if (!maintRateCheck.ok) return deepFreeze({ ok: false, error: 'invalid-number', field: maintRateCheck.key });

    const powerCheck = readOptionalNumeric(spec, ['power'], 0);
    if (!powerCheck.ok) return deepFreeze({ ok: false, error: 'invalid-number', field: powerCheck.key });

    const powerRateCheck = readOptionalNumeric(spec, ['powerRatePerHour', 'powerRate'], 0);
    if (!powerRateCheck.ok) return deepFreeze({ ok: false, error: 'invalid-number', field: powerRateCheck.key });

    const conditionCheck = readOptionalNumeric(spec, ['condition'], 100);
    if (!conditionCheck.ok) return deepFreeze({ ok: false, error: 'invalid-number', field: conditionCheck.key });

    const hopperCurCheck = readOptionalNumeric(spec, ['hopperCur'], 0);
    if (!hopperCurCheck.ok) return deepFreeze({ ok: false, error: 'invalid-number', field: hopperCurCheck.key });

    const hopperMaxCheck = readOptionalNumeric(spec, ['hopperMax'], 100_000);
    if (!hopperMaxCheck.ok) return deepFreeze({ ok: false, error: 'invalid-number', field: hopperMaxCheck.key });

    const nowMs = lastTickMs !== null ? lastTickMs : (readClock() ?? 0);
    let record = {
      id: spec.id,
      name: sanitizeText(spec.name ?? spec.id, HARVESTER_POWER_GRID_LIMITS.maxNameLength) || spec.id,
      planet: sanitizeText(spec.planet ?? 'tatooine', HARVESTER_POWER_GRID_LIMITS.maxPlanetLength) || 'tatooine',
      resource: sanitizeText(spec.resource ?? '', HARVESTER_POWER_GRID_LIMITS.maxResourceLength),
      active: typeof spec.activated === 'boolean'
        ? spec.activated
        : typeof spec.active === 'boolean'
          ? spec.active
          : true,
      credits: clampNum(creditsCheck.value, 0, HARVESTER_POWER_GRID_LIMITS.maxBalance),
      maintenanceRatePerHour: clampNum(maintRateCheck.value, 0, HARVESTER_POWER_GRID_LIMITS.maxRatePerHour),
      power: clampNum(powerCheck.value, 0, HARVESTER_POWER_GRID_LIMITS.maxBalance),
      powerRatePerHour: clampNum(powerRateCheck.value, 0, HARVESTER_POWER_GRID_LIMITS.maxRatePerHour),
      condition: clampNum(conditionCheck.value, 0, 100),
      hopperCur: clampNum(hopperCurCheck.value, 0, HARVESTER_POWER_GRID_LIMITS.maxBalance),
      hopperMax: clampNum(hopperMaxCheck.value, 0, HARVESTER_POWER_GRID_LIMITS.maxBalance),
      wireTag: INSO_TAG,
      addedAtMs: nowMs,
      lastUpdatedMs: nowMs,
    };

    if (spec.insoPacket !== undefined) {
      const parsed = parseInsoPacket(spec.insoPacket);
      if (!parsed.ok) return deepFreeze(parsed);
      const merged = applyInsoDecodedFields(record, parsed.decoded);
      if (!merged.ok) return deepFreeze(merged);
      record = merged.value;
    }

    units.set(record.id, record);
    const snap = buildSnapshot(nowMs);
    recordAlertTransitions(snap.alerts, nowMs);
    const finalSnap = buildSnapshot(nowMs);
    notify(finalSnap);
    const addedUnit = finalSnap.units.find((u) => u.id === record.id) ?? null;
    return deepFreeze({ ok: true, unit: addedUnit, snapshot: finalSnap });
  }

  function removeUnit(id) {
    if (!isValidSafeKey(id)) {
      return deepFreeze({ ok: false, error: 'invalid-unit-id' });
    }
    if (!units.has(id)) {
      return deepFreeze({ ok: false, error: 'unit-not-found' });
    }
    units.delete(id);
    const nowMs = resolveSnapshotNow();
    const snap = buildSnapshot(nowMs);
    recordAlertTransitions(snap.alerts, nowMs);
    const finalSnap = buildSnapshot(nowMs);
    notify(finalSnap);
    return deepFreeze({ ok: true, removedId: id, snapshot: finalSnap });
  }

  function allocateResource(resource, totalAmount, strategy) {
    if (typeof totalAmount !== 'number' || !Number.isSafeInteger(totalAmount) || totalAmount < 0) {
      return deepFreeze({ ok: false, error: 'invalid-amount' });
    }
    if (totalAmount > HARVESTER_POWER_GRID_LIMITS.maxAllocation) {
      return deepFreeze({ ok: false, error: 'amount-exceeds-limit' });
    }
    if (typeof strategy !== 'string' || isForbiddenKey(strategy) || !STRATEGY_SET.has(strategy)) {
      return deepFreeze({ ok: false, error: 'invalid-strategy' });
    }
    if (units.size === 0) {
      return deepFreeze({
        ok: false,
        error: 'no-units',
        resource,
        strategy,
        effectiveStrategy: strategy,
        totalRequested: totalAmount,
        totalAllocated: 0,
        remainder: totalAmount,
        allocations: [],
      });
    }

    const ordered = [...units.values()].sort(compareIds);
    const items = ordered.map((u) => ({
      id: u.id,
      balance: resource === 'credits' ? u.credits : u.power,
      rate: resource === 'credits'
        ? u.maintenanceRatePerHour
        : (u.active ? u.powerRatePerHour : 0),
    }));

    let plan;
    if (strategy === 'equal') {
      plan = {
        effectiveStrategy: 'equal',
        grants: computeEqualAllocation(items, totalAmount),
      };
    } else if (strategy === 'burn-rate') {
      plan = computeBurnRateAllocation(items, totalAmount);
    } else {
      plan = computeSoonestEmptyAllocation(items, totalAmount);
    }

    const grantById = new Map(plan.grants.map((g) => [g.id, g.alloc]));
    const nowMs = resolveSnapshotNow();
    const allocations = [];
    let totalAllocated = 0;

    for (let i = 0; i < ordered.length; i += 1) {
      const unit = ordered[i];
      const added = grantById.get(unit.id) ?? 0;
      const before = resource === 'credits' ? unit.credits : unit.power;
      const rate = resource === 'credits'
        ? unit.maintenanceRatePerHour
        : (unit.active ? unit.powerRatePerHour : 0);
      const after = Math.min(HARVESTER_POWER_GRID_LIMITS.maxBalance, before + added);
      const applied = after - before;
      if (resource === 'credits') {
        unit.credits = after;
      } else {
        unit.power = after;
      }
      unit.lastUpdatedMs = nowMs;
      totalAllocated += applied;
      allocations.push({
        id: unit.id,
        name: unit.name,
        before: roundMetric(before, 4),
        added,
        applied: roundMetric(applied, 4),
        after: roundMetric(after, 4),
        ratePerHour: roundMetric(rate, 4),
        runwayBeforeHours: roundMetric(computeRunwayHours(before, rate), 4),
        runwayAfterHours: roundMetric(computeRunwayHours(after, rate), 4),
      });
    }

    const record = {
      seq: historySeq,
      timestampMs: nowMs,
      resource,
      strategy,
      effectiveStrategy: plan.effectiveStrategy,
      totalRequested: totalAmount,
      totalAllocated,
      remainder: totalAmount - totalAllocated,
      allocations,
    };
    historySeq += 1;
    lastAllocation = record;
    refillHistory.push(record);
    if (refillHistory.length > maxHistory) {
      refillHistory = refillHistory.slice(refillHistory.length - maxHistory);
    }

    const snap = buildSnapshot(nowMs);
    recordAlertTransitions(snap.alerts, nowMs);
    const finalSnap = buildSnapshot(nowMs);
    notify(finalSnap);

    return deepFreeze({
      ok: true,
      resource,
      strategy,
      effectiveStrategy: plan.effectiveStrategy,
      totalRequested: totalAmount,
      totalAllocated,
      remainder: totalAmount - totalAllocated,
      allocations,
      snapshot: finalSnap,
    });
  }

  function allocateCredits(totalCredits, strategy = 'equal') {
    return allocateResource('credits', totalCredits, strategy);
  }

  function allocatePower(totalPower, strategy = 'equal') {
    return allocateResource('power', totalPower, strategy);
  }

  function setAlertThresholdHours(hours) {
    if (!isValidNonNegativeFinite(hours)) {
      return deepFreeze({ ok: false, error: 'invalid-threshold' });
    }
    alertThresholdHours = clampNum(
      hours,
      HARVESTER_POWER_GRID_LIMITS.minAlertThresholdHours,
      HARVESTER_POWER_GRID_LIMITS.maxAlertThresholdHours,
    );
    const nowMs = resolveSnapshotNow();
    const snap = buildSnapshot(nowMs);
    recordAlertTransitions(snap.alerts, nowMs);
    const finalSnap = buildSnapshot(nowMs);
    notify(finalSnap);
    return deepFreeze({ ok: true, alertThresholdHours, snapshot: finalSnap });
  }

  function tick(nowMs) {
    const candidate = nowMs !== undefined ? nowMs : readClock();
    if (!isValidNonNegativeFinite(candidate)) {
      return buildSnapshot(lastTickMs);
    }
    if (lastTickMs === null) {
      lastTickMs = candidate;
    } else if (candidate < lastTickMs) {
      return buildSnapshot(lastTickMs);
    } else {
      const dtHours = (candidate - lastTickMs) / HOUR_MS;
      if (dtHours > 0) {
        for (const unit of units.values()) {
          if (unit.maintenanceRatePerHour > 0) {
            unit.credits = Math.max(0, unit.credits - unit.maintenanceRatePerHour * dtHours);
          }
          if (unit.active && unit.powerRatePerHour > 0) {
            unit.power = Math.max(0, unit.power - unit.powerRatePerHour * dtHours);
          }
          unit.lastUpdatedMs = candidate;
        }
      }
      lastTickMs = candidate;
    }
    tickCount += 1;
    const snap = buildSnapshot(lastTickMs);
    recordAlertTransitions(snap.alerts, lastTickMs);
    const finalSnap = buildSnapshot(lastTickMs);
    notify(finalSnap);
    return finalSnap;
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= maxListeners) {
      return () => {};
    }
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function reset() {
    units = new Map();
    alertHistory = [];
    activeAlertKeys = new Set();
    refillHistory = [];
    lastAllocation = null;
    alertSeq = 1;
    historySeq = 1;
    tickCount = 0;
    lastTickMs = isValidNonNegativeFinite(options.initialNowMs) ? options.initialNowMs : null;
    alertThresholdHours = isValidNonNegativeFinite(options.alertThresholdHours)
      ? clampNum(
        options.alertThresholdHours,
        HARVESTER_POWER_GRID_LIMITS.minAlertThresholdHours,
        HARVESTER_POWER_GRID_LIMITS.maxAlertThresholdHours,
      )
      : HARVESTER_POWER_GRID_LIMITS.defaultAlertThresholdHours;
    const snap = buildSnapshot(lastTickMs);
    notify(snap);
    return snap;
  }

  if (Array.isArray(options.units)) {
    for (let i = 0; i < options.units.length; i += 1) {
      if (units.size >= maxUnits) break;
      addUnit(options.units[i]);
    }
  }

  return Object.freeze({
    addUnit,
    removeUnit,
    allocateCredits,
    allocatePower,
    setAlertThresholdHours,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

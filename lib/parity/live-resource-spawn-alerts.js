// Live Resource Shift, Spawn Rotation & Stat Watchlist Alerts runtime.
// Reuses existing SWG parity modules:
//   - lib/parity/economy-messages.js (ECONOMY_MESSAGE_NAMES, SURVEY_THRESHOLD_MIN, BazaarSurveyModel, parseResourceListForSurveyMessage)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner)
//
// Pure, zero-host-path ESM (browser/Node-safe, zero Node-only imports, zero DOM globals).

import {
  BazaarSurveyModel,
  ECONOMY_MESSAGE_NAMES,
  SURVEY_THRESHOLD_MIN,
  parseResourceListForSurveyMessage,
} from './economy-messages.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SURVEY_MSG_NAME = 'ResourceListForSurveyMessage';
const SURVEY_MSG_IN_ECONOMY = ECONOMY_MESSAGE_NAMES.includes(SURVEY_MSG_NAME);
const SURVEY_MSG_IN_INDEX = PARITY_WIRE_MESSAGE_NAMES.includes(SURVEY_MSG_NAME);
const SURVEY_MSG_OWNER = getParityWireOwner(SURVEY_MSG_NAME);

export const RESOURCE_ATTR_KEYS = Object.freeze([
  'CR',
  'CD',
  'DR',
  'FL',
  'HR',
  'MA',
  'OQ',
  'PE',
  'SR',
  'UT',
  'ER',
]);

const RESOURCE_ATTR_SET = new Set(RESOURCE_ATTR_KEYS);

export const RESOURCE_ATTR_LABELS = Object.freeze({
  CR: 'Cold Resistance',
  CD: 'Conductivity',
  DR: 'Decay Resistance',
  FL: 'Flavor',
  HR: 'Heat Resistance',
  MA: 'Malleability',
  OQ: 'Overall Quality',
  PE: 'Potential Energy',
  SR: 'Shock Resistance',
  UT: 'Unit Toughness',
  ER: 'Entangle Resistance',
});

export const SWG_PLANETS = Object.freeze([
  'corellia',
  'dantooine',
  'dathomir',
  'endor',
  'kashyyyk',
  'lok',
  'mustafar',
  'naboo',
  'rori',
  'talus',
  'tatooine',
  'yavin4',
]);

export const RESOURCE_SPAWN_TABS = Object.freeze(['spawns', 'rules', 'alerts']);

export const RESOURCE_RULE_OPS = Object.freeze(['>=', '>', '<=', '<', '==']);
const RULE_OP_SET = new Set(RESOURCE_RULE_OPS);

export const DEFAULT_RANK_WEIGHTS = Object.freeze({ OQ: 100 });

export const RESOURCE_SPAWN_LIMITS = Object.freeze({
  defaultMaxSpawns: 256,
  maxSpawnsCap: 1024,
  defaultMaxRules: 64,
  maxRulesCap: 256,
  defaultMaxAlerts: 256,
  maxAlertsCap: 1024,
  defaultTtlMs: 7 * 24 * 60 * 60 * 1000,
  maxTtlMs: 30 * 24 * 60 * 60 * 1000,
  minStat: 0,
  maxStat: 1000,
  maxWeightValue: 1000,
  maxNameLength: 96,
  maxClassLength: 96,
  maxPlanetLength: 48,
  maxPlanetsPerSpawn: 16,
  maxConditionsPerRule: RESOURCE_ATTR_KEYS.length,
  surveyMessageName: SURVEY_MSG_NAME,
  surveyMessageRegistered: SURVEY_MSG_IN_ECONOMY && SURVEY_MSG_IN_INDEX,
  surveyMessageOwner: SURVEY_MSG_OWNER,
  surveyThresholdMin: SURVEY_THRESHOLD_MIN,
});

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.getOwnPropertyNames(obj);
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

function sanitizeText(input, maxLength = RESOURCE_SPAWN_LIMITS.maxNameLength) {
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

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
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

function fail(error) {
  return deepFreeze({ ok: false, error });
}

function normalizePlanet(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = sanitizeText(raw, RESOURCE_SPAWN_LIMITS.maxPlanetLength).toLowerCase();
  if (!cleaned || isForbiddenKey(cleaned) || !SAFE_KEY_RE.test(cleaned)) return null;
  return cleaned;
}

function normalizePlanets(spawnInput) {
  if (spawnInput.planets !== undefined) {
    if (!Array.isArray(spawnInput.planets)) return { ok: false, error: 'invalid_planets' };
    if (spawnInput.planets.length > RESOURCE_SPAWN_LIMITS.maxPlanetsPerSpawn) {
      return { ok: false, error: 'too_many_planets' };
    }
    const set = new Set();
    for (let i = 0; i < spawnInput.planets.length; i += 1) {
      if (!Object.hasOwn(spawnInput.planets, i)) return { ok: false, error: 'invalid_planets' };
      const planet = normalizePlanet(spawnInput.planets[i]);
      if (!planet) return { ok: false, error: 'invalid_planet' };
      set.add(planet);
    }
    return { ok: true, planets: [...set].sort(compareText) };
  }
  if (spawnInput.planet !== undefined && spawnInput.planet !== null && spawnInput.planet !== '') {
    const planet = normalizePlanet(spawnInput.planet);
    if (!planet) return { ok: false, error: 'invalid_planet' };
    return { ok: true, planets: [planet] };
  }
  return { ok: true, planets: [] };
}

function normalizeStats(rawStats) {
  if (rawStats === undefined) return { ok: true, stats: {} };
  if (!isPlainObject(rawStats)) return { ok: false, error: 'invalid_stats' };
  if (hasForbiddenOwnKey(rawStats)) return { ok: false, error: 'forbidden_key' };

  const out = {};
  const keys = Object.keys(rawStats);
  for (let i = 0; i < keys.length; i += 1) {
    const rawKey = keys[i];
    if (isForbiddenKey(rawKey)) return { ok: false, error: 'forbidden_key' };
    const key = rawKey.toUpperCase();
    if (!RESOURCE_ATTR_SET.has(key)) return { ok: false, error: 'unknown_stat_key' };
    const val = rawStats[rawKey];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return { ok: false, error: 'invalid_stat_value' };
    }
    if (val < RESOURCE_SPAWN_LIMITS.minStat || val > RESOURCE_SPAWN_LIMITS.maxStat) {
      return { ok: false, error: 'stat_out_of_range' };
    }
    out[key] = val;
  }
  return { ok: true, stats: out };
}

function normalizeWeights(rawWeights) {
  if (!isPlainObject(rawWeights)) return { ok: false, error: 'invalid_weights' };
  if (hasForbiddenOwnKey(rawWeights)) return { ok: false, error: 'forbidden_key' };

  const weights = {};
  let totalWeight = 0;
  const keys = Object.keys(rawWeights);
  for (let i = 0; i < keys.length; i += 1) {
    const rawKey = keys[i];
    if (isForbiddenKey(rawKey)) return { ok: false, error: 'forbidden_key' };
    const key = rawKey.toUpperCase();
    if (!RESOURCE_ATTR_SET.has(key)) return { ok: false, error: 'unknown_stat_key' };
    const val = rawWeights[rawKey];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return { ok: false, error: 'invalid_weight_value' };
    }
    if (val < 0 || val > RESOURCE_SPAWN_LIMITS.maxWeightValue) {
      return { ok: false, error: 'weight_out_of_range' };
    }
    if (val > 0) {
      weights[key] = val;
      totalWeight += val;
    }
  }
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
    return { ok: false, error: 'empty_weights' };
  }
  return { ok: true, weights, totalWeight };
}

function normalizeConditions(ruleInput) {
  const hasConditions = ruleInput.conditions !== undefined;
  const hasThresholds = ruleInput.thresholds !== undefined;

  if (hasConditions) {
    if (!Array.isArray(ruleInput.conditions)) return { ok: false, error: 'invalid_conditions' };
    if (ruleInput.conditions.length === 0) return { ok: false, error: 'empty_conditions' };
    if (ruleInput.conditions.length > RESOURCE_SPAWN_LIMITS.maxConditionsPerRule) {
      return { ok: false, error: 'too_many_conditions' };
    }
    const list = [];
    for (let i = 0; i < ruleInput.conditions.length; i += 1) {
      if (!Object.hasOwn(ruleInput.conditions, i)) return { ok: false, error: 'invalid_conditions' };
      const cond = ruleInput.conditions[i];
      if (!isPlainObject(cond) || hasForbiddenOwnKey(cond)) {
        return { ok: false, error: 'invalid_condition' };
      }
      if (typeof cond.stat !== 'string') return { ok: false, error: 'unknown_stat_key' };
      const stat = cond.stat.toUpperCase();
      if (isForbiddenKey(cond.stat) || !RESOURCE_ATTR_SET.has(stat)) {
        return { ok: false, error: 'unknown_stat_key' };
      }
      const op = cond.op === undefined ? '>=' : cond.op;
      if (typeof op !== 'string' || !RULE_OP_SET.has(op)) {
        return { ok: false, error: 'invalid_operator' };
      }
      if (typeof cond.value !== 'number' || !Number.isFinite(cond.value)) {
        return { ok: false, error: 'invalid_threshold_value' };
      }
      if (cond.value < RESOURCE_SPAWN_LIMITS.minStat || cond.value > RESOURCE_SPAWN_LIMITS.maxStat) {
        return { ok: false, error: 'threshold_out_of_range' };
      }
      list.push({ stat, op, value: cond.value });
    }
    return { ok: true, conditions: list };
  }

  if (hasThresholds) {
    if (!isPlainObject(ruleInput.thresholds)) return { ok: false, error: 'invalid_thresholds' };
    if (hasForbiddenOwnKey(ruleInput.thresholds)) return { ok: false, error: 'forbidden_key' };
    const keys = Object.keys(ruleInput.thresholds);
    if (keys.length === 0) return { ok: false, error: 'empty_conditions' };
    if (keys.length > RESOURCE_SPAWN_LIMITS.maxConditionsPerRule) {
      return { ok: false, error: 'too_many_conditions' };
    }
    const list = [];
    for (let i = 0; i < keys.length; i += 1) {
      const rawKey = keys[i];
      if (isForbiddenKey(rawKey)) return { ok: false, error: 'forbidden_key' };
      const stat = rawKey.toUpperCase();
      if (!RESOURCE_ATTR_SET.has(stat)) return { ok: false, error: 'unknown_stat_key' };
      const value = ruleInput.thresholds[rawKey];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { ok: false, error: 'invalid_threshold_value' };
      }
      if (value < RESOURCE_SPAWN_LIMITS.minStat || value > RESOURCE_SPAWN_LIMITS.maxStat) {
        return { ok: false, error: 'threshold_out_of_range' };
      }
      list.push({ stat, op: '>=', value });
    }
    return { ok: true, conditions: list };
  }

  return { ok: false, error: 'empty_conditions' };
}

function compareCondition(actual, op, target) {
  switch (op) {
    case '>=': return actual >= target;
    case '>': return actual > target;
    case '<=': return actual <= target;
    case '<': return actual < target;
    case '==': return actual === target;
    default: return false;
  }
}

function formatConditionsSummary(conditions) {
  return conditions.map((c) => `${c.stat} ${c.op} ${c.value}`).join(' && ');
}

function scoreSpawnWithWeights(spawn, weights, totalWeight) {
  const keys = Object.keys(weights);
  let weightedSum = 0;
  let presentWeight = 0;
  for (let i = 0; i < keys.length; i += 1) {
    const stat = keys[i];
    const w = weights[stat];
    if (Object.hasOwn(spawn.stats, stat)) {
      weightedSum += spawn.stats[stat] * w;
      presentWeight += w;
    }
  }
  const rawScore = totalWeight > 0 ? weightedSum / totalWeight : 0;
  const score = roundTo(rawScore, 2);
  const percent = roundTo(rawScore / 10, 2);
  const weightCoverage = totalWeight > 0 ? roundTo(presentWeight / totalWeight, 3) : 0;
  return { score, percent, weightCoverage };
}

function projectSpawn(record, effectiveNow) {
  const isExpired = record.despawned || record.expiresAtMs <= effectiveNow;
  const remainingMs = isExpired ? 0 : Math.max(0, record.expiresAtMs - effectiveNow);
  return {
    id: record.id,
    name: record.name,
    resourceId: record.resourceId,
    resourceClass: record.resourceClass,
    planets: [...record.planets],
    stats: { ...record.stats },
    spawnedAtMs: record.spawnedAtMs,
    expiresAtMs: record.expiresAtMs,
    expiredAtMs: isExpired ? (record.expiredAtMs ?? record.expiresAtMs) : null,
    ttlRemainingMs: remainingMs,
    active: !isExpired,
    status: isExpired ? 'expired' : 'active',
    despawnReason: isExpired ? (record.despawnReason ?? 'ttl') : null,
    updatedAtMs: record.updatedAtMs,
    surveyType: record.surveyType,
  };
}

function projectRule(rule) {
  return {
    id: rule.id,
    label: rule.label,
    planet: rule.planet,
    resourceClass: rule.resourceClass,
    enabled: rule.enabled,
    conditions: rule.conditions.map((c) => ({ ...c })),
    summary: formatConditionsSummary(rule.conditions),
    createdAtMs: rule.createdAtMs,
  };
}

function matchesPlanet(spawn, planetFilter) {
  if (!planetFilter || planetFilter === 'all') return true;
  return spawn.planets.includes(planetFilter);
}

function matchesRule(rule, spawn, effectiveNow) {
  if (!rule.enabled) return null;
  if (spawn.despawned || spawn.expiresAtMs <= effectiveNow) return null;
  if (rule.planet && rule.planet !== 'all' && !spawn.planets.includes(rule.planet)) {
    return null;
  }
  if (rule.resourceClass) {
    const hay = spawn.resourceClass.toLowerCase();
    if (!hay.includes(rule.resourceClass)) return null;
  }
  const matchedStats = {};
  for (let i = 0; i < rule.conditions.length; i += 1) {
    const cond = rule.conditions[i];
    if (!Object.hasOwn(spawn.stats, cond.stat)) return null;
    const actual = spawn.stats[cond.stat];
    if (!compareCondition(actual, cond.op, cond.value)) return null;
    matchedStats[cond.stat] = actual;
  }
  return matchedStats;
}

// Reuses economy-messages.js ResourceListForSurveyMessage parser and BazaarSurveyModel
// to normalize survey resource lists into spawn-ready descriptor records.
export function extractSurveyResourceSpawns(messageOrPacket) {
  let msg = messageOrPacket;
  if (messageOrPacket instanceof Uint8Array) {
    try {
      msg = parseResourceListForSurveyMessage(messageOrPacket);
    } catch {
      return fail('invalid_survey_message');
    }
  }
  if (!isPlainObject(msg) || hasForbiddenOwnKey(msg) || msg.type !== SURVEY_MSG_NAME) {
    return fail('invalid_survey_message');
  }
  if (!Array.isArray(msg.data)) {
    return fail('invalid_survey_data');
  }

  const model = new BazaarSurveyModel();
  try {
    model.apply(msg);
  } catch {
    return fail('invalid_survey_message');
  }

  const tool = model.getSurveyTool();
  const surveyResources = model.getSurveyResources({ sortBy: 'name' });
  const spawns = [];
  for (let i = 0; i < surveyResources.length; i += 1) {
    const item = surveyResources[i];
    const safeName = sanitizeText(item.resourceName, RESOURCE_SPAWN_LIMITS.maxNameLength);
    const rawId = sanitizeText(item.resourceId || safeName, 64);
    const id = isValidSafeKey(rawId)
      ? rawId
      : safeName.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
    if (!id || !isValidSafeKey(id) || !safeName) continue;
    spawns.push({
      id,
      name: safeName,
      resourceId: sanitizeText(item.resourceId, 64),
      resourceClass: sanitizeText(item.parentClassName, RESOURCE_SPAWN_LIMITS.maxClassLength),
      surveyType: sanitizeText(tool.surveyType, 64),
      surveyToolId: sanitizeText(tool.surveyToolId, 64),
    });
  }

  return deepFreeze({
    ok: true,
    surveyType: sanitizeText(tool.surveyType, 64),
    surveyToolId: sanitizeText(tool.surveyToolId, 64),
    spawns,
  });
}

export function createResourceSpawnAlertsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxSpawns = clampCap(
    options.maxSpawns,
    RESOURCE_SPAWN_LIMITS.defaultMaxSpawns,
    1,
    RESOURCE_SPAWN_LIMITS.maxSpawnsCap,
  );
  const maxRules = clampCap(
    options.maxRules,
    RESOURCE_SPAWN_LIMITS.defaultMaxRules,
    1,
    RESOURCE_SPAWN_LIMITS.maxRulesCap,
  );
  const maxAlerts = clampCap(
    options.maxAlerts,
    RESOURCE_SPAWN_LIMITS.defaultMaxAlerts,
    1,
    RESOURCE_SPAWN_LIMITS.maxAlertsCap,
  );
  const defaultTtlMs = clampCap(
    options.defaultTtlMs,
    RESOURCE_SPAWN_LIMITS.defaultTtlMs,
    1,
    RESOURCE_SPAWN_LIMITS.maxTtlMs,
  );
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs =
    typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : 0;

  let currentNowMs = initialNowMs;
  let seq = 0;
  let alertSeq = 0;
  let planetFilter = 'all';
  let activeWeights = { ...DEFAULT_RANK_WEIGHTS };
  let activeTotalWeight = 100;

  const spawns = new Map();
  const rules = new Map();
  const alerts = [];
  const firedPairs = new Set();
  const subscribers = new Set();

  function readNow(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs === 'number' && Number.isFinite(explicitNowMs)) {
        return explicitNowMs < currentNowMs ? currentNowMs : explicitNowMs;
      }
      return currentNowMs;
    }
    if (clockFn) {
      const value = clockFn();
      if (typeof value === 'number' && Number.isFinite(value)) {
        if (value > currentNowMs) currentNowMs = value;
      }
    }
    return currentNowMs;
  }

  function advanceClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs !== 'number' || !Number.isFinite(explicitNowMs)) {
        return { ok: false, nowMs: currentNowMs };
      }
      if (explicitNowMs > currentNowMs) currentNowMs = explicitNowMs;
      return { ok: true, nowMs: currentNowMs };
    }
    return { ok: true, nowMs: readNow() };
  }

  function collectAvailablePlanets() {
    const set = new Set(SWG_PLANETS);
    for (const record of spawns.values()) {
      for (let i = 0; i < record.planets.length; i += 1) {
        set.add(record.planets[i]);
      }
    }
    return [...set].sort(compareText);
  }

  function buildRankings(effectiveNow, weights, totalWeight, filter) {
    const ranked = [];
    for (const record of spawns.values()) {
      const projected = projectSpawn(record, effectiveNow);
      if (!projected.active) continue;
      if (!matchesPlanet(projected, filter)) continue;
      const metrics = scoreSpawnWithWeights(projected, weights, totalWeight);
      ranked.push({
        ...projected,
        score: metrics.score,
        percent: metrics.percent,
        weightCoverage: metrics.weightCoverage,
      });
    }
    ranked.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return compareText(a.id, b.id);
    });
    return ranked.map((entry, idx) => ({ rank: idx + 1, ...entry }));
  }

  function buildSnapshot(effectiveNow) {
    const allProjected = [];
    const activeSpawns = [];
    const expiredSpawns = [];
    let totalActive = 0;
    let totalExpired = 0;

    for (const record of spawns.values()) {
      const proj = projectSpawn(record, effectiveNow);
      allProjected.push(proj);
      if (proj.active) totalActive += 1;
      else totalExpired += 1;
      if (!matchesPlanet(proj, planetFilter)) continue;
      if (proj.active) activeSpawns.push(proj);
      else expiredSpawns.push(proj);
    }

    allProjected.sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id));
    activeSpawns.sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id));
    expiredSpawns.sort((a, b) => (b.expiredAtMs ?? 0) - (a.expiredAtMs ?? 0) || compareText(a.id, b.id));

    const rankings = buildRankings(effectiveNow, activeWeights, activeTotalWeight, planetFilter);
    const rulesList = [...rules.values()].map(projectRule);
    rulesList.sort((a, b) => a.createdAtMs - b.createdAtMs || compareText(a.id, b.id));

    const alertsList = alerts
      .slice()
      .reverse()
      .map((a) => ({
        ...a,
        planets: [...a.planets],
        matchedStats: { ...a.matchedStats },
      }));

    return deepFreeze({
      nowMs: effectiveNow,
      planetFilter,
      planets: collectAvailablePlanets(),
      activeWeights: { ...activeWeights },
      activeTotalWeight,
      spawns: activeSpawns,
      allSpawns: allProjected,
      activeSpawns,
      expiredSpawns,
      rankings,
      rules: rulesList,
      alerts: alertsList,
      counts: {
        totalSpawns: spawns.size,
        activeSpawns: totalActive,
        expiredSpawns: totalExpired,
        filteredActiveSpawns: activeSpawns.length,
        rules: rules.size,
        alerts: alerts.length,
      },
      limits: {
        maxSpawns,
        maxRules,
        maxAlerts,
        defaultTtlMs,
      },
      surveyMessageName: RESOURCE_SPAWN_LIMITS.surveyMessageName,
    });
  }

  function notify(effectiveNow) {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(effectiveNow);
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function recordAlert(rule, spawn, matchedStats, effectiveNow) {
    const pairKey = `${rule.id}\0${spawn.id}`;
    if (firedPairs.has(pairKey)) return null;
    firedPairs.add(pairKey);

    alertSeq += 1;
    const alert = {
      id: `alert-${alertSeq}`,
      ruleId: rule.id,
      ruleLabel: rule.label,
      ruleSummary: formatConditionsSummary(rule.conditions),
      spawnId: spawn.id,
      spawnName: spawn.name,
      resourceClass: spawn.resourceClass,
      planets: [...spawn.planets],
      matchedStats: { ...matchedStats },
      triggeredAtMs: effectiveNow,
    };
    alerts.push(alert);
    while (alerts.length > maxAlerts) {
      alerts.shift();
    }
    return deepFreeze({
      ...alert,
      planets: [...alert.planets],
      matchedStats: { ...alert.matchedStats },
    });
  }

  function evaluateRulesForSpawn(spawn, effectiveNow) {
    const triggered = [];
    for (const rule of rules.values()) {
      const matched = matchesRule(rule, spawn, effectiveNow);
      if (matched) {
        const alert = recordAlert(rule, spawn, matched, effectiveNow);
        if (alert) triggered.push(alert);
      }
    }
    return triggered;
  }

  function evaluateRuleForAllSpawns(rule, effectiveNow) {
    const triggered = [];
    for (const spawn of spawns.values()) {
      const matched = matchesRule(rule, spawn, effectiveNow);
      if (matched) {
        const alert = recordAlert(rule, spawn, matched, effectiveNow);
        if (alert) triggered.push(alert);
      }
    }
    return triggered;
  }

  function clearFiredPairsForSpawn(spawnId) {
    const suffix = `\0${spawnId}`;
    for (const key of [...firedPairs]) {
      if (key.endsWith(suffix)) firedPairs.delete(key);
    }
  }

  function clearFiredPairsForRule(ruleId) {
    const prefix = `${ruleId}\0`;
    for (const key of [...firedPairs]) {
      if (key.startsWith(prefix)) firedPairs.delete(key);
    }
  }

  function evictSpawnIfNeeded(effectiveNow) {
    while (spawns.size >= maxSpawns) {
      let victimId = null;
      let victimExpired = false;
      let victimSeq = Infinity;

      for (const [id, record] of spawns) {
        const isExpired = record.despawned || record.expiresAtMs <= effectiveNow;
        if (isExpired && !victimExpired) {
          victimId = id;
          victimExpired = true;
          victimSeq = record.seq;
        } else if (isExpired === victimExpired && record.seq < victimSeq) {
          victimId = id;
          victimSeq = record.seq;
        }
      }
      if (victimId === null) break;
      spawns.delete(victimId);
      clearFiredPairsForSpawn(victimId);
    }
  }

  function expireStaleSpawns(effectiveNow) {
    const expiredIds = [];
    for (const record of spawns.values()) {
      if (!record.despawned && record.expiresAtMs <= effectiveNow) {
        record.despawned = true;
        record.despawnReason = 'ttl';
        record.expiredAtMs = record.expiresAtMs;
        expiredIds.push(record.id);
      }
    }
    return expiredIds;
  }

  function upsertSpawn(sp) {
    if (!isPlainObject(sp)) return fail('invalid_spawn');
    if (hasForbiddenOwnKey(sp)) return fail('forbidden_key');

    const rawId = sp.id;
    if (!isValidSafeKey(rawId)) return fail('invalid_spawn_id');

    const name = sanitizeText(sp.name ?? sp.resourceName ?? '', RESOURCE_SPAWN_LIMITS.maxNameLength);
    if (!name) return fail('invalid_spawn_name');

    const resourceClass = sanitizeText(
      sp.resourceClass ?? sp.parentClassName ?? sp.className ?? '',
      RESOURCE_SPAWN_LIMITS.maxClassLength,
    );
    const resourceId = sanitizeText(sp.resourceId ?? '', 64);
    const surveyType = sanitizeText(sp.surveyType ?? '', 64);

    const planetsRes = normalizePlanets(sp);
    if (!planetsRes.ok) return fail(planetsRes.error);

    const statsRes = normalizeStats(sp.stats !== undefined ? sp.stats : sp.attributes);
    if (!statsRes.ok) return fail(statsRes.error);

    const nowMs = readNow();
    let spawnedAtMs = nowMs;
    if (sp.spawnedAtMs !== undefined) {
      if (typeof sp.spawnedAtMs !== 'number' || !Number.isFinite(sp.spawnedAtMs)) {
        return fail('invalid_spawned_at');
      }
      spawnedAtMs = sp.spawnedAtMs;
    }

    let expiresAtMs;
    if (sp.expiresAtMs !== undefined) {
      if (typeof sp.expiresAtMs !== 'number' || !Number.isFinite(sp.expiresAtMs)) {
        return fail('invalid_expires_at');
      }
      expiresAtMs = sp.expiresAtMs;
    } else if (sp.ttlMs !== undefined) {
      if (typeof sp.ttlMs !== 'number' || !Number.isFinite(sp.ttlMs) || sp.ttlMs <= 0) {
        return fail('invalid_ttl_ms');
      }
      const clampedTtl = Math.min(sp.ttlMs, RESOURCE_SPAWN_LIMITS.maxTtlMs);
      expiresAtMs = spawnedAtMs + clampedTtl;
      if (!Number.isFinite(expiresAtMs)) return fail('invalid_ttl_ms');
    } else {
      expiresAtMs = spawnedAtMs + defaultTtlMs;
    }

    const existing = spawns.get(rawId);
    if (!existing) {
      evictSpawnIfNeeded(nowMs);
    } else if (existing.despawned || existing.expiresAtMs <= nowMs) {
      clearFiredPairsForSpawn(rawId);
    }

    const manuallyInactive = sp.active === false;
    const isExpired = manuallyInactive || expiresAtMs <= nowMs;
    seq += 1;

    const record = {
      id: rawId,
      name,
      resourceId,
      resourceClass,
      planets: planetsRes.planets,
      stats: statsRes.stats,
      spawnedAtMs,
      expiresAtMs,
      expiredAtMs: isExpired ? (manuallyInactive ? nowMs : expiresAtMs) : null,
      despawned: isExpired,
      despawnReason: isExpired ? (manuallyInactive ? 'manual' : 'ttl') : null,
      updatedAtMs: nowMs,
      surveyType,
      seq,
    };

    spawns.set(rawId, record);

    const triggeredAlerts = !record.despawned ? evaluateRulesForSpawn(record, nowMs) : [];
    notify(nowMs);

    return deepFreeze({
      ok: true,
      spawn: projectSpawn(record, nowMs),
      triggeredAlerts,
    });
  }

  function despawn(id) {
    if (!isValidSafeKey(id)) return fail('invalid_spawn_id');
    const record = spawns.get(id);
    if (!record) return fail('spawn_not_found');

    const nowMs = readNow();
    if (record.despawned || record.expiresAtMs <= nowMs) {
      if (!record.despawned) {
        record.despawned = true;
        record.despawnReason = 'ttl';
        record.expiredAtMs = record.expiresAtMs;
      }
      return deepFreeze({
        ok: true,
        changed: false,
        spawn: projectSpawn(record, nowMs),
      });
    }

    record.despawned = true;
    record.despawnReason = 'manual';
    record.expiredAtMs = nowMs;
    record.updatedAtMs = nowMs;
    clearFiredPairsForSpawn(id);
    notify(nowMs);

    return deepFreeze({
      ok: true,
      changed: true,
      spawn: projectSpawn(record, nowMs),
    });
  }

  function addWatchRule(rule) {
    if (!isPlainObject(rule)) return fail('invalid_rule');
    if (hasForbiddenOwnKey(rule)) return fail('forbidden_key');

    const rawId = rule.id !== undefined ? rule.id : rule.ruleId;
    if (!isValidSafeKey(rawId)) return fail('invalid_rule_id');

    const condRes = normalizeConditions(rule);
    if (!condRes.ok) return fail(condRes.error);

    let planet = 'all';
    if (rule.planet !== undefined && rule.planet !== null && rule.planet !== '' && rule.planet !== 'all') {
      const normalized = normalizePlanet(rule.planet);
      if (!normalized) return fail('invalid_planet');
      planet = normalized;
    }

    const resourceClass = sanitizeText(
      rule.resourceClass ?? rule.parentClassName ?? '',
      RESOURCE_SPAWN_LIMITS.maxClassLength,
    ).toLowerCase();

    const label =
      sanitizeText(rule.label ?? rule.name ?? rawId, RESOURCE_SPAWN_LIMITS.maxNameLength) || rawId;
    const enabled = rule.enabled !== false;

    const nowMs = readNow();
    if (!rules.has(rawId) && rules.size >= maxRules) {
      return fail('rules_limit_reached');
    }
    if (rules.has(rawId)) {
      clearFiredPairsForRule(rawId);
    }

    const record = {
      id: rawId,
      label,
      planet,
      resourceClass,
      enabled,
      conditions: condRes.conditions,
      createdAtMs: nowMs,
    };
    rules.set(rawId, record);

    const triggeredAlerts = record.enabled ? evaluateRuleForAllSpawns(record, nowMs) : [];
    notify(nowMs);

    return deepFreeze({
      ok: true,
      rule: projectRule(record),
      triggeredAlerts,
    });
  }

  function removeWatchRule(ruleId) {
    if (!isValidSafeKey(ruleId)) return fail('invalid_rule_id');
    if (!rules.has(ruleId)) return fail('rule_not_found');

    rules.delete(ruleId);
    clearFiredPairsForRule(ruleId);
    const nowMs = readNow();
    notify(nowMs);

    return deepFreeze({
      ok: true,
      removed: true,
      ruleId,
    });
  }

  function setPlanetFilter(planet) {
    let nextFilter = 'all';
    if (planet !== undefined && planet !== null && planet !== '') {
      if (typeof planet !== 'string') return fail('invalid_planet');
      const trimmed = planet.trim().toLowerCase();
      if (trimmed === '' || trimmed === 'all') {
        nextFilter = 'all';
      } else {
        const normalized = normalizePlanet(trimmed);
        if (!normalized) return fail('invalid_planet');
        nextFilter = normalized;
      }
    }
    planetFilter = nextFilter;
    const nowMs = readNow();
    notify(nowMs);
    return deepFreeze({ ok: true, planetFilter });
  }

  function rankForWeights(weights) {
    const res = normalizeWeights(weights);
    if (!res.ok) return fail(res.error);

    activeWeights = res.weights;
    activeTotalWeight = res.totalWeight;
    const nowMs = readNow();
    const rankings = buildRankings(nowMs, activeWeights, activeTotalWeight, planetFilter);
    notify(nowMs);

    return deepFreeze({
      ok: true,
      weights: { ...activeWeights },
      totalWeight: activeTotalWeight,
      planetFilter,
      rankings,
    });
  }

  function tick(nowMs) {
    const adv = advanceClock(nowMs);
    if (!adv.ok) return fail('invalid_now_ms');

    const effectiveNow = adv.nowMs;
    const expiredIds = expireStaleSpawns(effectiveNow);
    const triggeredAlerts = [];
    for (const spawn of spawns.values()) {
      if (!spawn.despawned) {
        const fired = evaluateRulesForSpawn(spawn, effectiveNow);
        for (let i = 0; i < fired.length; i += 1) {
          triggeredAlerts.push(fired[i]);
        }
      }
    }

    if (expiredIds.length > 0 || triggeredAlerts.length > 0) {
      notify(effectiveNow);
    }

    let activeCount = 0;
    let expiredCount = 0;
    for (const record of spawns.values()) {
      if (record.despawned || record.expiresAtMs <= effectiveNow) expiredCount += 1;
      else activeCount += 1;
    }

    return deepFreeze({
      ok: true,
      nowMs: effectiveNow,
      expiredIds,
      activeCount,
      expiredCount,
      triggeredAlerts,
    });
  }

  function getSnapshot(nowMs) {
    const effectiveNow = readNow(nowMs);
    return buildSnapshot(effectiveNow);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    spawns.clear();
    rules.clear();
    alerts.length = 0;
    firedPairs.clear();
    seq = 0;
    alertSeq = 0;
    planetFilter = 'all';
    activeWeights = { ...DEFAULT_RANK_WEIGHTS };
    activeTotalWeight = 100;
    currentNowMs = initialNowMs;
    notify(currentNowMs);
  }

  return Object.freeze({
    upsertSpawn,
    despawn,
    addWatchRule,
    removeWatchRule,
    setPlanetFilter,
    rankForWeights,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

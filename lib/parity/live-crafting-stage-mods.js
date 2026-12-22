// Live Crafting Stage, Experimentation Mods & Schematics runtime.
// Wires all 6 crafting ObjControllerMessage CM_* codecs (269, 275, 446, 553, 554, 1248),
// crafting-buff-messages.js codecs/constants, and canonical crafting stages into a
// deterministic, bounded, deeply frozen state machine.
//
// Browser/Node-safe pure ESM: zero node:* imports, zero Buffer, zero host paths.

import { opcode, LoginError } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
  getParityControllerOwner,
} from './index.js';
import {
  CONTROLLER_WAVE4_CODES,
  parseControllerWave4Payload,
} from './controller-wave4.js';
import {
  CONTROLLER_WAVE7_CODES,
  parseControllerWave7Payload,
} from './controller-wave7.js';
import {
  BUFF_BUILDER_CONTROLLER_IDS,
  BUFF_BUILDER_ORIGIN,
  DEFAULT_CONTROLLER_FLAGS,
  CRAFTING_BUFF_MESSAGE_NAMES,
  parseCraftingBuffMessage,
  parseCommoditiesItemTypeListRequest,
  parseCommoditiesResourceTypeListRequest,
} from './crafting-buff-messages.js';
import { SWG_CRAFTING_STAGES } from './ui-mediators-wave2.js';

export {
  BUFF_BUILDER_ORIGIN,
  DEFAULT_CONTROLLER_FLAGS,
  CRAFTING_BUFF_MESSAGE_NAMES,
};

export const CRAFTING_STAGES = SWG_CRAFTING_STAGES;

export const CRAFTING_STAGE_MOD_CODES = Object.freeze({
  CM_nextStageReady: CONTROLLER_WAVE4_CODES.CM_nextStageReady, // 269
  CM_experimentResult: CONTROLLER_WAVE4_CODES.CM_experimentResult, // 275
  CM_nextCraftingStageResult: CONTROLLER_WAVE4_CODES.CM_nextCraftingStageResult, // 446
  CM_modData: CONTROLLER_WAVE4_CODES.CM_modData, // 553
  CM_cancelMod: CONTROLLER_WAVE4_CODES.CM_cancelMod, // 554
  CM_openRecipe: CONTROLLER_WAVE7_CODES.CM_openRecipe, // 1248
});

export const CRAFTING_STAGE_MOD_CODE_LIST = Object.freeze([
  CRAFTING_STAGE_MOD_CODES.CM_nextStageReady,
  CRAFTING_STAGE_MOD_CODES.CM_experimentResult,
  CRAFTING_STAGE_MOD_CODES.CM_nextCraftingStageResult,
  CRAFTING_STAGE_MOD_CODES.CM_modData,
  CRAFTING_STAGE_MOD_CODES.CM_cancelMod,
  CRAFTING_STAGE_MOD_CODES.CM_openRecipe,
]);

export const QUALITY_ATTRIBUTES = Object.freeze([
  'OQ',
  'SR',
  'PE',
  'DR',
  'CD',
  'FL',
  'HR',
  'MA',
  'UT',
]);

export const QUALITY_ATTRIBUTE_LABELS = Object.freeze({
  OQ: 'Overall Quality',
  SR: 'Shock Resistance',
  PE: 'Potential Energy',
  DR: 'Decay Resistance',
  CD: 'Conductivity',
  FL: 'Flavor',
  HR: 'Heat Resistance',
  MA: 'Malleability',
  UT: 'Unit Toughness',
});

export const DEFAULT_ATTRIBUTE_WEIGHTS = Object.freeze({
  OQ: 0.35,
  SR: 0.1,
  PE: 0.15,
  DR: 0.1,
  CD: 0.08,
  FL: 0.04,
  HR: 0.06,
  MA: 0.06,
  UT: 0.06,
});

export const EXPERIMENT_RESULT_CODES = Object.freeze({
  0: 'success',
  1: 'critical_success',
  2: 'great_success',
  3: 'good_success',
  4: 'moderate_success',
  5: 'marginal_success',
  6: 'failure',
  7: 'critical_failure',
  8: 'invalid_stage',
});

export const DEFAULT_LIMITS = Object.freeze({
  maxMods: 64,
  maxHistory: 64,
  maxRecipes: 64,
  maxSubscribers: 64,
  minComplexity: 1,
  maxComplexity: 100,
  minModValue: -500,
  maxModValue: 500,
  maxAttrValue: 1000,
  maxStringLength: 128,
});

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;
const WAVE4_CRAFTING_SET = new Set([269, 275, 446, 553, 554]);
const WAVE7_CRAFTING_SET = new Set([1248]);
const BUFF_BUILDER_CODE_SET = new Set([
  BUFF_BUILDER_CONTROLLER_IDS.CM_buffBuilderChange,
  BUFF_BUILDER_CONTROLLER_IDS.CM_buffBuilderStart,
]);
const STAGE_SET = new Set(CRAFTING_STAGES);
const ATTR_SET = new Set(QUALITY_ATTRIBUTES);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const DECIMAL_INT64_RE = /^-?\d{1,20}$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const UINT32_MAX = 0xffffffff;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(key) {
  if (typeof key !== 'string') return true;
  const trimmed = key.trim();
  return (
    FORBIDDEN_KEYS.has(key)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function sanitizeString(value, maxLength, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') return null;
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').trim();
  if (!cleaned) return allowEmpty ? '' : null;
  if (isForbiddenKey(cleaned)) return null;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function sanitizeKey(key, maxLength) {
  if (typeof key !== 'string') return null;
  if (isForbiddenKey(key)) return null;
  return sanitizeString(key, maxLength, { allowEmpty: false });
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return fallback;
  }
  return clamp(value, min, max);
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function isValidByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function normalizeInt64String(value) {
  if (typeof value === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!DECIMAL_INT64_RE.test(trimmed)) return null;
    try {
      const parsed = BigInt(trimmed);
      if (parsed < INT64_MIN || parsed > INT64_MAX) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }
  return null;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const prop = value[keys[i]];
    if (prop !== null && typeof prop === 'object') {
      deepFreeze(prop, seen);
    }
  }
  return Object.freeze(value);
}

function classifyModWeights(key, source) {
  const lower = key.toLowerCase();
  if (lower.includes('experiment')) {
    return { assemblyWeight: 0.2, experimentWeight: 1.0 };
  }
  if (lower.includes('assembly')) {
    return { assemblyWeight: 1.0, experimentWeight: 0.2 };
  }
  if (source === 'cm_mod_data') {
    return { assemblyWeight: 0.6, experimentWeight: 0.6 };
  }
  return { assemblyWeight: 0.5, experimentWeight: 0.5 };
}

function createEmptyCmCounts() {
  return {
    269: 0,
    275: 0,
    446: 0,
    553: 0,
    554: 0,
    1248: 0,
  };
}

function createInitialBuffSession() {
  return {
    active: false,
    bufferId: null,
    recipientId: null,
    origin: BUFF_BUILDER_ORIGIN.O_UNKNOWN,
    credits: 0,
    accepted: false,
    componentCount: 0,
  };
}

function createDefaultAttrMaps(opts, maxAttrValue) {
  const values = new Map();
  const weights = new Map();
  const rawValues = isPlainObject(opts?.attributes) ? opts.attributes : null;
  const rawWeights = isPlainObject(opts?.weights) ? opts.weights : null;

  for (let i = 0; i < QUALITY_ATTRIBUTES.length; i += 1) {
    const attr = QUALITY_ATTRIBUTES[i];
    let val = 500;
    if (rawValues && Object.hasOwn(rawValues, attr)) {
      const candidate = rawValues[attr];
      if (typeof candidate === 'number' && Number.isFinite(candidate)) {
        val = clamp(candidate, 0, maxAttrValue);
      }
    }
    let weight = DEFAULT_ATTRIBUTE_WEIGHTS[attr];
    if (rawWeights && Object.hasOwn(rawWeights, attr)) {
      const candidate = rawWeights[attr];
      if (typeof candidate === 'number' && Number.isFinite(candidate)) {
        weight = clamp(candidate, 0, 1);
      }
    }
    values.set(attr, val);
    weights.set(attr, weight);
  }
  return { values, weights };
}

function resolveLimits(opts) {
  const raw = isPlainObject(opts?.limits) ? opts.limits : opts;
  const rawMinComplexity = clampInt(raw?.minComplexity, DEFAULT_LIMITS.minComplexity, 1, 100);
  const rawMaxComplexity = clampInt(raw?.maxComplexity, DEFAULT_LIMITS.maxComplexity, 1, 1000);
  const minComplexity = Math.min(rawMinComplexity, rawMaxComplexity);
  const maxComplexity = Math.max(rawMinComplexity, rawMaxComplexity);
  const rawMinModValue = (typeof raw?.minModValue === 'number' && Number.isFinite(raw.minModValue))
    ? raw.minModValue
    : DEFAULT_LIMITS.minModValue;
  const rawMaxModValue = (typeof raw?.maxModValue === 'number' && Number.isFinite(raw.maxModValue))
    ? raw.maxModValue
    : DEFAULT_LIMITS.maxModValue;
  const minModValue = Math.min(rawMinModValue, rawMaxModValue);
  const maxModValue = Math.max(rawMinModValue, rawMaxModValue);
  return Object.freeze({
    maxMods: clampInt(raw?.maxMods, DEFAULT_LIMITS.maxMods, 1, 512),
    maxHistory: clampInt(raw?.maxHistory, DEFAULT_LIMITS.maxHistory, 1, 512),
    maxRecipes: clampInt(raw?.maxRecipes, DEFAULT_LIMITS.maxRecipes, 1, 512),
    maxSubscribers: clampInt(raw?.maxSubscribers, DEFAULT_LIMITS.maxSubscribers, 1, 256),
    minComplexity,
    maxComplexity,
    minModValue,
    maxModValue,
    maxAttrValue: (typeof raw?.maxAttrValue === 'number' && Number.isFinite(raw.maxAttrValue) && raw.maxAttrValue > 0)
      ? raw.maxAttrValue
      : DEFAULT_LIMITS.maxAttrValue,
    maxStringLength: clampInt(raw?.maxStringLength, DEFAULT_LIMITS.maxStringLength, 8, 1024),
  });
}

function decodeControllerCode(code, payload) {
  if (WAVE4_CRAFTING_SET.has(code)) {
    const owner = getParityControllerOwner(code);
    if (owner === 'controller-wave4') {
      return parseParityControllerPayload(code, payload) ?? parseControllerWave4Payload(code, payload);
    }
    return parseControllerWave4Payload(code, payload);
  }
  if (WAVE7_CRAFTING_SET.has(code)) {
    const owner = getParityControllerOwner(code);
    if (owner === 'controller-wave7') {
      return parseParityControllerPayload(code, payload) ?? parseControllerWave7Payload(code, payload);
    }
    return parseControllerWave7Payload(code, payload);
  }
  return undefined;
}

export function createCraftingStageModsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const limits = resolveLimits(options);
  const initialComplexity = clampInt(
    options.complexity,
    clamp(15, limits.minComplexity, limits.maxComplexity),
    limits.minComplexity,
    limits.maxComplexity,
  );
  const initialStage = (typeof options.stage === 'string' && STAGE_SET.has(options.stage))
    ? options.stage
    : 'idle';

  const subscribers = new Set();
  const mods = new Map();
  const crcToKey = new Map();
  let attrValues = new Map();
  let attrWeights = new Map();

  let stage = initialStage;
  let nextStageReady = false;
  let activeRecipeId = null;
  let recipes = [];
  let complexity = initialComplexity;
  let lastStageResult = null;
  let lastExperimentResult = null;
  let lastCancelledModCrc = null;
  let lastRequestId = null;
  let lastSequenceId = null;
  let commodityVersions = { itemTypes: '', resourceTypes: '' };
  let buffSession = createInitialBuffSession();
  let cmCounts = createEmptyCmCounts();
  let packetsApplied = 0;
  let messagesApplied = 0;
  let unknownPackets = 0;
  let malformedPackets = 0;
  let experimentCount = 0;
  let successCount = 0;
  let failureCount = 0;
  let history = [];
  let eventSeq = 0;

  function initAttributes() {
    const init = createDefaultAttrMaps(options, limits.maxAttrValue);
    attrValues = init.values;
    attrWeights = init.weights;
  }
  initAttributes();

  function recordHistory(kind, detail) {
    eventSeq += 1;
    history.push({ seq: eventSeq, kind, detail });
    if (history.length > limits.maxHistory) {
      history.splice(0, history.length - limits.maxHistory);
    }
  }

  function addRecipe(recipeId) {
    const existingIdx = recipes.indexOf(recipeId);
    if (existingIdx !== -1) {
      recipes.splice(existingIdx, 1);
    }
    recipes.push(recipeId);
    if (recipes.length > limits.maxRecipes) {
      recipes.splice(0, recipes.length - limits.maxRecipes);
    }
    activeRecipeId = recipeId;
  }

  function computeAttributesAndQuality() {
    let weightedSum = 0;
    let totalWeight = 0;
    const rows = [];

    for (let i = 0; i < QUALITY_ATTRIBUTES.length; i += 1) {
      const code = QUALITY_ATTRIBUTES[i];
      const value = attrValues.get(code) ?? 0;
      const weight = attrWeights.get(code) ?? 0;
      const normalized = clamp(value / limits.maxAttrValue, 0, 1);
      const contrib = normalized * weight;
      weightedSum += contrib;
      totalWeight += weight;
      rows.push({
        code,
        label: QUALITY_ATTRIBUTE_LABELS[code],
        value: round1(value),
        weight: round4(weight),
        normalized: round4(normalized),
        weightedContribution: round4(contrib),
      });
    }

    const qualityScore = totalWeight > 0 ? round4(clamp(weightedSum / totalWeight, 0, 1)) : 0;
    return {
      rows,
      totalWeight: round4(totalWeight),
      qualityScore,
      weightedQuality: round1(qualityScore * 1000),
    };
  }

  function computeSuccessChance() {
    const quality = computeAttributesAndQuality();
    let assemblyModTotal = 0;
    let experimentModTotal = 0;

    for (const entry of mods.values()) {
      assemblyModTotal += entry.value * entry.assemblyWeight;
      experimentModTotal += entry.value * entry.experimentWeight;
    }

    const complexitySpan = Math.max(1, limits.maxComplexity - limits.minComplexity);
    const complexityNorm = clamp((complexity - limits.minComplexity) / complexitySpan, 0, 1);
    const complexityPenalty = complexityNorm * 0.45;

    const assemblyRaw = 0.55
      + (quality.qualityScore * 0.25)
      + ((assemblyModTotal / 200) * 0.35)
      - complexityPenalty;
    const experimentRaw = 0.45
      + (quality.qualityScore * 0.3)
      + ((experimentModTotal / 200) * 0.4)
      - (complexityPenalty * 1.1);
    const criticalRaw = (quality.qualityScore * 0.12)
      + (Math.max(0, assemblyModTotal + experimentModTotal) / 1000);

    const assembly = round4(clamp(assemblyRaw, 0, 1));
    const experiment = round4(clamp(experimentRaw, 0, 1));
    const active = stage === 'experiment' ? experiment : assembly;
    const critical = round4(clamp(criticalRaw, 0, Math.min(0.25, active)));
    const failure = round4(clamp(1 - active, 0, 1));

    return deepFreeze({
      stage,
      complexity,
      qualityScore: quality.qualityScore,
      weightedQuality: quality.weightedQuality,
      totalWeight: quality.totalWeight,
      assemblyModTotal: round4(assemblyModTotal),
      experimentModTotal: round4(experimentModTotal),
      assembly,
      experiment,
      critical,
      failure,
      active,
    });
  }

  function buildSnapshot() {
    const quality = computeAttributesAndQuality();
    const probabilities = computeSuccessChance();
    const modList = [];
    for (const entry of mods.values()) {
      modList.push({
        key: entry.key,
        value: entry.value,
        crc: entry.crc,
        source: entry.source,
        assemblyWeight: entry.assemblyWeight,
        experimentWeight: entry.experimentWeight,
      });
    }
    modList.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    return deepFreeze({
      stage,
      stages: [...CRAFTING_STAGES],
      stageIndex: CRAFTING_STAGES.indexOf(stage),
      nextStageReady,
      activeRecipeId,
      recipes: [...recipes],
      complexity,
      mods: modList,
      modCount: modList.length,
      attributes: quality.rows,
      probabilities,
      lastStageResult: lastStageResult ? { ...lastStageResult } : null,
      lastExperimentResult: lastExperimentResult ? { ...lastExperimentResult } : null,
      lastCancelledModCrc,
      lastRequestId,
      lastSequenceId,
      commodityVersions: { ...commodityVersions },
      buffSession: { ...buffSession },
      stats: {
        packetsApplied,
        messagesApplied,
        unknownPackets,
        malformedPackets,
        cmCounts: { ...cmCounts },
        experimentCount,
        successCount,
        failureCount,
      },
      history: history.map((item) => ({ ...item })),
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    const current = [...subscribers];
    for (let i = 0; i < current.length; i += 1) {
      current[i](snap);
    }
  }

  function setModInternal(rawKey, rawValue, { source = 'manual', crc = null } = {}) {
    const key = sanitizeKey(rawKey, limits.maxStringLength);
    if (!key) {
      return deepFreeze({ ok: false, code: 'invalid_mod_key' });
    }
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
      return deepFreeze({ ok: false, code: 'non_finite_value' });
    }
    if (!mods.has(key) && mods.size >= limits.maxMods) {
      return deepFreeze({ ok: false, code: 'mod_cap_exceeded' });
    }
    const clampedValue = round4(clamp(rawValue, limits.minModValue, limits.maxModValue));
    const weights = classifyModWeights(key, source);
    const entry = {
      key,
      value: clampedValue,
      crc: (typeof crc === 'number' && Number.isInteger(crc) && crc >= 0 && crc <= UINT32_MAX) ? crc : null,
      source,
      assemblyWeight: weights.assemblyWeight,
      experimentWeight: weights.experimentWeight,
    };
    mods.set(key, entry);
    if (entry.crc !== null) {
      crcToKey.set(entry.crc, key);
    }
    return deepFreeze({ ok: true, key: entry.key, value: entry.value, crc: entry.crc });
  }

  function applyMod(key, value) {
    const res = setModInternal(key, value, { source: 'manual', crc: null });
    if (!res.ok) return res;
    recordHistory('mod', `${res.key}=${res.value}`);
    notify();
    return res;
  }

  function selectStage(nextStage) {
    if (typeof nextStage !== 'string' || !STAGE_SET.has(nextStage)) {
      return deepFreeze({ ok: false, code: 'invalid_stage' });
    }
    const previousStage = stage;
    stage = nextStage;
    if (nextStage !== previousStage) {
      nextStageReady = false;
    }
    recordHistory('stage', `${previousStage}->${stage}`);
    notify();
    return deepFreeze({ ok: true, stage, previousStage });
  }

  function setComplexity(val) {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return deepFreeze({ ok: false, code: 'non_finite_value' });
    }
    complexity = clamp(Math.trunc(val), limits.minComplexity, limits.maxComplexity);
    recordHistory('complexity', String(complexity));
    notify();
    return deepFreeze({ ok: true, complexity });
  }

  function applyAttributePatch(attrKey, value, weight) {
    if (isForbiddenKey(attrKey) || !ATTR_SET.has(attrKey)) {
      return deepFreeze({ ok: false, code: 'invalid_attribute' });
    }
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
      return deepFreeze({ ok: false, code: 'non_finite_value' });
    }
    if (weight !== undefined && (typeof weight !== 'number' || !Number.isFinite(weight))) {
      return deepFreeze({ ok: false, code: 'non_finite_value' });
    }
    if (value !== undefined) {
      attrValues.set(attrKey, clamp(value, 0, limits.maxAttrValue));
    }
    if (weight !== undefined) {
      attrWeights.set(attrKey, clamp(weight, 0, 1));
    }
    return deepFreeze({ ok: true, attribute: attrKey });
  }

  function handleMessageInternal(msg) {
    if (!isPlainObject(msg)) {
      return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
    }

    // Direct CM_* code or type dispatch
    const type = typeof msg.type === 'string' ? msg.type : null;
    const code = (typeof msg.code === 'number' && Number.isInteger(msg.code)) ? msg.code : null;

    if (code === 269 || type === 'CM_nextStageReady') {
      if (typeof msg.success !== 'boolean') {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      nextStageReady = msg.success;
      if (typeof msg.requestId === 'number' && Number.isInteger(msg.requestId)) {
        lastRequestId = msg.requestId;
      }
      if (typeof msg.sequenceId === 'number' && Number.isInteger(msg.sequenceId)) {
        lastSequenceId = msg.sequenceId;
      }
      cmCounts[269] += 1;
      messagesApplied += 1;
      recordHistory('CM_nextStageReady', msg.success ? 'ready' : 'not_ready');
      return deepFreeze({ ok: true, handled: true, code: 269, type: 'CM_nextStageReady', success: msg.success });
    }

    if (code === 275 || type === 'CM_experimentResult') {
      if (typeof msg.response !== 'number' || !Number.isInteger(msg.response)) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      const label = Object.hasOwn(EXPERIMENT_RESULT_CODES, msg.response)
        ? EXPERIMENT_RESULT_CODES[msg.response]
        : `code_${msg.response}`;
      lastExperimentResult = {
        requestId: (typeof msg.requestId === 'number' && Number.isInteger(msg.requestId)) ? msg.requestId : 0,
        response: msg.response,
        label,
        sequenceId: (typeof msg.sequenceId === 'number' && Number.isInteger(msg.sequenceId)) ? msg.sequenceId : 0,
      };
      lastRequestId = lastExperimentResult.requestId;
      lastSequenceId = lastExperimentResult.sequenceId;
      experimentCount += 1;
      if (msg.response >= 0 && msg.response <= 5) {
        successCount += 1;
      } else {
        failureCount += 1;
      }
      cmCounts[275] += 1;
      messagesApplied += 1;
      recordHistory('CM_experimentResult', label);
      return deepFreeze({ ok: true, handled: true, code: 275, type: 'CM_experimentResult', response: msg.response, label });
    }

    if (code === 446 || type === 'CM_nextCraftingStageResult') {
      if (typeof msg.response !== 'number' || !Number.isInteger(msg.response)) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      const advanced = msg.response === 0;
      if (advanced) {
        const curIdx = CRAFTING_STAGES.indexOf(stage);
        const nextIdx = Math.min(curIdx + 1, CRAFTING_STAGES.length - 1);
        stage = CRAFTING_STAGES[nextIdx];
        nextStageReady = false;
      }
      lastStageResult = {
        requestId: (typeof msg.requestId === 'number' && Number.isInteger(msg.requestId)) ? msg.requestId : 0,
        response: msg.response,
        sequenceId: (typeof msg.sequenceId === 'number' && Number.isInteger(msg.sequenceId)) ? msg.sequenceId : 0,
        advanced,
        stage,
      };
      lastRequestId = lastStageResult.requestId;
      lastSequenceId = lastStageResult.sequenceId;
      cmCounts[446] += 1;
      messagesApplied += 1;
      recordHistory('CM_nextCraftingStageResult', `${msg.response}:${stage}`);
      return deepFreeze({ ok: true, handled: true, code: 446, type: 'CM_nextCraftingStageResult', response: msg.response, stage });
    }

    if (code === 553 || type === 'CM_modData') {
      if (typeof msg.modCrc !== 'number' || !Number.isInteger(msg.modCrc) || msg.modCrc < 0 || msg.modCrc > UINT32_MAX) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_mod_crc' });
      }
      if (typeof msg.value !== 'number' || !Number.isFinite(msg.value)) {
        return deepFreeze({ ok: false, handled: false, code: 'non_finite_value' });
      }
      const key = `crc_${msg.modCrc}`;
      const res = setModInternal(key, msg.value, { source: 'cm_mod_data', crc: msg.modCrc });
      if (!res.ok) return res;
      cmCounts[553] += 1;
      messagesApplied += 1;
      recordHistory('CM_modData', `${key}=${res.value}`);
      return deepFreeze({ ok: true, handled: true, code: 553, type: 'CM_modData', modCrc: msg.modCrc, value: res.value });
    }

    if (code === 554 || type === 'CM_cancelMod') {
      if (typeof msg.value !== 'number' || !Number.isInteger(msg.value) || msg.value < 0 || msg.value > UINT32_MAX) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_mod_crc' });
      }
      const targetCrc = msg.value;
      const mappedKey = crcToKey.get(targetCrc);
      let removed = false;
      if (mappedKey && mods.delete(mappedKey)) {
        removed = true;
      }
      const fallbackKey = `crc_${targetCrc}`;
      if (mods.delete(fallbackKey)) {
        removed = true;
      }
      crcToKey.delete(targetCrc);
      lastCancelledModCrc = targetCrc;
      cmCounts[554] += 1;
      messagesApplied += 1;
      recordHistory('CM_cancelMod', `${targetCrc}:${removed ? 'removed' : 'noop'}`);
      return deepFreeze({ ok: true, handled: true, code: 554, type: 'CM_cancelMod', modCrc: targetCrc, removed });
    }

    if (code === 1248 || type === 'CM_openRecipe') {
      const recipeId = normalizeInt64String(msg.id);
      if (!recipeId) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_recipe_id' });
      }
      addRecipe(recipeId);
      if (stage === 'idle') {
        stage = 'draft';
      }
      cmCounts[1248] += 1;
      messagesApplied += 1;
      recordHistory('CM_openRecipe', recipeId);
      return deepFreeze({ ok: true, handled: true, code: 1248, type: 'CM_openRecipe', recipeId, stage });
    }

    if (type === 'CommoditiesItemTypeListRequest') {
      const version = sanitizeString(msg.version ?? '', limits.maxStringLength, { allowEmpty: true });
      if (version === null) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      commodityVersions = { ...commodityVersions, itemTypes: version };
      messagesApplied += 1;
      recordHistory('CommoditiesItemTypeListRequest', version || '(empty)');
      return deepFreeze({ ok: true, handled: true, type });
    }

    if (type === 'CommoditiesResourceTypeListRequest') {
      const version = sanitizeString(msg.version ?? '', limits.maxStringLength, { allowEmpty: true });
      if (version === null) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      commodityVersions = { ...commodityVersions, resourceTypes: version };
      messagesApplied += 1;
      recordHistory('CommoditiesResourceTypeListRequest', version || '(empty)');
      return deepFreeze({ ok: true, handled: true, type });
    }

    if (type === 'BuffBuilderStartMessage') {
      const bufferId = normalizeInt64String(msg.bufferId);
      const recipientId = normalizeInt64String(msg.recipientId);
      if (!bufferId || !recipientId) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      buffSession = {
        ...buffSession,
        active: true,
        bufferId,
        recipientId,
      };
      messagesApplied += 1;
      recordHistory('BuffBuilderStartMessage', bufferId);
      return deepFreeze({ ok: true, handled: true, type });
    }

    if (type === 'BuffBuilderChangeMessage') {
      const bufferId = normalizeInt64String(msg.bufferId);
      const recipientId = normalizeInt64String(msg.recipientId);
      if (!bufferId || !recipientId || typeof msg.accepted !== 'boolean') {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      const origin = (typeof msg.origin === 'number' && Number.isInteger(msg.origin) && msg.origin >= 0 && msg.origin <= 3)
        ? msg.origin
        : BUFF_BUILDER_ORIGIN.O_UNKNOWN;
      if (msg.bufferRequiredCredits !== undefined) {
        if (
          typeof msg.bufferRequiredCredits !== 'number'
          || !Number.isInteger(msg.bufferRequiredCredits)
          || msg.bufferRequiredCredits < 0
        ) {
          return deepFreeze({ ok: false, handled: false, code: 'invalid_credits' });
        }
      }
      const credits = msg.bufferRequiredCredits !== undefined ? msg.bufferRequiredCredits : 0;
      const componentCount = Array.isArray(msg.components) ? msg.components.length : 0;
      buffSession = {
        active: !msg.accepted,
        bufferId,
        recipientId,
        origin,
        credits,
        accepted: msg.accepted,
        componentCount,
      };
      messagesApplied += 1;
      recordHistory('BuffBuilderChangeMessage', `${msg.accepted ? 'accepted' : 'pending'}:${componentCount}`);
      return deepFreeze({ ok: true, handled: true, type });
    }

    if (type === 'attribute') {
      const res = applyAttributePatch(msg.key, msg.value, msg.weight);
      if (!res.ok) return deepFreeze({ ok: false, handled: false, code: res.code });
      messagesApplied += 1;
      recordHistory('attribute', String(msg.key));
      return deepFreeze({ ok: true, handled: true, type, attribute: msg.key });
    }

    if (type === 'resourceWeights') {
      const hasWeights = isPlainObject(msg.weights);
      const hasValues = isPlainObject(msg.values);
      if (!hasWeights && !hasValues) {
        return deepFreeze({ ok: false, handled: false, code: 'invalid_message' });
      }
      // Validate own keys (including non-enumerable) & values before mutating state
      if (hasWeights) {
        for (const k of Reflect.ownKeys(msg.weights)) {
          if (typeof k !== 'string' || isForbiddenKey(k) || !ATTR_SET.has(k)) {
            return deepFreeze({ ok: false, handled: false, code: 'invalid_attribute' });
          }
          const w = msg.weights[k];
          if (typeof w !== 'number' || !Number.isFinite(w)) {
            return deepFreeze({ ok: false, handled: false, code: 'non_finite_value' });
          }
        }
      }
      if (hasValues) {
        for (const k of Reflect.ownKeys(msg.values)) {
          if (typeof k !== 'string' || isForbiddenKey(k) || !ATTR_SET.has(k)) {
            return deepFreeze({ ok: false, handled: false, code: 'invalid_attribute' });
          }
          const v = msg.values[k];
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            return deepFreeze({ ok: false, handled: false, code: 'non_finite_value' });
          }
        }
      }
      if (hasWeights) {
        for (const k of Object.keys(msg.weights)) {
          attrWeights.set(k, clamp(msg.weights[k], 0, 1));
        }
      }
      if (hasValues) {
        for (const k of Object.keys(msg.values)) {
          attrValues.set(k, clamp(msg.values[k], 0, limits.maxAttrValue));
        }
      }
      messagesApplied += 1;
      recordHistory('resourceWeights', 'updated');
      return deepFreeze({ ok: true, handled: true, type });
    }

    return deepFreeze({ ok: false, handled: false, code: 'unsupported_message' });
  }

  function applyMessage(msg) {
    const res = handleMessageInternal(msg);
    if (res.ok) notify();
    return res;
  }

  function applyPacket(bytes) {
    if (!isValidByteView(bytes) || bytes.byteLength < 6) {
      malformedPackets += 1;
      return deepFreeze({ ok: false, handled: false, code: 'invalid_packet' });
    }

    try {
      const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const dv = new DataView(view.buffer, view.byteOffset, view.byteLength);
      const cmd = dv.getUint32(2, true);
      let decoded;

      if (cmd === OPCODE_OBJ_CONTROLLER) {
        const members = dv.getUint16(0, true);
        if (members !== 5 || view.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          malformedPackets += 1;
          return deepFreeze({ ok: false, handled: false, code: 'protocol_error' });
        }
        const controllerCode = dv.getUint32(10, true);
        if (WAVE4_CRAFTING_SET.has(controllerCode) || WAVE7_CRAFTING_SET.has(controllerCode)) {
          const payload = view.subarray(OBJ_CONTROLLER_HEADER_BYTES);
          decoded = decodeControllerCode(controllerCode, payload);
        } else if (BUFF_BUILDER_CODE_SET.has(controllerCode)) {
          decoded = parseCraftingBuffMessage(view);
        } else {
          unknownPackets += 1;
          return deepFreeze({
            ok: false,
            handled: false,
            code: 'unsupported_controller_code',
            controllerCode,
          });
        }
      } else {
        decoded = parseCommoditiesItemSafe(view)
          ?? parseCommoditiesResourceSafe(view)
          ?? parseCraftingBuffMessage(view)
          ?? parseParityMessage(view);
      }

      if (!decoded) {
        unknownPackets += 1;
        return deepFreeze({ ok: false, handled: false, code: 'unknown_packet' });
      }

      const res = handleMessageInternal(decoded);
      if (res.ok) {
        packetsApplied += 1;
        notify();
      }
      return res;
    } catch (err) {
      malformedPackets += 1;
      return deepFreeze({
        ok: false,
        handled: false,
        code: err instanceof LoginError ? 'protocol_error' : 'decode_error',
      });
    }
  }

  function parseCommoditiesItemSafe(view) {
    try {
      return parseCommoditiesItemTypeListRequest(view);
    } catch {
      return undefined;
    }
  }

  function parseCommoditiesResourceSafe(view) {
    try {
      return parseCommoditiesResourceTypeListRequest(view);
    } catch {
      return undefined;
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('Subscriber must be a function.');
    }
    if (subscribers.size >= limits.maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError(`Subscriber cap exceeded (${limits.maxSubscribers}).`);
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    mods.clear();
    crcToKey.clear();
    initAttributes();
    stage = initialStage;
    nextStageReady = false;
    activeRecipeId = null;
    recipes = [];
    complexity = initialComplexity;
    lastStageResult = null;
    lastExperimentResult = null;
    lastCancelledModCrc = null;
    lastRequestId = null;
    lastSequenceId = null;
    commodityVersions = { itemTypes: '', resourceTypes: '' };
    buffSession = createInitialBuffSession();
    cmCounts = createEmptyCmCounts();
    packetsApplied = 0;
    messagesApplied = 0;
    unknownPackets = 0;
    malformedPackets = 0;
    experimentCount = 0;
    successCount = 0;
    failureCount = 0;
    history = [];
    eventSeq = 0;
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectStage,
    applyMod,
    setComplexity,
    computeSuccessChance,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

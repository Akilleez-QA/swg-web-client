// Live Harvester, Factory Schematic & Survey Heatmap parity runtime.
// Reuses existing SWG parity codecs and pure UI mediator models:
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage, parseParityControllerPayload)
//   - lib/parity/economy-messages.js (BazaarSurveyModel, SURVEY_THRESHOLD_MIN, SURVEY_MAP_BUFFER)
//   - lib/parity/ui-mediators-wave2.js (SurveyToolModel, SWG_SURVEY_LIMITS)
//   - lib/parity/ui-mediators-tier6.js (VendorHarvesterModel, SWG_HARVESTER_LIMITS)
//   - lib/parity/object-baselines-ship.js (SHIP_OBJECT_TAGS)
//   - lib/parity/controller-messages.js (CM_FLAGS)
//
// Pure, zero-host-path, browser/Node-safe ESM (zero node:* imports, zero Buffer).

import { opcode, Reader } from '../login.js';
import {
  parseParityMessage,
  parseParityObjectMessage,
  parseParityControllerPayload,
} from './index.js';
import {
  BazaarSurveyModel,
  SURVEY_THRESHOLD_MIN,
  SURVEY_MAP_BUFFER,
} from './economy-messages.js';
import {
  SurveyToolModel,
  SWG_SURVEY_LIMITS,
} from './ui-mediators-wave2.js';
import {
  VendorHarvesterModel,
  SWG_HARVESTER_LIMITS,
} from './ui-mediators-tier6.js';
import { SHIP_OBJECT_TAGS } from './object-baselines-ship.js';
import { CM_FLAGS } from './controller-messages.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const CM_HARVESTER_ACTIVATE = 229;
const CM_HARVESTER_DEACTIVATE = 230;
const CM_HARVESTER_RESOURCE_DATA = 234;
const CM_HARVESTER_RESOURCE_SELECT = 235;
const CM_HARVESTER_EMPTY_HOPPER_RESPONSE = 238;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const NUMERIC_ID_RE = /^-?\d{1,20}$/;

const OUTBOUND_CM_FLAGS =
  CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER | CM_FLAGS.SOURCE_REMOTE_CLIENT;

export const HARVESTER_FACTORY_LIMITS = Object.freeze({
  defaultMaxSurveyPoints: 256,
  maxSurveyPointsCap: 4096,
  defaultMaxSurveyResources: 128,
  maxSurveyResourcesCap: 2048,
  defaultMaxHarvesters: 64,
  maxHarvestersCap: 512,
  defaultMaxFactories: 64,
  maxFactoriesCap: 512,
  defaultMaxSchematicsPerFactory: 32,
  maxSchematicsPerFactoryCap: 128,
  defaultMaxIngredientsPerSchematic: 32,
  maxIngredientsPerSchematicCap: 128,
  defaultMaxHopperItems: 64,
  maxHopperItemsCap: 256,
  defaultMaxRunQueue: 1_000_000,
  maxPacketBytes: 1_048_576,
});

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function toFiniteNumber(value, fallback = 0) {
  if (typeof value === 'bigint') {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

function toNonNegNumber(value, fallback = 0) {
  const n = toFiniteNumber(value, NaN);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function toNonNegInt(value, fallback = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = toFiniteNumber(value, NaN);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, Math.trunc(n));
}

function safeRatio(current, maximum) {
  const cur = toNonNegNumber(current, 0);
  const max = toNonNegNumber(maximum, 0);
  if (max <= 0) return 0;
  return clamp(cur / max, 0, 1);
}

function sanitizeText(input, maxLength = 96) {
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

function normalizeId(value) {
  if (typeof value === 'bigint') {
    const s = value.toString();
    return s.length <= 64 ? s : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  if (isForbiddenKey(value)) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return null;
  if (isForbiddenKey(trimmed)) return null;
  if (CONTROL_AND_BIDI_RE.test(trimmed)) return null;
  return trimmed;
}

function toSafeModelKey(id, fallback = 'item_0') {
  const norm = normalizeId(id);
  if (!norm) return fallback;
  if (SAFE_KEY_RE.test(norm) && !isForbiddenKey(norm)) return norm;
  const cleaned = norm.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
  if (cleaned && SAFE_KEY_RE.test(cleaned) && !isForbiddenKey(cleaned)) return cleaned;
  return fallback;
}

function setBoundedMap(map, key, value, maxSize) {
  if (!map.has(key) && map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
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

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function parseBigIntId(id) {
  if (typeof id === 'string' && NUMERIC_ID_RE.test(id)) {
    try {
      return BigInt(id);
    } catch {
      return 0n;
    }
  }
  return 0n;
}

function encodeHarvesterTogglePacket(harvesterId, active) {
  const code = active ? CM_HARVESTER_ACTIVATE : CM_HARVESTER_DEACTIVATE;
  const target = parseBigIntId(harvesterId);
  const bytes = new Uint8Array(OBJ_CONTROLLER_HEADER_BYTES + 8);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  dv.setUint16(0, 5, true);
  dv.setUint32(2, opcode('ObjControllerMessage'), true);
  dv.setUint32(6, OUTBOUND_CM_FLAGS >>> 0, true);
  dv.setInt32(10, code, true);
  dv.setBigInt64(14, target, true);
  dv.setFloat32(22, 0, true);
  dv.setBigInt64(26, target, true);
  return bytes;
}

function toBytes(input, maxBytes) {
  if (!(input instanceof Uint8Array)) return null;
  const backing = input.buffer;
  if (!backing || backing.detached) return null;
  if (input.byteLength < 6 || input.byteLength > maxBytes) return null;
  return new Uint8Array(backing, input.byteOffset, input.byteLength);
}

function decodeObjControllerEnvelope(bytes) {
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const memberCount = dv.getUint16(0, true);
  if (memberCount !== 5) return null;
  const r = new Reader(bytes);
  r.u16(); // memberCount
  r.u32(); // opcode
  const flags = r.u32();
  const code = r.int();
  const target = r.id();
  const value = r.float();
  const payload = parseParityControllerPayload(code, r);
  return {
    type: 'ObjControllerMessage',
    flags,
    code,
    target,
    value,
    decoded: payload !== undefined && payload !== null,
    payload: payload ?? null,
  };
}

function makeEmptySurveyStats() {
  return {
    pointCount: 0,
    visibleCount: 0,
    minEfficiency: null,
    maxEfficiency: null,
    avgEfficiency: null,
    baseRange: 0,
    displayRange: 0,
    thresholdMin: SURVEY_THRESHOLD_MIN,
    mapBuffer: SURVEY_MAP_BUFFER,
    center: null,
    peak: null,
  };
}

function makeHarvesterRecord(id) {
  return {
    id,
    name: `Harvester ${id}`,
    active: false,
    resourceId: null,
    resourceName: '',
    power: 0,
    powerMax: 100,
    maintenance: 0,
    maintenanceMax: 100,
    hopperCurrent: 0,
    hopperMax: 1000,
    extractionRate: 0,
    condition: 100,
    maxCondition: 100,
    gaugesKnown: false,
    resources: [],
    toggleCount: 0,
    lastHopperResponse: null,
  };
}

function makeFactoryRecord(id) {
  return {
    id,
    name: `Factory ${id}`,
    active: false,
    power: 0,
    maintenance: 0,
    condition: 100,
    maxCondition: 100,
    complexity: 0,
    visible: true,
    activeSchematicId: null,
    schematics: new Map(),
    inputHopper: new Map(),
    outputCrateCount: 0,
    maxOutputCrates: 100,
    runQueue: 0,
  };
}

function computeFactoryReadiness(factory) {
  const schematic = factory.activeSchematicId
    ? factory.schematics.get(factory.activeSchematicId) ?? null
    : null;
  if (!schematic || schematic.ingredients.length === 0) {
    return {
      maxRunsFromHopper: schematic ? Infinity : 0,
      ingredientsReady: Boolean(schematic),
      ingredientStatus: [],
    };
  }
  let maxRuns = Infinity;
  const ingredientStatus = [];
  for (let i = 0; i < schematic.ingredients.length; i += 1) {
    const ing = schematic.ingredients[i];
    const slot = factory.inputHopper.get(ing.resourceId);
    const available = slot ? slot.current : 0;
    const required = ing.quantity;
    const possible = required > 0 ? Math.floor(available / required) : 0;
    if (possible < maxRuns) maxRuns = possible;
    ingredientStatus.push({
      resourceId: ing.resourceId,
      name: ing.name,
      required,
      available,
      max: slot ? slot.max : 0,
      fillRatio: safeRatio(available, Math.max(required, slot ? slot.max : 0)),
      sufficient: available >= required,
    });
  }
  if (!Number.isFinite(maxRuns)) maxRuns = 0;
  return {
    maxRunsFromHopper: Math.max(0, maxRuns),
    ingredientsReady: maxRuns >= 1,
    ingredientStatus,
  };
}

function computeNormalizedSurveyPoint(raw, center, range) {
  const x = raw.location ? raw.location.x : raw.x;
  const y = raw.location ? raw.location.y : (raw.y ?? 0);
  const z = raw.location ? raw.location.z : raw.z;
  const effRaw = raw.efficiency;
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(effRaw)) return null;
  const safeY = Number.isFinite(y) ? y : 0;
  const efficiency = clamp(effRaw, 0, 1);
  const dx = x - center.x;
  const dz = z - center.z;
  const distance = Math.hypot(dx, dz);
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || !Number.isFinite(distance)) return null;
  const effectiveRange = range > 0 ? range : SWG_SURVEY_LIMITS.defaultRange;
  const nx = clamp(dx / effectiveRange, -1, 1);
  const ny = clamp(-dz / effectiveRange, -1, 1);
  return {
    x,
    y: safeY,
    z,
    nx: nx === 0 ? 0 : nx,
    ny: ny === 0 ? 0 : ny,
    distance,
    efficiency,
    percent: Math.round(efficiency * 1000) / 10,
    aboveThreshold: efficiency > SURVEY_THRESHOLD_MIN,
  };
}

export function createHarvesterFactoryRuntime(opts = {}) {
  const cfg = opts && typeof opts === 'object' ? opts : {};
  const maxSurveyPoints = clampInt(
    cfg.maxSurveyPoints,
    HARVESTER_FACTORY_LIMITS.defaultMaxSurveyPoints,
    1,
    HARVESTER_FACTORY_LIMITS.maxSurveyPointsCap,
  );
  const maxSurveyResources = clampInt(
    cfg.maxSurveyResources,
    HARVESTER_FACTORY_LIMITS.defaultMaxSurveyResources,
    1,
    HARVESTER_FACTORY_LIMITS.maxSurveyResourcesCap,
  );
  const maxHarvesters = clampInt(
    cfg.maxHarvesters,
    HARVESTER_FACTORY_LIMITS.defaultMaxHarvesters,
    1,
    HARVESTER_FACTORY_LIMITS.maxHarvestersCap,
  );
  const maxFactories = clampInt(
    cfg.maxFactories,
    HARVESTER_FACTORY_LIMITS.defaultMaxFactories,
    1,
    HARVESTER_FACTORY_LIMITS.maxFactoriesCap,
  );
  const maxSchematicsPerFactory = clampInt(
    cfg.maxSchematicsPerFactory,
    HARVESTER_FACTORY_LIMITS.defaultMaxSchematicsPerFactory,
    1,
    HARVESTER_FACTORY_LIMITS.maxSchematicsPerFactoryCap,
  );
  const maxIngredientsPerSchematic = clampInt(
    cfg.maxIngredientsPerSchematic,
    HARVESTER_FACTORY_LIMITS.defaultMaxIngredientsPerSchematic,
    1,
    HARVESTER_FACTORY_LIMITS.maxIngredientsPerSchematicCap,
  );
  const maxHopperItems = clampInt(
    cfg.maxHopperItems,
    HARVESTER_FACTORY_LIMITS.defaultMaxHopperItems,
    1,
    HARVESTER_FACTORY_LIMITS.maxHopperItemsCap,
  );
  const maxRunQueue = clampInt(
    cfg.maxRunQueue,
    HARVESTER_FACTORY_LIMITS.defaultMaxRunQueue,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const surveyRange = clamp(
    toFiniteNumber(cfg.surveyRange, SWG_SURVEY_LIMITS.defaultRange),
    SWG_SURVEY_LIMITS.minRange,
    SWG_SURVEY_LIMITS.maxRange,
  );
  const surveyResolution = clampInt(
    cfg.surveyResolution,
    SWG_SURVEY_LIMITS.defaultResolution,
    SWG_SURVEY_LIMITS.minResolution,
    SWG_SURVEY_LIMITS.maxResolution,
  );
  const maxSurveyHistory = clampInt(
    cfg.maxSurveyHistory,
    SWG_SURVEY_LIMITS.defaultMaxHistory,
    1,
    128,
  );
  const maxPacketBytes = clampInt(
    cfg.maxPacketBytes,
    HARVESTER_FACTORY_LIMITS.maxPacketBytes,
    64,
    HARVESTER_FACTORY_LIMITS.maxPacketBytes,
  );
  const clock = typeof cfg.clock === 'function' ? cfg.clock : undefined;

  let bazaar = new BazaarSurveyModel();
  let surveyTool = new SurveyToolModel({
    range: surveyRange,
    resolution: surveyResolution,
    maxHistory: maxSurveyHistory,
    clock,
  });
  let vendorHarvester = new VendorHarvesterModel();

  let surveyResources = new Map();
  let surveyPoints = [];
  let surveyStats = makeEmptySurveyStats();
  let surveyHasData = false;
  let surveyType = '';
  let surveyToolId = '0';
  let selectedResourceId = null;

  let harvesters = new Map();
  let selectedHarvesterId = null;

  let factories = new Map();
  let selectedFactoryId = null;

  let resourceContainers = new Map();

  let lastControlPacket = null;
  let stats = {
    packetsApplied: 0,
    packetsInvalid: 0,
    unknownPackets: 0,
    messagesApplied: 0,
    messagesInvalid: 0,
  };

  const subscribers = new Set();

  function syncVendorHarvesterModel(h) {
    if (!h) {
      vendorHarvester = new VendorHarvesterModel();
      return;
    }
    vendorHarvester.updateHarvester({
      active: h.active,
      power: h.power,
      maintenance: h.maintenance,
      hopperCurrent: h.hopperCurrent,
      hopperMax: h.hopperMax,
      extractionRate: h.extractionRate,
      condition: h.condition,
      maxCondition: h.maxCondition,
      resourceKey: h.resourceId ? toSafeModelKey(h.resourceId, 'res_0') : null,
    });
  }

  function ensureHarvester(rawId) {
    const id = normalizeId(rawId);
    if (!id) return null;
    let rec = harvesters.get(id);
    if (!rec) {
      rec = makeHarvesterRecord(id);
      setBoundedMap(harvesters, id, rec, maxHarvesters);
    }
    if (!selectedHarvesterId || !harvesters.has(selectedHarvesterId)) {
      selectedHarvesterId = id;
    }
    return rec;
  }

  function ensureFactory(rawId) {
    const id = normalizeId(rawId);
    if (!id) return null;
    let rec = factories.get(id);
    if (!rec) {
      rec = makeFactoryRecord(id);
      setBoundedMap(factories, id, rec, maxFactories);
    }
    if (!selectedFactoryId || !factories.has(selectedFactoryId)) {
      selectedFactoryId = id;
    }
    return rec;
  }

  function buildHarvesterView(h) {
    const powerRatio = safeRatio(h.power, h.powerMax);
    const maintenanceRatio = safeRatio(h.maintenance, h.maintenanceMax);
    const hopperRatio = safeRatio(h.hopperCurrent, h.hopperMax);
    const conditionRatio = safeRatio(h.condition, h.maxCondition);
    let canActivate = true;
    let activationBlocker = null;
    if (h.gaugesKnown) {
      const checkModel = new VendorHarvesterModel();
      checkModel.updateHarvester({
        active: h.active,
        power: h.power,
        maintenance: h.maintenance,
        hopperCurrent: h.hopperCurrent,
        hopperMax: h.hopperMax,
        extractionRate: h.extractionRate,
        condition: h.condition,
        maxCondition: h.maxCondition,
        resourceKey: h.resourceId ? toSafeModelKey(h.resourceId, 'res_0') : null,
      });
      const res = checkModel.canActivateHarvester({ distance: 0 });
      canActivate = res.ok;
      activationBlocker = res.ok ? null : res.code;
    }
    return {
      id: h.id,
      name: h.name,
      active: h.active,
      resourceId: h.resourceId,
      resourceName: h.resourceName,
      power: h.power,
      powerMax: h.powerMax,
      powerRatio,
      maintenance: h.maintenance,
      maintenanceMax: h.maintenanceMax,
      maintenanceRatio,
      hopperCurrent: h.hopperCurrent,
      hopperMax: h.hopperMax,
      hopperRatio,
      hopperFull: h.hopperMax > 0 && h.hopperCurrent >= h.hopperMax,
      extractionRate: h.extractionRate,
      condition: h.condition,
      maxCondition: h.maxCondition,
      conditionRatio,
      gaugesKnown: h.gaugesKnown,
      canActivate,
      activationBlocker,
      resources: h.resources.map((r) => ({ ...r })),
      toggleCount: h.toggleCount,
      lastHopperResponse: h.lastHopperResponse ? { ...h.lastHopperResponse } : null,
    };
  }

  function buildSchematicView(s) {
    return {
      schematicId: s.schematicId,
      name: s.name,
      outputName: s.outputName,
      outputPerRun: s.outputPerRun,
      runTimeSeconds: s.runTimeSeconds,
      ingredients: s.ingredients.map((ing) => ({ ...ing })),
    };
  }

  function buildFactoryView(f) {
    const schematics = [...f.schematics.values()].map(buildSchematicView);
    const activeSchematicRaw = f.activeSchematicId ? f.schematics.get(f.activeSchematicId) ?? null : null;
    const activeSchematic = activeSchematicRaw ? buildSchematicView(activeSchematicRaw) : null;
    const inputHopper = [...f.inputHopper.values()].map((item) => ({
      ...item,
      fillRatio: safeRatio(item.current, item.max),
    }));
    const readiness = computeFactoryReadiness(f);
    return {
      id: f.id,
      name: f.name,
      active: f.active,
      power: f.power,
      maintenance: f.maintenance,
      condition: f.condition,
      maxCondition: f.maxCondition,
      conditionRatio: safeRatio(f.condition, f.maxCondition),
      complexity: f.complexity,
      visible: f.visible,
      activeSchematicId: f.activeSchematicId,
      activeSchematic,
      schematics,
      inputHopper,
      ingredientStatus: readiness.ingredientStatus,
      outputCrateCount: f.outputCrateCount,
      maxOutputCrates: f.maxOutputCrates,
      outputCrateRatio: safeRatio(f.outputCrateCount, f.maxOutputCrates),
      runQueue: f.runQueue,
      maxRunsFromHopper: readiness.maxRunsFromHopper === Infinity ? null : readiness.maxRunsFromHopper,
      ingredientsReady: readiness.ingredientsReady,
    };
  }

  function getSnapshot() {
    const visiblePoints = surveyPoints.filter((p) => p.aboveThreshold);
    const harvesterPage = bazaar.getHarvesterPage();
    const harvesterList = [...harvesters.values()].map(buildHarvesterView);
    const selectedHarvester = selectedHarvesterId && harvesters.has(selectedHarvesterId)
      ? buildHarvesterView(harvesters.get(selectedHarvesterId))
      : null;
    const factoryList = [...factories.values()].map(buildFactoryView);
    const selectedFactory = selectedFactoryId && factories.has(selectedFactoryId)
      ? buildFactoryView(factories.get(selectedFactoryId))
      : null;

    return deepFreeze({
      survey: {
        hasSurvey: surveyHasData,
        surveyType,
        surveyToolId,
        selectedResourceId,
        resources: [...surveyResources.values()].map((r) => ({ ...r })),
        points: surveyPoints.map((p) => ({ ...p })),
        visiblePoints: visiblePoints.map((p) => ({ ...p })),
        stats: {
          ...surveyStats,
          center: surveyStats.center ? { ...surveyStats.center } : null,
          peak: surveyStats.peak ? { ...surveyStats.peak } : null,
        },
        historyCount: surveyTool.getHistory().length,
      },
      harvesters: {
        selectedId: selectedHarvester ? selectedHarvester.id : null,
        pageActive: Boolean(harvesterPage.active),
        pageHarvesterId: harvesterPage.harvesterId,
        pageActivatedCount: harvesterPage.activatedCount,
        maxRange: SWG_HARVESTER_LIMITS.maxRange,
        list: harvesterList,
        selected: selectedHarvester,
      },
      factories: {
        selectedId: selectedFactory ? selectedFactory.id : null,
        list: factoryList,
        selected: selectedFactory,
      },
      stats: { ...stats },
      lastControlPacket: lastControlPacket ? { ...lastControlPacket } : null,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function applySurveyPoints(rawData, meta = {}) {
    if (!Array.isArray(rawData)) return false;
    const sanitizedRaw = [];
    const limit = Math.min(rawData.length, maxSurveyPoints);
    for (let i = 0; i < limit; i += 1) {
      if (!Object.hasOwn(rawData, i)) continue;
      const item = rawData[i];
      if (!item || typeof item !== 'object') continue;
      const loc = item.location && typeof item.location === 'object' ? item.location : item;
      const x = toFiniteNumber(loc.x, NaN);
      const y = toFiniteNumber(loc.y, 0);
      const z = toFiniteNumber(loc.z, NaN);
      const efficiency = toFiniteNumber(item.efficiency, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(efficiency)) continue;
      sanitizedRaw.push({
        location: { x, y, z },
        efficiency: clamp(efficiency, 0, 1),
      });
    }

    // Reuse BazaarSurveyModel for canonical C++ range/buffer/center calculation.
    bazaar.apply({ type: 'SurveyMessage', data: sanitizedRaw });
    const summary = bazaar.getSurvey();
    const center = summary.center ?? { x: 0, y: 0, z: 0 };
    const neededRes = sanitizedRaw.length > 0
      ? clampInt(Math.ceil(Math.sqrt(sanitizedRaw.length)), surveyResolution, SWG_SURVEY_LIMITS.minResolution, SWG_SURVEY_LIMITS.maxResolution)
      : surveyTool.getResolution();
    surveyTool.setResolution(neededRes);
    const derivedRange = summary.displayRange > 0
      ? clamp(Math.ceil(summary.displayRange / 2), SWG_SURVEY_LIMITS.minRange, SWG_SURVEY_LIMITS.maxRange)
      : surveyRange;
    surveyTool.setRange(derivedRange);

    const normalized = [];
    let minEff = null;
    let maxEff = null;
    let sumEff = 0;
    let peak = null;
    let visibleCount = 0;

    for (let i = 0; i < sanitizedRaw.length; i += 1) {
      const pt = computeNormalizedSurveyPoint(sanitizedRaw[i], center, derivedRange);
      if (!pt) continue;
      normalized.push(pt);
      sumEff += pt.efficiency;
      if (minEff === null || pt.efficiency < minEff) minEff = pt.efficiency;
      if (maxEff === null || pt.efficiency > maxEff) maxEff = pt.efficiency;
      if (!peak || pt.efficiency > peak.efficiency) peak = pt;
      if (pt.aboveThreshold) visibleCount += 1;
    }

    surveyPoints = normalized;
    surveyHasData = true;
    surveyStats = {
      pointCount: normalized.length,
      visibleCount,
      minEfficiency: minEff,
      maxEfficiency: maxEff,
      avgEfficiency: normalized.length > 0 ? sumEff / normalized.length : null,
      baseRange: summary.baseRange,
      displayRange: summary.displayRange,
      thresholdMin: SURVEY_THRESHOLD_MIN,
      mapBuffer: SURVEY_MAP_BUFFER,
      center: normalized.length > 0 ? { x: center.x, y: center.y, z: center.z } : null,
      peak,
    };

    const metaResId = meta.resourceId !== undefined ? normalizeId(meta.resourceId) : null;
    if (metaResId && surveyResources.has(metaResId)) {
      selectedResourceId = metaResId;
    }
    const resKey = toSafeModelKey(metaResId ?? selectedResourceId ?? 'survey_resource', 'survey_resource');
    const selectedRes = selectedResourceId ? surveyResources.get(selectedResourceId) : null;
    const resName = sanitizeText(meta.resourceName ?? selectedRes?.resourceName ?? surveyType ?? 'Resource', 64) || 'Resource';

    surveyTool.recordSurvey({
      resourceKey: resKey,
      resourceName: resName,
      center: { x: center.x, z: center.z },
      points: normalized.map((p) => ({ x: p.x, z: p.z, efficiency: p.efficiency })),
    });
    return true;
  }

  function applyResourceList(msg) {
    if (!Array.isArray(msg.data)) return false;
    const cleanItems = [];
    const nextMap = new Map();
    const limit = Math.min(msg.data.length, maxSurveyResources);
    for (let i = 0; i < limit; i += 1) {
      if (!Object.hasOwn(msg.data, i)) continue;
      const item = msg.data[i];
      if (!item || typeof item !== 'object') continue;
      const resourceId = normalizeId(item.resourceId);
      if (!resourceId) continue;
      const resourceName = sanitizeText(item.resourceName ?? resourceId, 64) || resourceId;
      const parentClassName = sanitizeText(item.parentClassName ?? '', 64);
      const entry = { resourceId, resourceName, parentClassName };
      setBoundedMap(nextMap, resourceId, entry, maxSurveyResources);
      cleanItems.push(entry);
    }

    const safeType = sanitizeText(msg.surveyType ?? '', 48);
    const safeToolId = normalizeId(msg.surveyToolId) ?? '0';
    bazaar.apply({
      type: 'ResourceListForSurveyMessage',
      data: cleanItems,
      surveyType: safeType,
      surveyToolId: safeToolId,
    });

    surveyResources = nextMap;
    surveyType = safeType;
    surveyToolId = safeToolId;
    if (!selectedResourceId || !surveyResources.has(selectedResourceId)) {
      selectedResourceId = nextMap.size > 0 ? nextMap.keys().next().value : null;
    }
    return true;
  }

  function applyHarvesterStatus(msg) {
    const rec = ensureHarvester(msg.id ?? msg.harvesterId);
    if (!rec) return false;
    if (msg.name !== undefined) {
      const cleanName = sanitizeText(msg.name, 64);
      if (cleanName) rec.name = cleanName;
    }
    if (msg.active !== undefined) rec.active = Boolean(msg.active);
    let sawGauge = false;
    if (msg.power !== undefined) {
      const v = toNonNegNumber(msg.power, NaN);
      if (Number.isFinite(v)) {
        rec.power = v;
        sawGauge = true;
      }
    }
    if (msg.powerMax !== undefined) {
      const v = toNonNegNumber(msg.powerMax, NaN);
      if (Number.isFinite(v) && v > 0) rec.powerMax = v;
    }
    if (msg.maintenance !== undefined) {
      const v = toNonNegNumber(msg.maintenance, NaN);
      if (Number.isFinite(v)) {
        rec.maintenance = v;
        sawGauge = true;
      }
    }
    if (msg.maintenanceMax !== undefined) {
      const v = toNonNegNumber(msg.maintenanceMax, NaN);
      if (Number.isFinite(v) && v > 0) rec.maintenanceMax = v;
    }
    if (msg.hopperCurrent !== undefined) {
      const v = toNonNegNumber(msg.hopperCurrent, NaN);
      if (Number.isFinite(v)) rec.hopperCurrent = v;
    }
    if (msg.hopperMax !== undefined) {
      const v = toNonNegNumber(msg.hopperMax, NaN);
      if (Number.isFinite(v) && v > 0) rec.hopperMax = v;
    }
    if (msg.extractionRate !== undefined) {
      const v = toNonNegNumber(msg.extractionRate, NaN);
      if (Number.isFinite(v)) rec.extractionRate = v;
    }
    if (msg.condition !== undefined) {
      const v = toNonNegNumber(msg.condition, NaN);
      if (Number.isFinite(v)) rec.condition = v;
    }
    if (msg.maxCondition !== undefined) {
      const v = toNonNegNumber(msg.maxCondition, NaN);
      if (Number.isFinite(v) && v > 0) rec.maxCondition = v;
    }
    if (sawGauge) rec.gaugesKnown = true;
    if (msg.resourceId !== undefined) {
      if (msg.resourceId === null) {
        rec.resourceId = null;
        rec.resourceName = '';
      } else {
        const resId = normalizeId(msg.resourceId);
        if (resId) {
          rec.resourceId = resId;
          const match = rec.resources.find((r) => r.id === resId) ?? surveyResources.get(resId);
          rec.resourceName = sanitizeText(
            msg.resourceName ?? match?.name ?? match?.resourceName ?? resId,
            64,
          );
        }
      }
    } else if (msg.resourceName !== undefined) {
      rec.resourceName = sanitizeText(msg.resourceName, 64);
    }
    if (Array.isArray(msg.resources)) {
      const list = [];
      const limit = Math.min(msg.resources.length, maxSurveyResources);
      for (let i = 0; i < limit; i += 1) {
        if (!Object.hasOwn(msg.resources, i)) continue;
        const r = msg.resources[i];
        if (!r || typeof r !== 'object') continue;
        const rid = normalizeId(r.id ?? r.resourceId);
        if (!rid) continue;
        const effRaw = toFiniteNumber(r.efficiency, 0);
        const effPct = clamp(effRaw, 0, 100);
        list.push({
          id: rid,
          name: sanitizeText(r.name ?? r.resourceName ?? rid, 64) || rid,
          parentName: sanitizeText(r.parentName ?? r.parentClassName ?? '', 64),
          efficiency: effPct,
        });
      }
      rec.resources = list;
    }
    if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
    return true;
  }

  function applySchematicToFactory(factory, raw) {
    if (!raw || typeof raw !== 'object') return null;
    const schematicId = normalizeId(raw.schematicId ?? raw.id);
    if (!schematicId) return null;
    const ingredients = [];
    if (Array.isArray(raw.ingredients)) {
      const limit = Math.min(raw.ingredients.length, maxIngredientsPerSchematic);
      for (let i = 0; i < limit; i += 1) {
        if (!Object.hasOwn(raw.ingredients, i)) continue;
        const ing = raw.ingredients[i];
        if (!ing || typeof ing !== 'object') continue;
        const resourceId = normalizeId(ing.resourceId ?? ing.id ?? ing.name);
        if (!resourceId) continue;
        const quantity = Math.max(1, toNonNegInt(ing.quantity ?? ing.required ?? 1, 1));
        ingredients.push({
          resourceId,
          name: sanitizeText(ing.name ?? resourceId, 64) || resourceId,
          quantity,
        });
      }
    }
    const entry = {
      schematicId,
      name: sanitizeText(raw.name ?? schematicId, 64) || schematicId,
      outputName: sanitizeText(raw.outputName ?? raw.name ?? schematicId, 64) || schematicId,
      outputPerRun: Math.max(1, toNonNegInt(raw.outputPerRun ?? 1, 1)),
      runTimeSeconds: toNonNegNumber(raw.runTimeSeconds ?? 0, 0),
      ingredients,
    };
    setBoundedMap(factory.schematics, schematicId, entry, maxSchematicsPerFactory);
    return entry;
  }

  function applyHopperItemsToFactory(factory, rawItems) {
    if (!Array.isArray(rawItems)) return;
    const limit = Math.min(rawItems.length, maxHopperItems);
    for (let i = 0; i < limit; i += 1) {
      if (!Object.hasOwn(rawItems, i)) continue;
      const item = rawItems[i];
      if (!item || typeof item !== 'object') continue;
      const resourceId = normalizeId(item.resourceId ?? item.id ?? item.name);
      if (!resourceId) continue;
      const existing = factory.inputHopper.get(resourceId);
      const current = item.current !== undefined
        ? toNonNegNumber(item.current, existing ? existing.current : 0)
        : (existing ? existing.current : 0);
      const max = item.max !== undefined
        ? Math.max(1, toNonNegNumber(item.max, existing ? existing.max : 1000))
        : (existing ? existing.max : Math.max(1000, current));
      const entry = {
        resourceId,
        name: sanitizeText(item.name ?? existing?.name ?? resourceId, 64) || resourceId,
        current,
        max,
      };
      setBoundedMap(factory.inputHopper, resourceId, entry, maxHopperItems);
    }
  }

  function applyFactoryStatus(msg) {
    const f = ensureFactory(msg.id ?? msg.factoryId ?? msg.target);
    if (!f) return false;
    if (msg.name !== undefined) {
      const cleanName = sanitizeText(msg.name, 64);
      if (cleanName) f.name = cleanName;
    }
    if (msg.active !== undefined) f.active = Boolean(msg.active);
    if (msg.power !== undefined) f.power = toNonNegNumber(msg.power, f.power);
    if (msg.maintenance !== undefined) f.maintenance = toNonNegNumber(msg.maintenance, f.maintenance);
    if (msg.condition !== undefined) f.condition = toNonNegNumber(msg.condition, f.condition);
    if (msg.maxCondition !== undefined) {
      const v = toNonNegNumber(msg.maxCondition, NaN);
      if (Number.isFinite(v) && v > 0) f.maxCondition = v;
    }
    if (msg.outputCrateCount !== undefined || msg.outputCrates !== undefined) {
      f.outputCrateCount = toNonNegInt(msg.outputCrateCount ?? msg.outputCrates, f.outputCrateCount);
    }
    if (msg.maxOutputCrates !== undefined) {
      const v = toNonNegInt(msg.maxOutputCrates, NaN);
      if (Number.isFinite(v) && v > 0) f.maxOutputCrates = v;
    }
    if (msg.runQueue !== undefined) {
      f.runQueue = clampInt(msg.runQueue, f.runQueue, 0, maxRunQueue);
    }
    if (Array.isArray(msg.schematics)) {
      for (let i = 0; i < msg.schematics.length; i += 1) {
        if (!Object.hasOwn(msg.schematics, i)) continue;
        applySchematicToFactory(f, msg.schematics[i]);
      }
    }
    if (msg.activeSchematicId !== undefined) {
      if (msg.activeSchematicId === null) {
        f.activeSchematicId = null;
      } else {
        const sid = normalizeId(msg.activeSchematicId);
        if (sid && f.schematics.has(sid)) f.activeSchematicId = sid;
      }
    } else if (!f.activeSchematicId && f.schematics.size > 0) {
      f.activeSchematicId = f.schematics.keys().next().value;
    }
    if (Array.isArray(msg.inputHopper)) {
      applyHopperItemsToFactory(f, msg.inputHopper);
    }
    return true;
  }

  function applyFactoryObjectBaselineOrDelta(msg) {
    const isFcyt = msg.objectType === 'FCYT' || msg.wireTag === SHIP_OBJECT_TAGS.FCYT;
    const isRcno = msg.objectType === 'RCNO' || msg.wireTag === SHIP_OBJECT_TAGS.RCNO;
    if (!isFcyt && !isRcno) return false;

    const id = normalizeId(msg.target);
    if (!id) return false;

    if (isRcno) {
      const existing = resourceContainers.get(id) ?? {
        id,
        quantity: 0,
        maxQuantity: 0,
        resourceName: '',
        parentName: '',
        resourceType: null,
      };
      const applyField = (name, val) => {
        if (name === 'quantity') existing.quantity = toNonNegInt(val, existing.quantity);
        else if (name === 'maxQuantity') existing.maxQuantity = toNonNegInt(val, existing.maxQuantity);
        else if (name === 'resourceName') existing.resourceName = sanitizeText(val, 64);
        else if (name === 'parentName') existing.parentName = sanitizeText(val, 64);
        else if (name === 'resourceType') existing.resourceType = normalizeId(val);
      };
      if (msg.type === 'BaselinesMessage' && msg.fields && typeof msg.fields === 'object') {
        for (const key of Object.keys(msg.fields)) applyField(key, msg.fields[key]);
      } else if (msg.type === 'DeltasMessage' && Array.isArray(msg.updates)) {
        for (let i = 0; i < msg.updates.length; i += 1) {
          const u = msg.updates[i];
          if (u && typeof u.name === 'string') applyField(u.name, u.value);
        }
      }
      setBoundedMap(resourceContainers, id, existing, maxSurveyResources);
      return true;
    }

    // FCYT (FactoryObject, inherits TangibleObject)
    const f = ensureFactory(id);
    if (!f) return false;
    const applyFactoryField = (name, val) => {
      if (name === 'objectName') {
        const clean = sanitizeText(val, 64);
        if (clean) f.name = clean;
      } else if (name === 'nameStringId' && val && typeof val === 'object') {
        const clean = sanitizeText(val.text ?? '', 64);
        if (clean && f.name === `Factory ${f.id}`) f.name = clean;
      } else if (name === 'complexity') {
        f.complexity = toNonNegNumber(val, f.complexity);
      } else if (name === 'condition') {
        f.condition = toNonNegInt(val, f.condition);
      } else if (name === 'maxHitPoints') {
        const hp = toNonNegInt(val, NaN);
        if (Number.isFinite(hp) && hp > 0) f.maxCondition = hp;
      } else if (name === 'damageTaken') {
        const dmg = toNonNegInt(val, 0);
        if (f.maxCondition > 0) {
          f.condition = Math.max(0, f.maxCondition - dmg);
        }
      } else if (name === 'count') {
        f.outputCrateCount = toNonNegInt(val, f.outputCrateCount);
      } else if (name === 'visible') {
        f.visible = Boolean(val);
      }
    };

    if (msg.type === 'BaselinesMessage' && msg.fields && typeof msg.fields === 'object') {
      if (Object.hasOwn(msg.fields, 'maxHitPoints')) {
        applyFactoryField('maxHitPoints', msg.fields.maxHitPoints);
      }
      for (const key of Object.keys(msg.fields)) {
        if (key === 'maxHitPoints') continue;
        applyFactoryField(key, msg.fields[key]);
      }
      return true;
    }
    if (msg.type === 'DeltasMessage' && Array.isArray(msg.updates)) {
      for (let i = 0; i < msg.updates.length; i += 1) {
        const u = msg.updates[i];
        if (u && typeof u.name === 'string') {
          applyFactoryField(u.name, u.value);
        }
      }
      return true;
    }
    return false;
  }

  function applySingleMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      return false;
    }
    if (isForbiddenKey(msg.type)) return false;

    switch (msg.type) {
      case 'ObjControllerMessage':
        if (msg.decoded && msg.payload) {
          return applySingleMessage(msg.payload);
        }
        return false;

      case 'SurveyMessage':
        return applySurveyPoints(msg.data);

      case 'SurveyHeatmap':
        return applySurveyPoints(msg.points ?? msg.data, {
          resourceId: msg.resourceId,
          resourceName: msg.resourceName,
        });

      case 'ResourceListForSurveyMessage':
        return applyResourceList(msg);

      case 'ResourceHarvesterActivatePageMessage::MESSAGE_TYPE': {
        const id = normalizeId(msg.harvesterId);
        if (!id) return false;
        bazaar.apply({
          type: 'ResourceHarvesterActivatePageMessage::MESSAGE_TYPE',
          harvesterId: id,
        });
        const rec = ensureHarvester(id);
        if (!rec) return false;
        syncVendorHarvesterModel(rec);
        return true;
      }

      case 'CM_clientResourceHarvesterActivate': {
        const rec = ensureHarvester(msg.id ?? msg.harvesterId ?? msg.target);
        if (!rec) return false;
        rec.active = true;
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        return true;
      }

      case 'CM_clientResourceHarvesterDeactivate': {
        const rec = ensureHarvester(msg.id ?? msg.harvesterId ?? msg.target);
        if (!rec) return false;
        rec.active = false;
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        return true;
      }

      case 'CM_clientResourceHarvesterResourceData':
        return applyHarvesterStatus({
          id: msg.harvesterId,
          resources: msg.resources,
        });

      case 'CM_clientResourceHarvesterResourceSelect': {
        const rec = ensureHarvester(msg.firstId ?? msg.first ?? msg.harvesterId);
        if (!rec) return false;
        const resId = normalizeId(msg.secondId ?? msg.second ?? msg.resourceId);
        if (!resId) return false;
        rec.resourceId = resId;
        const match = rec.resources.find((r) => r.id === resId) ?? surveyResources.get(resId);
        rec.resourceName = sanitizeText(match?.name ?? match?.resourceName ?? resId, 64);
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        return true;
      }

      case 'CM_clientResourceHarvesterEmptyHopperResponse': {
        const id = selectedHarvesterId ?? (harvesters.size > 0 ? harvesters.keys().next().value : null);
        if (!id || !harvesters.has(id)) return false;
        const rec = harvesters.get(id);
        const success = Boolean(msg.success);
        rec.lastHopperResponse = {
          requestId: toNonNegInt(msg.requestId, 0),
          success,
          sequenceId: toNonNegInt(msg.sequenceId, 0),
        };
        if (success) rec.hopperCurrent = 0;
        if (rec.id === selectedHarvesterId) syncVendorHarvesterModel(rec);
        return true;
      }

      case 'BaselinesMessage':
      case 'DeltasMessage':
        return applyFactoryObjectBaselineOrDelta(msg);

      case 'HarvesterStatus':
      case 'HarvesterUpdate':
        return applyHarvesterStatus(msg);

      case 'FactoryStatus':
      case 'FactoryUpdate':
        return applyFactoryStatus(msg);

      case 'FactorySchematic': {
        const f = ensureFactory(msg.factoryId ?? msg.id);
        if (!f) return false;
        const entry = applySchematicToFactory(f, msg);
        if (!entry) return false;
        if (!f.activeSchematicId) f.activeSchematicId = entry.schematicId;
        return true;
      }

      case 'FactoryHopper':
      case 'FactoryInputHopper': {
        const f = ensureFactory(msg.factoryId ?? msg.id);
        if (!f) return false;
        const items = Array.isArray(msg.items) ? msg.items : msg.ingredients;
        if (!Array.isArray(items)) return false;
        applyHopperItemsToFactory(f, items);
        return true;
      }

      case 'FactoryOutput':
      case 'FactoryCrate': {
        const f = ensureFactory(msg.factoryId ?? msg.id);
        if (!f) return false;
        if (msg.outputCrateCount !== undefined || msg.crateCount !== undefined) {
          f.outputCrateCount = toNonNegInt(msg.outputCrateCount ?? msg.crateCount, f.outputCrateCount);
        } else if (msg.delta !== undefined) {
          const delta = toFiniteNumber(msg.delta, 0);
          const next = f.outputCrateCount + delta;
          if (!Number.isSafeInteger(next)) return false;
          const clamped = Math.max(0, next);
          f.outputCrateCount = f.maxOutputCrates > 0 ? Math.min(clamped, f.maxOutputCrates) : clamped;
        }
        if (msg.maxOutputCrates !== undefined) {
          const m = toNonNegInt(msg.maxOutputCrates, NaN);
          if (Number.isFinite(m) && m > 0) f.maxOutputCrates = m;
        }
        return true;
      }

      default:
        return false;
    }
  }

  function applyPacket(bytes) {
    const viewBytes = toBytes(bytes, maxPacketBytes);
    if (!viewBytes) {
      stats = { ...stats, packetsInvalid: stats.packetsInvalid + 1 };
      return false;
    }
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const cmd = dv.getUint32(2, true);
    let parsed = null;
    try {
      if (cmd === OPCODE_OBJ_CONTROLLER) {
        parsed = decodeObjControllerEnvelope(viewBytes);
        if (!parsed) {
          stats = { ...stats, packetsInvalid: stats.packetsInvalid + 1 };
          return false;
        }
      } else if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        parsed = parseParityObjectMessage(viewBytes);
      } else {
        parsed = parseParityMessage(viewBytes);
      }
    } catch {
      stats = { ...stats, packetsInvalid: stats.packetsInvalid + 1 };
      return false;
    }

    if (!parsed) {
      stats = { ...stats, unknownPackets: stats.unknownPackets + 1 };
      return false;
    }
    const handled = applySingleMessage(parsed);
    if (!handled) {
      stats = { ...stats, unknownPackets: stats.unknownPackets + 1 };
      return false;
    }
    stats = {
      ...stats,
      packetsApplied: stats.packetsApplied + 1,
      messagesApplied: stats.messagesApplied + 1,
    };
    notify();
    return true;
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      stats = { ...stats, messagesInvalid: stats.messagesInvalid + 1 };
      return false;
    }
    const handled = applySingleMessage(msg);
    if (!handled) {
      stats = { ...stats, messagesInvalid: stats.messagesInvalid + 1 };
      return false;
    }
    stats = { ...stats, messagesApplied: stats.messagesApplied + 1 };
    notify();
    return true;
  }

  function selectHarvester(id) {
    const safeId = normalizeId(id);
    if (!safeId) return fail('invalid_harvester_id', 'Invalid harvester id.');
    const rec = harvesters.get(safeId);
    if (!rec) return fail('unknown_harvester', 'Harvester not found.');
    selectedHarvesterId = safeId;
    syncVendorHarvesterModel(rec);
    notify();
    return ok({ harvesterId: safeId });
  }

  function setHarvesterActive(id, active) {
    const safeId = normalizeId(id);
    if (!safeId) return fail('invalid_harvester_id', 'Invalid harvester id.');
    const rec = harvesters.get(safeId);
    if (!rec) return fail('unknown_harvester', 'Harvester not found.');
    const nextActive = Boolean(active);

    if (nextActive && rec.gaugesKnown) {
      const checkModel = new VendorHarvesterModel();
      checkModel.updateHarvester({
        active: rec.active,
        power: rec.power,
        maintenance: rec.maintenance,
        hopperCurrent: rec.hopperCurrent,
        hopperMax: rec.hopperMax,
        extractionRate: rec.extractionRate,
        condition: rec.condition,
        maxCondition: rec.maxCondition,
        resourceKey: rec.resourceId ? toSafeModelKey(rec.resourceId, 'res_0') : null,
      });
      const check = checkModel.canActivateHarvester({ distance: 0 });
      if (!check.ok) {
        return fail(check.code, check.error, {
          harvesterId: safeId,
          active: rec.active,
          packet: null,
        });
      }
    }

    const packet = encodeHarvesterTogglePacket(safeId, nextActive);
    const code = nextActive ? CM_HARVESTER_ACTIVATE : CM_HARVESTER_DEACTIVATE;
    rec.active = nextActive;
    rec.toggleCount += 1;
    lastControlPacket = {
      code,
      type: nextActive ? 'CM_clientResourceHarvesterActivate' : 'CM_clientResourceHarvesterDeactivate',
      harvesterId: safeId,
      active: nextActive,
      byteLength: packet.byteLength,
    };
    if (safeId === selectedHarvesterId) syncVendorHarvesterModel(rec);
    notify();
    return Object.freeze({
      ok: true,
      harvesterId: safeId,
      active: nextActive,
      code,
      packet,
    });
  }

  function selectResource(id) {
    const safeId = normalizeId(id);
    if (!safeId) return fail('invalid_resource_id', 'Invalid resource id.');
    if (!surveyResources.has(safeId)) {
      return fail('unknown_resource', 'Resource not found.');
    }
    selectedResourceId = safeId;
    notify();
    return ok({ resourceId: safeId });
  }

  function selectFactory(id) {
    const safeId = normalizeId(id);
    if (!safeId) return fail('invalid_factory_id', 'Invalid factory id.');
    if (!factories.has(safeId)) return fail('unknown_factory', 'Factory not found.');
    selectedFactoryId = safeId;
    notify();
    return ok({ factoryId: safeId });
  }

  function setSchematic(factoryId, schematicId) {
    const fid = normalizeId(factoryId);
    if (!fid) return fail('invalid_factory_id', 'Invalid factory id.');
    const f = factories.get(fid);
    if (!f) return fail('unknown_factory', 'Factory not found.');
    if (schematicId === null) {
      f.activeSchematicId = null;
      notify();
      return ok({ factoryId: fid, schematicId: null });
    }
    const sid = normalizeId(schematicId);
    if (!sid) return fail('invalid_schematic_id', 'Invalid schematic id.');
    if (!f.schematics.has(sid)) {
      return fail('unknown_schematic', 'Schematic not found on factory.');
    }
    f.activeSchematicId = sid;
    notify();
    return ok({ factoryId: fid, schematicId: sid });
  }

  function queueRun(factoryId, qty) {
    const fid = normalizeId(factoryId);
    if (!fid) return fail('invalid_factory_id', 'Invalid factory id.');
    const f = factories.get(fid);
    if (!f) return fail('unknown_factory', 'Factory not found.');
    if (!f.activeSchematicId || !f.schematics.has(f.activeSchematicId)) {
      return fail('no_schematic', 'No active schematic selected.');
    }
    if (typeof qty !== 'number' || !Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
      return fail('invalid_quantity', 'Run quantity must be a positive integer.');
    }
    const nextQueue = f.runQueue + qty;
    if (!Number.isSafeInteger(nextQueue) || nextQueue > maxRunQueue) {
      return fail('queue_limit_exceeded', `Run queue exceeds limit (${maxRunQueue}).`);
    }
    f.runQueue = nextQueue;
    const readiness = computeFactoryReadiness(f);
    notify();
    return ok({
      factoryId: fid,
      schematicId: f.activeSchematicId,
      qty,
      runQueue: f.runQueue,
      ingredientsReady: readiness.ingredientsReady,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    bazaar.reset();
    surveyTool = new SurveyToolModel({
      range: surveyRange,
      resolution: surveyResolution,
      maxHistory: maxSurveyHistory,
      clock,
    });
    vendorHarvester = new VendorHarvesterModel();
    surveyResources = new Map();
    surveyPoints = [];
    surveyStats = makeEmptySurveyStats();
    surveyHasData = false;
    surveyType = '';
    surveyToolId = '0';
    selectedResourceId = null;
    harvesters = new Map();
    selectedHarvesterId = null;
    factories = new Map();
    selectedFactoryId = null;
    resourceContainers = new Map();
    lastControlPacket = null;
    stats = {
      packetsApplied: 0,
      packetsInvalid: 0,
      unknownPackets: 0,
      messagesApplied: 0,
      messagesInvalid: 0,
    };
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectHarvester,
    setHarvesterActive,
    selectResource,
    selectFactory,
    queueRun,
    setSchematic,
    getSnapshot,
    subscribe,
    reset,
  });
}

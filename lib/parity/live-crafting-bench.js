// Live Crafting Workbench runtime wired directly to real SWG parity codecs
// and CraftingSessionModel.
//
// Browser/Node-safe ESM (zero node:* imports, zero host paths, zero credentials).

import { opcode, Reader, LoginError } from '../login.js';
import { parseParityMessage, parseParityControllerPayload } from './index.js';
import {
  BUFF_BUILDER_CONTROLLER_IDS,
  parseCraftingBuffMessage,
} from './crafting-buff-messages.js';
import {
  CONTROLLER_WAVE3_CODES,
  parseControllerWave3Payload,
} from './controller-wave3.js';
import {
  CraftingSessionModel,
  SWG_CRAFTING_STAGES,
} from './ui-mediators-wave2.js';

export const RESOURCE_ATTRIBUTES = Object.freeze([
  'OQ',
  'CD',
  'CR',
  'DR',
  'ER',
  'FL',
  'HR',
  'MA',
  'PE',
  'SR',
  'UT',
]);

export const RESOURCE_ATTRIBUTE_LABELS = Object.freeze({
  OQ: 'Overall Quality',
  CD: 'Conductivity',
  CR: 'Cold Resistance',
  DR: 'Decay Resistance',
  ER: 'Entangle Resistance',
  FL: 'Flavor',
  HR: 'Heat Resistance',
  MA: 'Malleability',
  PE: 'Potential Energy',
  SR: 'Shock Resistance',
  UT: 'Unit Toughness',
});

// Exact wire nibble -> attribute code mapping verified from
// native/source/engine/client/library/clientGame/src/shared/core/DraftSchematicInfo.cpp:447-457
export const WIRE_RESOURCE_INDEX_TO_ATTR = Object.freeze([
  'ER', // 0: entangle_resistance
  'CR', // 1: res_cold_resist
  'CD', // 2: res_conductivity
  'DR', // 3: res_decay_resist
  'FL', // 4: res_flavor
  'HR', // 5: res_heat_resist
  'MA', // 6: res_malleability
  'PE', // 7: res_potential_energy
  'OQ', // 8: res_quality
  'SR', // 9: res_shock_resistance
  'UT', // 10: res_toughness
]);

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26; // u16(2) + u32(4) + flags(4) + code(4) + target(8) + value(4)
const DEFAULT_MAX_STAT = 1000;
const DEFAULT_EXPERIMENT_BUDGET = 10;
const DEFAULT_MAX_RESOURCE_STAT = 1_000_000_000;
const DEFAULT_MAX_SCHEMATICS = 512;
const DEFAULT_MAX_HOPPER_ITEMS = 256;
const DEFAULT_MAX_BUFF_COMPONENTS = 64;
const DEFAULT_MAX_SUBSCRIBERS = 64;
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const WAVE3_CODE_SET = new Set(Object.values(CONTROLLER_WAVE3_CODES));

function toBytes(input) {
  if (!(input instanceof Uint8Array)) throw new LoginError('protocol');
  const backing = input.buffer;
  if (backing?.detached) throw new LoginError('protocol');
  return new Uint8Array(backing, input.byteOffset, input.byteLength);
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toSafeKey(value, fallback = 'item_0') {
  const s = typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint'
    ? String(value)
    : '';
  if (SAFE_KEY_RE.test(s) && !FORBIDDEN_KEYS.has(s)) {
    return s;
  }
  const cleaned = s.replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
  if (cleaned && SAFE_KEY_RE.test(cleaned) && !FORBIDDEN_KEYS.has(cleaned)) return cleaned;
  return fallback;
}

function toFiniteInt(value, fallback = 0) {
  if (typeof value === 'bigint') {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  return fallback;
}

function freezeRecord(obj) {
  return Object.freeze({ ...obj });
}

function freezeList(items) {
  return Object.freeze(items.map((item) => (isPlainRecord(item) ? Object.freeze({ ...item }) : item)));
}

function makeEmptyWeights() {
  const out = {};
  for (const attr of RESOURCE_ATTRIBUTES) out[attr] = 0;
  return out;
}

function normalizeStatsMap(rawStats) {
  if (!isPlainRecord(rawStats)) return null;
  const out = {};
  let hasAny = false;
  for (const attr of RESOURCE_ATTRIBUTES) {
    if (!Object.hasOwn(rawStats, attr)) continue;
    const val = rawStats[attr];
    if (val === undefined || val === null) continue;
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > DEFAULT_MAX_RESOURCE_STAT) {
      throw new RangeError(`Invalid resource stat value for ${attr}`);
    }
    out[attr] = val;
    hasAny = true;
  }
  return hasAny ? out : null;
}

function normalizeWeightsMap(rawWeights) {
  const out = makeEmptyWeights();
  if (!isPlainRecord(rawWeights)) return out;
  for (const attr of RESOURCE_ATTRIBUTES) {
    if (!Object.hasOwn(rawWeights, attr)) continue;
    const val = rawWeights[attr];
    if (val === undefined || val === null) continue;
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      throw new RangeError(`Invalid resource weight value for ${attr}`);
    }
    out[attr] = val;
  }
  return out;
}

/**
 * Compute SWG weighted resource score across the 11 resource attributes.
 * Missing attributes are excluded from both numerator and denominator
 * (re-normalized across present attributes); returns 0 if no weighted
 * attributes are present or total weight is 0.
 * Throws TypeError for non-object inputs and RangeError for NaN/Infinity/negative values.
 */
export function computeWeightedScore(stats, weights) {
  if (!isPlainRecord(stats)) {
    throw new TypeError('stats must be a plain object');
  }
  if (!isPlainRecord(weights)) {
    throw new TypeError('weights must be a plain object');
  }

  let weightedSum = 0;
  let totalWeight = 0;

  for (const attr of RESOURCE_ATTRIBUTES) {
    const hasWeight = Object.hasOwn(weights, attr) && weights[attr] !== undefined && weights[attr] !== null;
    const weight = hasWeight ? weights[attr] : 0;
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) {
      throw new RangeError(`Invalid weight for ${attr}`);
    }

    const hasStat = Object.hasOwn(stats, attr) && stats[attr] !== undefined && stats[attr] !== null;
    if (hasStat) {
      const stat = stats[attr];
      if (typeof stat !== 'number' || !Number.isFinite(stat) || stat < 0) {
        throw new RangeError(`Invalid stat for ${attr}`);
      }
      if (weight > 0) {
        weightedSum += stat * weight;
        totalWeight += weight;
      }
    }
  }

  if (totalWeight <= 0) return 0;
  return weightedSum / totalWeight;
}

function weightGroupToMap(group) {
  const out = makeEmptyWeights();
  if (!group || !Array.isArray(group.weights)) return out;
  for (const entry of group.weights) {
    if (!entry || typeof entry !== 'object') continue;
    const attr = WIRE_RESOURCE_INDEX_TO_ATTR[entry.resource];
    if (!attr) continue;
    if (typeof entry.weight === 'number' && Number.isFinite(entry.weight) && entry.weight > 0) {
      out[attr] += entry.weight;
    }
  }
  return out;
}

function aggregateWeightGroups(groups) {
  const out = makeEmptyWeights();
  if (!Array.isArray(groups)) return out;
  for (const group of groups) {
    const map = weightGroupToMap(group);
    for (const attr of RESOURCE_ATTRIBUTES) {
      out[attr] += map[attr];
    }
  }
  return out;
}

function decodeObjControllerEnvelope(bytes) {
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
    throw new LoginError('protocol');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const memberCount = view.getUint16(0, true);
  if (memberCount !== 5) throw new LoginError('protocol');
  const code = view.getInt32(10, true);

  if (
    code === BUFF_BUILDER_CONTROLLER_IDS.CM_buffBuilderStart ||
    code === BUFF_BUILDER_CONTROLLER_IDS.CM_buffBuilderChange
  ) {
    const buffMsg = parseCraftingBuffMessage(bytes);
    return {
      type: 'ObjControllerMessage',
      flags: view.getUint32(6, true),
      code,
      target: String(view.getBigInt64(14, true)),
      value: view.getFloat32(22, true),
      decoded: Boolean(buffMsg),
      payload: buffMsg ?? null,
    };
  }

  const r = new Reader(bytes);
  r.u16(); // memberCount
  r.u32(); // opcode
  const flags = r.u32();
  const parsedCode = r.int();
  const target = r.id();
  const value = r.float();

  const payload = WAVE3_CODE_SET.has(parsedCode)
    ? parseControllerWave3Payload(parsedCode, r)
    : parseParityControllerPayload(parsedCode, r);

  return {
    type: 'ObjControllerMessage',
    flags,
    code: parsedCode,
    target,
    value,
    decoded: payload !== undefined && payload !== null,
    payload: payload ?? null,
  };
}

function normalizeSchematic(raw, index = 0) {
  if (!isPlainRecord(raw)) return null;
  const rawId = raw.id ?? raw.schematicKey ?? raw.sharedCrc ?? raw.serverCrc ?? `sch_${index}`;
  const id = String(rawId);
  const key = toSafeKey(id, `sch_${index}`);
  const serverCrc = raw.serverCrc !== undefined ? toFiniteInt(raw.serverCrc, 0) : 0;
  const sharedCrc = raw.sharedCrc !== undefined ? toFiniteInt(raw.sharedCrc, 0) : 0;
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim()
    : `Schematic ${id}`;
  const category = raw.category !== undefined ? toFiniteInt(raw.category, 0) : 0;
  const experimentBudget = raw.experimentBudget !== undefined
    ? Math.max(0, toFiniteInt(raw.experimentBudget, DEFAULT_EXPERIMENT_BUDGET))
    : DEFAULT_EXPERIMENT_BUDGET;

  const slots = Array.isArray(raw.slots)
    ? raw.slots.map((s, idx) => ({
        slotIdx: idx,
        key: toSafeKey(s?.key ?? `slot_${idx}`, `slot_${idx}`),
        name: s?.name?.name || s?.name?.text || (typeof s?.name === 'string' ? s.name : `slot_${idx}`),
        required: s?.optional !== undefined ? !s.optional : s?.required !== false,
        maxQuantity: Math.max(
          1,
          toFiniteInt(
            s?.quantity ?? s?.maxQuantity ?? s?.options?.[0]?.amountNeeded,
            1,
          ),
        ),
        allowedTags: Array.isArray(s?.allowedTags) ? s.allowedTags.map((t) => String(t)) : [],
      }))
    : [];

  const properties = Array.isArray(raw.properties)
    ? raw.properties.map((p, idx) => ({
        propIdx: idx,
        key: `prop_${idx}`,
        label: typeof p === 'string' ? p : (typeof p?.label === 'string' ? p.label : `Property ${idx}`),
        weights: isPlainRecord(p?.weights) ? normalizeWeightsMap(p.weights) : null,
      }))
    : [];

  const weights = isPlainRecord(raw.weights) ? normalizeWeightsMap(raw.weights) : null;

  return {
    id,
    key,
    serverCrc,
    sharedCrc,
    name,
    category,
    experimentBudget,
    slots,
    properties,
    weights,
  };
}

function mapWireDraftSlots(rawSlots = []) {
  const mapped = [];
  for (let i = 0; i < rawSlots.length; i += 1) {
    const slot = rawSlots[i];
    if (!isPlainRecord(slot)) continue;
    const label = slot.name?.name || slot.name?.text || slot.name?.table || `slot_${i}`;
    const firstOpt = Array.isArray(slot.options) && slot.options.length > 0 ? slot.options[0] : null;
    const maxQuantity = Math.max(1, toFiniteInt(firstOpt?.amountNeeded, 1));
    mapped.push({
      slotIdx: i,
      key: `slot_${i}`,
      name: label,
      required: !slot.optional,
      maxQuantity,
      allowedTags: [],
    });
  }
  return mapped;
}

function normalizeResourceRecord(raw) {
  if (!isPlainRecord(raw)) return null;
  if (raw.id === undefined || raw.id === null) return null;
  const id = String(raw.id);
  const stats = normalizeStatsMap(raw.stats);
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Resource ${id}`,
    type: typeof raw.type === 'string' ? raw.type : '',
    stats,
  };
}

function makeEmptyBuffState() {
  return {
    active: false,
    bufferId: null,
    recipientId: null,
    origin: null,
    credits: 0,
    accepted: false,
    components: [],
  };
}

export function createCraftingBenchRuntime(opts = {}) {
  const config = isPlainRecord(opts) ? opts : {};
  const defaultExperimentBudget = Math.max(
    0,
    toFiniteInt(config.experimentBudget, DEFAULT_EXPERIMENT_BUDGET),
  );
  const maxStat = typeof config.maxStat === 'number' && Number.isFinite(config.maxStat) && config.maxStat > 0
    ? config.maxStat
    : DEFAULT_MAX_STAT;
  const maxSchematics = Number.isInteger(config.maxSchematics) && config.maxSchematics > 0
    ? config.maxSchematics
    : DEFAULT_MAX_SCHEMATICS;
  const maxHopperItems = Number.isInteger(config.maxHopperItems) && config.maxHopperItems > 0
    ? config.maxHopperItems
    : DEFAULT_MAX_HOPPER_ITEMS;
  const maxBuffComponents = Number.isInteger(config.maxBuffComponents) && config.maxBuffComponents > 0
    ? config.maxBuffComponents
    : DEFAULT_MAX_BUFF_COMPONENTS;
  const maxSubscribers = Number.isInteger(config.maxSubscribers) && config.maxSubscribers > 0
    ? config.maxSubscribers
    : DEFAULT_MAX_SUBSCRIBERS;

  let session = new CraftingSessionModel();
  let schematics = new Map();
  let resources = new Map();
  let slotMeta = [];
  let properties = [];
  let allocations = new Map();
  let resourceWeights = null;
  let activeWeights = makeEmptyWeights();
  let ingredientsHopper = [];
  let craftingResult = null;
  let buffState = makeEmptyBuffState();
  let commodityVersions = { itemTypes: null, resourceTypes: null };
  let meta = {
    toolId: null,
    stationId: null,
    manfSchemId: null,
    prototypeId: null,
    selectedSchematicId: null,
    experimentBudget: defaultExperimentBudget,
  };
  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    unknownPackets: 0,
  };

  const subscribers = new Set();

  function seedInitialCatalog() {
    schematics.clear();
    resources.clear();
    if (Array.isArray(config.schematics)) {
      for (let i = 0; i < config.schematics.length; i += 1) {
        const entry = normalizeSchematic(config.schematics[i], i);
        if (entry) schematics.set(entry.id, entry);
      }
    }
    if (Array.isArray(config.resources)) {
      for (const raw of config.resources) {
        const rec = normalizeResourceRecord(raw);
        if (rec) resources.set(rec.id, rec);
      }
    } else if (isPlainRecord(config.resources)) {
      for (const [id, raw] of Object.entries(config.resources)) {
        const rec = normalizeResourceRecord({ ...(isPlainRecord(raw) ? raw : { stats: raw }), id });
        if (rec) resources.set(rec.id, rec);
      }
    }
  }

  seedInitialCatalog();

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function resolveProperty(propIdx) {
    const existing = properties.find((p) => p.propIdx === propIdx);
    if (existing) return existing;
    const created = {
      propIdx,
      key: `prop_${propIdx}`,
      label: `Property ${propIdx}`,
      weights: null,
    };
    properties.push(created);
    properties.sort((a, b) => a.propIdx - b.propIdx);
    return created;
  }

  function getSpentPoints() {
    let total = 0;
    for (const pts of allocations.values()) total += pts;
    return total;
  }

  function beginDraft({ schematicKey, schematicName, slots, experimentBudget, schematicProperties, schematicWeights }) {
    const curStage = session.getStage();
    if (curStage !== 'idle' && curStage !== 'summary') {
      session.cancel();
    }
    const nextBudget = Math.max(0, toFiniteInt(experimentBudget, defaultExperimentBudget));
    const nextSlotMeta = slots.map((s, idx) => ({
      slotIdx: s.slotIdx ?? idx,
      key: s.key,
      name: s.name,
      required: Boolean(s.required),
      maxQuantity: Math.max(1, toFiniteInt(s.maxQuantity, 1)),
      allowedTags: Array.isArray(s.allowedTags) ? [...s.allowedTags] : [],
      resourceId: null,
      filledQuantity: 0,
    }));

    const nextProperties = Array.isArray(schematicProperties) && schematicProperties.length > 0
      ? schematicProperties.map((p, idx) => ({
          propIdx: p.propIdx ?? idx,
          key: p.key ?? `prop_${idx}`,
          label: p.label ?? `Property ${idx}`,
          weights: p.weights ? { ...p.weights } : null,
        }))
      : [];

    let nextActiveWeights;
    if (schematicWeights) {
      nextActiveWeights = { ...schematicWeights };
    } else if (resourceWeights) {
      nextActiveWeights = aggregateWeightGroups(resourceWeights.assemblyWeights);
    } else {
      nextActiveWeights = makeEmptyWeights();
    }

    const res = session.startDraft({
      schematicKey: toSafeKey(schematicKey, 'sch_active'),
      schematicName: schematicName || 'Draft Schematic',
      slots: nextSlotMeta.map((s) => ({
        key: s.key,
        name: s.name,
        required: s.required,
        quantity: s.maxQuantity,
        allowedTags: s.allowedTags,
      })),
      experimentBudget: nextBudget,
    });

    if (res && res.ok) {
      meta.experimentBudget = nextBudget;
      allocations = new Map();
      slotMeta = nextSlotMeta;
      properties = nextProperties;
      activeWeights = nextActiveWeights;
      for (const prop of properties) {
        session.registerAttribute(prop.key, { label: prop.label, value: 0, max: maxStat });
      }
    }
    return res;
  }

  function advanceCraftingToward(targetStage) {
    const targetIdx = SWG_CRAFTING_STAGES.indexOf(targetStage);
    if (targetIdx <= 0) return false;
    let safety = 0;
    while (safety < SWG_CRAFTING_STAGES.length) {
      safety += 1;
      const cur = session.getStage();
      if (cur === targetStage) return true;
      if (cur === 'idle' || cur === 'summary') return false;
      const curIdx = SWG_CRAFTING_STAGES.indexOf(cur);
      if (curIdx === -1 || curIdx >= targetIdx) return false;
      const next = SWG_CRAFTING_STAGES[curIdx + 1];
      const res = session.advanceTo(next);
      if (!res.ok) return false;
    }
    return session.getStage() === targetStage;
  }

  function findSchematic(id) {
    if (id === undefined || id === null) return null;
    const key = String(id);
    if (schematics.has(key)) return schematics.get(key);
    for (const entry of schematics.values()) {
      if (String(entry.serverCrc) === key || String(entry.sharedCrc) === key) {
        return entry;
      }
    }
    return null;
  }

  function fillSlotInternal(slotIdx, resourceId, qty) {
    if (!Number.isInteger(slotIdx) || slotIdx < 0 || slotIdx >= slotMeta.length) {
      return Object.freeze({ ok: false, code: 'unknown_slot', error: `Invalid slot index ${slotIdx}.` });
    }
    if (resourceId === undefined || resourceId === null || String(resourceId).trim() === '') {
      return Object.freeze({ ok: false, code: 'invalid_resource_id', error: 'Resource ID is required.' });
    }
    const slot = slotMeta[slotIdx];
    const requestedQty = qty === undefined ? slot.maxQuantity : qty;
    if (typeof requestedQty !== 'number' || !Number.isInteger(requestedQty) || requestedQty < 1 || requestedQty > slot.maxQuantity) {
      return Object.freeze({
        ok: false,
        code: 'invalid_quantity',
        error: `Quantity must be an integer between 1 and ${slot.maxQuantity}.`,
      });
    }
    const itemKey = toSafeKey(resourceId, `res_${slotIdx}`);
    const res = session.fillSlot(slot.key, {
      itemKey,
      quantity: requestedQty,
    });
    if (!res.ok) return res;
    slot.resourceId = String(resourceId);
    slot.filledQuantity = requestedQty;
    return Object.freeze({
      ok: true,
      slotIdx,
      slotKey: slot.key,
      resourceId: slot.resourceId,
      quantity: requestedQty,
    });
  }

  function emptySlotInternal(slotIdx) {
    if (!Number.isInteger(slotIdx) || slotIdx < 0 || slotIdx >= slotMeta.length) {
      return Object.freeze({ ok: false, code: 'unknown_slot', error: `Invalid slot index ${slotIdx}.` });
    }
    const slot = slotMeta[slotIdx];
    const cleared = session.clearSlot(slot.key);
    if (!cleared) {
      return Object.freeze({
        ok: false,
        code: 'wrong_stage',
        error: `Cannot empty slot during ${session.getStage()}.`,
      });
    }
    slot.resourceId = null;
    slot.filledQuantity = 0;
    return Object.freeze({ ok: true, slotIdx, slotKey: slot.key });
  }

  function setExperimentationInternal(propIdx, points) {
    if (!Number.isInteger(propIdx) || propIdx < 0) {
      return Object.freeze({ ok: false, code: 'invalid_property', error: 'Property index must be a non-negative integer.' });
    }
    if (typeof points !== 'number' || !Number.isInteger(points) || points < 0) {
      return Object.freeze({ ok: false, code: 'invalid_points', error: 'Experimentation points must be a non-negative integer.' });
    }

    const stage = session.getStage();
    if (stage === 'idle' || stage === 'summary' || stage === 'customize') {
      return Object.freeze({
        ok: false,
        code: 'wrong_stage',
        error: `Cannot set experimentation points during ${stage}.`,
      });
    }

    const prevPoints = allocations.get(propIdx) ?? 0;
    const spentWithoutProp = getSpentPoints() - prevPoints;
    const nextTotal = spentWithoutProp + points;
    if (nextTotal > meta.experimentBudget) {
      return Object.freeze({
        ok: false,
        code: 'experiment_cap_exceeded',
        error: `Experimentation cap exceeded (${nextTotal} > ${meta.experimentBudget}).`,
        budget: meta.experimentBudget,
        spent: getSpentPoints(),
        remaining: Math.max(0, meta.experimentBudget - getSpentPoints()),
      });
    }

    if (stage !== 'experiment') {
      const moved = advanceCraftingToward('experiment');
      if (!moved) {
        return Object.freeze({
          ok: false,
          code: 'wrong_stage',
          error: `Unable to enter experiment stage from ${stage}.`,
        });
      }
    }

    const prop = resolveProperty(propIdx);
    const snapBefore = session.getSnapshot();
    if (!snapBefore.attributes.some((a) => a.key === prop.key)) {
      const regRes = session.registerAttribute(prop.key, { label: prop.label, value: 0, max: maxStat });
      if (regRes && regRes.ok === false) return regRes;
    }

    const delta = points - prevPoints;
    if (delta !== 0) {
      const res = session.allocateExperimentPoints(prop.key, delta);
      if (!res || !res.ok) return res;
    }

    allocations.set(propIdx, points);
    const spent = getSpentPoints();
    const remaining = Math.max(0, meta.experimentBudget - spent);
    const riskPercent = meta.experimentBudget > 0
      ? Math.min(100, Math.round((spent / meta.experimentBudget) * 100))
      : 0;

    return Object.freeze({
      ok: true,
      propIdx,
      points,
      spent,
      remaining,
      riskPercent,
    });
  }

  function applySingleMessage(msg) {
    if (!isPlainRecord(msg) || typeof msg.type !== 'string') return false;

    switch (msg.type) {
      case 'ObjControllerMessage':
        if (msg.decoded && msg.payload) {
          return applySingleMessage(msg.payload);
        }
        return false;

      case 'CM_requestCraftingSession':
        meta.stationId = msg.stationId !== undefined ? String(msg.stationId) : meta.stationId;
        return true;

      case 'CM_draftSchematicsMessage': {
        meta.toolId = msg.toolId !== undefined ? String(msg.toolId) : meta.toolId;
        meta.stationId = msg.stationId !== undefined ? String(msg.stationId) : meta.stationId;
        if (Array.isArray(msg.schematics)) {
          for (let i = 0; i < msg.schematics.length; i += 1) {
            const raw = msg.schematics[i];
            if (!isPlainRecord(raw)) continue;
            const id = String(raw.sharedCrc ?? raw.serverCrc ?? i);
            const existing = schematics.get(id);
            if (!existing && schematics.size >= maxSchematics) continue;
            const normalized = normalizeSchematic({
              ...(existing ?? {}),
              id,
              serverCrc: raw.serverCrc,
              sharedCrc: raw.sharedCrc,
              category: raw.category,
              name: existing?.name ?? `Schematic ${raw.sharedCrc ?? raw.serverCrc ?? id}`,
            }, i);
            if (normalized) schematics.set(id, normalized);
          }
        }
        return true;
      }

      case 'CM_selectDraftSchematic': {
        const schemId = msg.schematic !== undefined ? String(msg.schematic) : null;
        const found = findSchematic(schemId);
        if (found) {
          const res = beginDraft({
            schematicKey: found.key,
            schematicName: found.name,
            slots: found.slots,
            experimentBudget: found.experimentBudget,
            schematicProperties: found.properties,
            schematicWeights: found.weights,
          });
          if (res && res.ok) meta.selectedSchematicId = schemId;
        } else {
          meta.selectedSchematicId = schemId;
        }
        return true;
      }

      case 'CM_draftSlotsMessage': {
        meta.toolId = msg.toolId !== undefined ? String(msg.toolId) : meta.toolId;
        meta.manfSchemId = msg.manfSchemId !== undefined ? String(msg.manfSchemId) : meta.manfSchemId;
        meta.prototypeId = msg.prototypeId !== undefined ? String(msg.prototypeId) : meta.prototypeId;
        const schemId = msg.manfSchemId !== undefined ? String(msg.manfSchemId) : 'sch_active';
        const slots = mapWireDraftSlots(msg.slots);
        const res = beginDraft({
          schematicKey: `sch_${schemId}`,
          schematicName: `Schematic ${schemId}`,
          slots,
          experimentBudget: meta.experimentBudget,
          schematicProperties: properties,
          schematicWeights: resourceWeights ? aggregateWeightGroups(resourceWeights.assemblyWeights) : null,
        });
        if (res && res.ok) meta.selectedSchematicId = schemId;
        return true;
      }

      case 'CM_draftSlotsQueryResponse': {
        const schemId = String(msg.sharedCrc ?? msg.serverCrc ?? 0);
        const slots = mapWireDraftSlots(msg.slots);
        const existing = schematics.get(schemId);
        const entry = normalizeSchematic({
          ...(existing ?? {}),
          id: schemId,
          serverCrc: msg.serverCrc,
          sharedCrc: msg.sharedCrc,
          name: existing?.name ?? `Schematic ${schemId}`,
          slots,
        });
        if (entry && (schematics.has(entry.id) || schematics.size < maxSchematics)) {
          schematics.set(entry.id, entry);
        }
        const res = beginDraft({
          schematicKey: `sch_${schemId}`,
          schematicName: entry?.name ?? `Schematic ${schemId}`,
          slots,
          experimentBudget: entry?.experimentBudget ?? meta.experimentBudget,
          schematicProperties: entry?.properties ?? properties,
          schematicWeights: entry?.weights ?? (resourceWeights ? aggregateWeightGroups(resourceWeights.assemblyWeights) : null),
        });
        if (res && res.ok) meta.selectedSchematicId = schemId;
        return true;
      }

      case 'CM_resourceWeights': {
        const asmGroups = Array.isArray(msg.assemblyWeights) ? msg.assemblyWeights : [];
        const maxGroups = Array.isArray(msg.resourceMaxWeights) ? msg.resourceMaxWeights : [];
        resourceWeights = {
          serverCrc: toFiniteInt(msg.serverCrc, 0),
          sharedCrc: toFiniteInt(msg.sharedCrc, 0),
          assemblyWeights: asmGroups.map((g) => ({
            attribute: g.attribute,
            slot: g.slot,
            weights: Array.isArray(g.weights) ? g.weights.map((w) => ({ ...w })) : [],
          })),
          resourceMaxWeights: maxGroups.map((g) => ({
            attribute: g.attribute,
            slot: g.slot,
            weights: Array.isArray(g.weights) ? g.weights.map((w) => ({ ...w })) : [],
          })),
        };
        activeWeights = aggregateWeightGroups(resourceWeights.assemblyWeights);
        for (let i = 0; i < resourceWeights.assemblyWeights.length; i += 1) {
          const group = resourceWeights.assemblyWeights[i];
          const prop = resolveProperty(group.attribute ?? i);
          prop.weights = weightGroupToMap(group);
          if (session.getStage() !== 'idle') {
            const snap = session.getSnapshot();
            if (!snap.attributes.some((a) => a.key === prop.key)) {
              session.registerAttribute(prop.key, { label: prop.label, value: 0, max: maxStat });
            }
          }
        }
        return true;
      }

      case 'CM_ingredientsHopperMessage':
        ingredientsHopper = Array.isArray(msg.ingredients)
          ? msg.ingredients
              .filter((item) => item && typeof item === 'object')
              .slice(0, maxHopperItems)
              .map((item) => ({
                name: String(item.name ?? ''),
                ingredientType: toFiniteInt(item.ingredientType, 0),
                quantity: Math.max(0, toFiniteInt(item.quantity, 0)),
              }))
          : [];
        return true;

      case 'CM_fillSchematicSlotMessage': {
        const idx = toFiniteInt(msg.slot, -1);
        const slot = slotMeta[idx];
        const qty = slot ? slot.maxQuantity : 1;
        fillSlotInternal(idx, msg.ingredient, qty);
        return true;
      }

      case 'CM_emptySchematicSlotMessage':
        emptySlotInternal(toFiniteInt(msg.slot, -1));
        return true;

      case 'CM_nextCraftingStage': {
        const cur = session.getStage();
        const nextMap = {
          draft: 'assembly',
          assembly: 'experiment',
          experiment: 'customize',
          customize: 'summary',
        };
        const next = nextMap[cur];
        if (next) session.advanceTo(next);
        return true;
      }

      case 'CM_experimentMessage': {
        if (Array.isArray(msg.experiments)) {
          for (const exp of msg.experiments) {
            const idx = toFiniteInt(exp?.attributeIndex, -1);
            const delta = toFiniteInt(exp?.experimentPoints, 0);
            if (idx < 0 || delta === 0) continue;
            const current = allocations.get(idx) ?? 0;
            setExperimentationInternal(idx, current + delta);
          }
        }
        return true;
      }

      case 'CM_setCustomizationData':
        advanceCraftingToward('customize');
        if (Array.isArray(msg.customizations)) {
          for (const entry of msg.customizations) {
            if (!entry || typeof entry !== 'object') continue;
            const clamped = Math.max(0, Math.min(255, toFiniteInt(entry.value, 0)));
            session.setCustomization(`prop_${entry.property}`, clamped);
          }
        }
        return true;

      case 'CM_createPrototype':
      case 'CM_createManfSchematic':
        advanceCraftingToward('summary');
        craftingResult = {
          type: msg.type,
          sequenceId: toFiniteInt(msg.sequenceId, 0),
          requestId: null,
          response: null,
        };
        return true;

      case 'CM_craftingResult':
        craftingResult = {
          type: msg.type,
          requestId: toFiniteInt(msg.requestId, 0),
          response: toFiniteInt(msg.response, 0),
          sequenceId: toFiniteInt(msg.sequenceId, 0),
        };
        return true;

      case 'CM_cancelCraftingSession':
      case 'CM_craftingSessionEnded':
      case 'CM_restartCraftingSession':
        session.cancel();
        slotMeta = [];
        allocations = new Map();
        ingredientsHopper = [];
        if (msg.type !== 'CM_restartCraftingSession') {
          meta.manfSchemId = null;
          meta.prototypeId = null;
        }
        return true;

      case 'BuffBuilderStartMessage':
        buffState = {
          ...buffState,
          active: true,
          bufferId: msg.bufferId !== undefined ? String(msg.bufferId) : buffState.bufferId,
          recipientId: msg.recipientId !== undefined ? String(msg.recipientId) : buffState.recipientId,
        };
        return true;

      case 'BuffBuilderChangeMessage': {
        const bufferCredits = toFiniteInt(msg.bufferRequiredCredits, 0);
        if (bufferCredits < 0) return false;
        buffState = {
          active: !msg.accepted,
          bufferId: msg.bufferId !== undefined ? String(msg.bufferId) : buffState.bufferId,
          recipientId: msg.recipientId !== undefined ? String(msg.recipientId) : buffState.recipientId,
          origin: toFiniteInt(msg.origin, 3),
          credits: bufferCredits,
          accepted: Boolean(msg.accepted),
          components: Array.isArray(msg.components)
            ? msg.components
                .filter((c) => c && typeof c === 'object')
                .slice(0, maxBuffComponents)
                .map((c) => ({
                  name: String(c.name ?? ''),
                  count: Math.max(0, toFiniteInt(c.count, 0)),
                  expertiseModifier: toFiniteInt(c.expertiseModifier, 0),
                }))
            : [],
        };
        return true;
      }

      case 'CommoditiesItemTypeListRequest':
        commodityVersions = { ...commodityVersions, itemTypes: String(msg.version ?? '') };
        return true;

      case 'CommoditiesResourceTypeListRequest':
        commodityVersions = { ...commodityVersions, resourceTypes: String(msg.version ?? '') };
        return true;

      default:
        return false;
    }
  }

  function applyPacket(bytes) {
    const viewBytes = toBytes(bytes);
    if (viewBytes.byteLength < 6) throw new LoginError('protocol');
    const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
    const cmd = dv.getUint32(2, true);
    let parsed;
    if (cmd === OPCODE_OBJ_CONTROLLER) {
      parsed = decodeObjControllerEnvelope(viewBytes);
    } else {
      parsed = parseCraftingBuffMessage(viewBytes) ?? parseParityMessage(viewBytes);
    }
    if (!parsed) {
      stats = { ...stats, unknownPackets: stats.unknownPackets + 1 };
      return undefined;
    }
    stats = { ...stats, packetsApplied: stats.packetsApplied + 1 };
    const handled = applySingleMessage(parsed);
    if (handled) {
      stats = { ...stats, messagesApplied: stats.messagesApplied + 1 };
      notify();
    }
    return parsed;
  }

  function applyMessage(msg) {
    const handled = applySingleMessage(msg);
    if (handled) {
      stats = { ...stats, messagesApplied: stats.messagesApplied + 1 };
      notify();
    }
    return handled;
  }

  function selectSchematic(id) {
    const found = findSchematic(id);
    if (!found) {
      return Object.freeze({ ok: false, code: 'unknown_schematic', error: `Schematic ${id} not found.` });
    }
    const res = beginDraft({
      schematicKey: found.key,
      schematicName: found.name,
      slots: found.slots,
      experimentBudget: found.experimentBudget,
      schematicProperties: found.properties,
      schematicWeights: found.weights,
    });
    if (res && res.ok) {
      meta.selectedSchematicId = found.id;
      notify();
    }
    return Object.freeze({ ...res, schematicId: found.id });
  }

  function fillSlot(slotIdx, resourceId, qty) {
    const res = fillSlotInternal(slotIdx, resourceId, qty);
    if (res.ok) notify();
    return res;
  }

  function emptySlot(slotIdx) {
    const res = emptySlotInternal(slotIdx);
    if (res.ok) notify();
    return res;
  }

  function setExperimentation(propIdx, points) {
    const res = setExperimentationInternal(propIdx, points);
    if (res.ok) notify();
    return res;
  }

  function computeAggregatedStats() {
    const sums = makeEmptyWeights();
    const qtyByAttr = makeEmptyWeights();
    let filledSlots = 0;
    let hasStats = false;

    for (const slot of slotMeta) {
      if (!slot.resourceId || slot.filledQuantity <= 0) continue;
      filledSlots += 1;
      const rec = resources.get(slot.resourceId);
      if (!rec || !rec.stats) continue;
      hasStats = true;
      for (const attr of RESOURCE_ATTRIBUTES) {
        if (!Object.hasOwn(rec.stats, attr)) continue;
        const statVal = rec.stats[attr];
        if (typeof statVal !== 'number' || !Number.isFinite(statVal) || statVal < 0) continue;
        const contrib = statVal * slot.filledQuantity;
        if (!Number.isFinite(contrib)) continue;
        const nextSum = sums[attr] + contrib;
        const nextQty = qtyByAttr[attr] + slot.filledQuantity;
        if (Number.isFinite(nextSum) && Number.isFinite(nextQty)) {
          sums[attr] = nextSum;
          qtyByAttr[attr] = nextQty;
        }
      }
    }

    const averaged = {};
    for (const attr of RESOURCE_ATTRIBUTES) {
      if (qtyByAttr[attr] > 0 && Number.isFinite(sums[attr])) {
        const avg = sums[attr] / qtyByAttr[attr];
        if (Number.isFinite(avg) && avg >= 0) {
          averaged[attr] = avg;
        }
      }
    }
    return { averaged, filledSlots, hasStats };
  }

  function computePreview() {
    const { averaged, filledSlots, hasStats } = computeAggregatedStats();
    const hasAveragedStats = hasStats && Object.keys(averaged).length > 0;
    const overallScore = hasAveragedStats ? computeWeightedScore(averaged, activeWeights) : 0;
    const attributes = {};
    for (const attr of RESOURCE_ATTRIBUTES) {
      const value = Object.hasOwn(averaged, attr) ? averaged[attr] : null;
      const weight = activeWeights[attr] ?? 0;
      attributes[attr] = Object.freeze({
        attr,
        label: RESOURCE_ATTRIBUTE_LABELS[attr],
        value,
        weight,
        percent: value === null ? 0 : Math.max(0, Math.min(100, (value / maxStat) * 100)),
      });
    }

    const propertyPreviews = properties.map((prop) => {
      const propWeights = prop.weights ?? activeWeights;
      const baseScore = hasStats ? computeWeightedScore(averaged, propWeights) : 0;
      const points = allocations.get(prop.propIdx) ?? 0;
      const bonus = meta.experimentBudget > 0 ? (points / meta.experimentBudget) * (maxStat * 0.25) : 0;
      const score = Math.min(maxStat, baseScore + bonus);
      return Object.freeze({
        propIdx: prop.propIdx,
        key: prop.key,
        label: prop.label,
        points,
        baseScore,
        score,
        percent: Math.max(0, Math.min(100, (score / maxStat) * 100)),
      });
    });

    return Object.freeze({
      overallScore,
      maxStat,
      percent: Math.max(0, Math.min(100, (overallScore / maxStat) * 100)),
      hasStats,
      filledSlots,
      totalSlots: slotMeta.length,
      requiredSlotsFilled: session.areRequiredSlotsFilled(),
      weights: freezeRecord(activeWeights),
      attributes: Object.freeze(attributes),
      properties: Object.freeze(propertyPreviews),
    });
  }

  function getSnapshot() {
    const craftSnap = session.getSnapshot();
    const spent = getSpentPoints();
    const remaining = Math.max(0, meta.experimentBudget - spent);
    const riskPercent = meta.experimentBudget > 0
      ? Math.min(100, Math.round((spent / meta.experimentBudget) * 100))
      : 0;

    const slotsView = slotMeta.map((s) => {
      const rec = s.resourceId ? resources.get(s.resourceId) : null;
      return Object.freeze({
        slotIdx: s.slotIdx,
        key: s.key,
        name: s.name,
        required: s.required,
        maxQuantity: s.maxQuantity,
        resourceId: s.resourceId,
        resourceName: rec?.name ?? null,
        filledQuantity: s.filledQuantity,
        filled: s.resourceId !== null && s.filledQuantity > 0,
      });
    });

    const expProps = properties.map((p) => Object.freeze({
      propIdx: p.propIdx,
      key: p.key,
      label: p.label,
      points: allocations.get(p.propIdx) ?? 0,
    }));

    const schematicList = [...schematics.values()].map((s) => Object.freeze({
      id: s.id,
      key: s.key,
      name: s.name,
      serverCrc: s.serverCrc,
      sharedCrc: s.sharedCrc,
      category: s.category,
      slotCount: s.slots.length,
      experimentBudget: s.experimentBudget,
    }));

    return Object.freeze({
      stage: craftSnap.stage,
      schematicKey: craftSnap.schematicKey,
      schematicName: craftSnap.schematicName,
      selectedSchematicId: meta.selectedSchematicId,
      toolId: meta.toolId,
      stationId: meta.stationId,
      manfSchemId: meta.manfSchemId,
      prototypeId: meta.prototypeId,
      schematics: Object.freeze(schematicList),
      slots: Object.freeze(slotsView),
      requiredSlotsFilled: craftSnap.requiredSlotsFilled,
      resourceWeights: resourceWeights
        ? Object.freeze({
            serverCrc: resourceWeights.serverCrc,
            sharedCrc: resourceWeights.sharedCrc,
            assemblyCount: resourceWeights.assemblyWeights.length,
            resourceMaxCount: resourceWeights.resourceMaxWeights.length,
          })
        : null,
      activeWeights: freezeRecord(activeWeights),
      experimentation: Object.freeze({
        budget: meta.experimentBudget,
        spent,
        remaining,
        riskPercent,
        properties: Object.freeze(expProps),
      }),
      customization: craftSnap.customization,
      ingredientsHopper: freezeList(ingredientsHopper),
      preview: computePreview(),
      result: craftingResult ? freezeRecord(craftingResult) : null,
      buffs: Object.freeze({
        ...buffState,
        components: freezeList(buffState.components),
      }),
      commodityVersions: freezeRecord(commodityVersions),
      stats: freezeRecord(stats),
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    session = new CraftingSessionModel();
    seedInitialCatalog();
    slotMeta = [];
    properties = [];
    allocations = new Map();
    resourceWeights = null;
    activeWeights = makeEmptyWeights();
    ingredientsHopper = [];
    craftingResult = null;
    buffState = makeEmptyBuffState();
    commodityVersions = { itemTypes: null, resourceTypes: null };
    meta = {
      toolId: null,
      stationId: null,
      manfSchemId: null,
      prototypeId: null,
      selectedSchematicId: null,
      experimentBudget: defaultExperimentBudget,
    };
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      unknownPackets: 0,
    };
    notify();
  }

  return {
    applyPacket,
    applyMessage,
    selectSchematic,
    fillSlot,
    emptySlot,
    setExperimentation,
    computePreview,
    getSnapshot,
    subscribe,
    reset,
  };
}

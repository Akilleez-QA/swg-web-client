// Live Cloning Facilities, Insurance Policies & Death Recovery runtime.
// Pure, zero-host-path ESM (browser/Node-safe, zero built-in imports, zero DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/gameplay-workflows.js (ClonedRespawnFlowModel: presentCloneSui, presentInsuranceSui)
//   - lib/parity/object-baselines.js (OBJECT_TAGS.CREO, OBJECT_TAGS.TANO)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import { ClonedRespawnFlowModel } from './gameplay-workflows.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';
import { OBJECT_TAGS } from './object-baselines.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const CLONING_INSURANCE_LIMITS = Object.freeze({
  maxFacilities: 64,
  maxItems: 200,
  maxDeathLog: 50,
  maxSubscribers: 32,
  maxCloneOptions: 32,
  maxNameLength: 80,
  maxPlanetLength: 40,
  maxCityLength: 64,
  maxTemplateLength: 160,
  maxFee: 100_000_000,
  maxCredits: 1_000_000_000,
  maxValue: 100_000_000,
  maxCondition: 1_000_000,
  maxWounds: 1000,
  maxBattleFatigue: 1000,
  defaultCloneSicknessMs: 600_000,
  defaultInsuranceRate: 0.05,
  insuredDecayPenalty: 0.02,
  uninsuredDecayPenalty: 0.1,
  defaultWoundPenalty: 100,
  defaultBattleFatiguePenalty: 100,
  cloneSicknessDebuffPct: 20,
});

export const CLONING_DEFAULT_DECAY_RULES = Object.freeze({
  insuredRate: CLONING_INSURANCE_LIMITS.insuredDecayPenalty,
  uninsuredRate: CLONING_INSURANCE_LIMITS.uninsuredDecayPenalty,
  woundPenalty: CLONING_INSURANCE_LIMITS.defaultWoundPenalty,
  battleFatiguePenalty: CLONING_INSURANCE_LIMITS.defaultBattleFatiguePenalty,
  cloneSicknessDurationMs: CLONING_INSURANCE_LIMITS.defaultCloneSicknessMs,
  cloneSicknessDebuffPct: CLONING_INSURANCE_LIMITS.cloneSicknessDebuffPct,
});

const coverageSummary = getParityCoverageSummary();

export const CLONING_INSURANCE_SCHEMA_READY = Boolean(
  PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO) &&
  PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.TANO) &&
  typeof ClonedRespawnFlowModel === 'function' &&
  typeof ClonedRespawnFlowModel.prototype.presentCloneSui === 'function' &&
  typeof ClonedRespawnFlowModel.prototype.presentInsuranceSui === 'function' &&
  coverageSummary.uiMediatorModels > 0,
);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function toCap(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').replace(/\s+/g, ' ').trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 80;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function normalizePlanet(value) {
  if (typeof value !== 'string') return '';
  const cleaned = sanitizeText(value, CLONING_INSURANCE_LIMITS.maxPlanetLength).toLowerCase();
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned) || !/^[a-z0-9_-]{1,40}$/.test(cleaned)) {
    return '';
  }
  return cleaned;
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

function distance3d(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.hypot(dx, dy, dz);
}

function cloneLocation(loc) {
  return {
    planet: loc.planet,
    x: loc.x,
    y: loc.y,
    z: loc.z,
  };
}

export function calculateInsuranceFee(item, rate = CLONING_INSURANCE_LIMITS.defaultInsuranceRate) {
  if (!isPlainObject(item)) return 0;
  const effRate = isFiniteNumber(rate) && rate >= 0 && rate <= 1
    ? rate
    : CLONING_INSURANCE_LIMITS.defaultInsuranceRate;
  const value = isFiniteNumber(item.value) && item.value >= 0
    ? Math.min(item.value, CLONING_INSURANCE_LIMITS.maxValue)
    : 0;
  if (value > 0) {
    return Math.min(
      CLONING_INSURANCE_LIMITS.maxFee,
      Math.max(1, Math.ceil(value * effRate)),
    );
  }
  const maxCondition = isFiniteNumber(item.maxCondition) && item.maxCondition > 0
    ? Math.min(item.maxCondition, CLONING_INSURANCE_LIMITS.maxCondition)
    : 0;
  if (maxCondition > 0) {
    return Math.min(
      CLONING_INSURANCE_LIMITS.maxFee,
      Math.max(1, Math.ceil(maxCondition * effRate)),
    );
  }
  return 0;
}

export function calculateDeathDecay(
  item,
  insured = false,
  {
    insuredRate = CLONING_INSURANCE_LIMITS.insuredDecayPenalty,
    uninsuredRate = CLONING_INSURANCE_LIMITS.uninsuredDecayPenalty,
  } = {},
) {
  if (!isPlainObject(item)) return 0;
  const maxCondition = isFiniteNumber(item.maxCondition) && item.maxCondition > 0
    ? Math.min(item.maxCondition, CLONING_INSURANCE_LIMITS.maxCondition)
    : 100;
  const condition = isFiniteNumber(item.condition)
    ? Math.max(0, Math.min(maxCondition, item.condition))
    : maxCondition;
  if (condition <= 0) return 0;
  const chosenRate = insured ? insuredRate : uninsuredRate;
  const safeRate = isFiniteNumber(chosenRate) && chosenRate >= 0 && chosenRate <= 1
    ? chosenRate
    : (insured ? CLONING_INSURANCE_LIMITS.insuredDecayPenalty : CLONING_INSURANCE_LIMITS.uninsuredDecayPenalty);
  if (safeRate === 0) return 0;
  const rawLoss = Math.max(1, Math.round(maxCondition * safeRate));
  return Math.min(condition, rawLoss);
}

export function createCloningInsuranceRegistryRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxFacilities = toCap(options.maxFacilities, CLONING_INSURANCE_LIMITS.maxFacilities, 1, 256);
  const maxItems = toCap(options.maxItems, CLONING_INSURANCE_LIMITS.maxItems, 1, 512);
  const maxDeathLog = toCap(options.maxDeathLog, CLONING_INSURANCE_LIMITS.maxDeathLog, 1, 200);
  const maxSubscribers = toCap(options.maxSubscribers, CLONING_INSURANCE_LIMITS.maxSubscribers, 1, 128);

  const insuranceRate = isFiniteNumber(options.insuranceRate) && options.insuranceRate >= 0 && options.insuranceRate <= 1
    ? options.insuranceRate
    : CLONING_INSURANCE_LIMITS.defaultInsuranceRate;
  const insuredDecayPenalty = isFiniteNumber(options.insuredDecayPenalty) && options.insuredDecayPenalty >= 0 && options.insuredDecayPenalty <= 1
    ? options.insuredDecayPenalty
    : CLONING_INSURANCE_LIMITS.insuredDecayPenalty;
  const uninsuredDecayPenalty = isFiniteNumber(options.uninsuredDecayPenalty) && options.uninsuredDecayPenalty >= 0 && options.uninsuredDecayPenalty <= 1
    ? options.uninsuredDecayPenalty
    : CLONING_INSURANCE_LIMITS.uninsuredDecayPenalty;
  const cloneSicknessDurationMs = isFiniteNumber(options.cloneSicknessDurationMs) && options.cloneSicknessDurationMs >= 0
    ? Math.trunc(options.cloneSicknessDurationMs)
    : CLONING_INSURANCE_LIMITS.defaultCloneSicknessMs;
  const cloneSicknessDebuffPct = isFiniteNumber(options.cloneSicknessDebuffPct) && options.cloneSicknessDebuffPct >= 0 && options.cloneSicknessDebuffPct <= 100
    ? Math.round(options.cloneSicknessDebuffPct)
    : CLONING_INSURANCE_LIMITS.cloneSicknessDebuffPct;
  const woundPenalty = isFiniteNumber(options.woundPenalty) && options.woundPenalty >= 0
    ? Math.min(CLONING_INSURANCE_LIMITS.maxWounds, Math.trunc(options.woundPenalty))
    : CLONING_INSURANCE_LIMITS.defaultWoundPenalty;
  const battleFatiguePenalty = isFiniteNumber(options.battleFatiguePenalty) && options.battleFatiguePenalty >= 0
    ? Math.min(CLONING_INSURANCE_LIMITS.maxBattleFatigue, Math.trunc(options.battleFatiguePenalty))
    : CLONING_INSURANCE_LIMITS.defaultBattleFatiguePenalty;

  const initialCredits = isFiniteNumber(options.credits) && options.credits >= 0
    ? Math.min(CLONING_INSURANCE_LIMITS.maxCredits, Math.trunc(options.credits))
    : 5000;

  const initialNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;
  const clockFn = typeof options.clock === 'function' ? options.clock : null;

  const defaultPlanet = normalizePlanet(options.planet ?? options.location?.planet) || 'tatooine';
  const defaultLoc = {
    planet: defaultPlanet,
    x: isFiniteNumber(options.location?.x) ? options.location.x : 0,
    y: isFiniteNumber(options.location?.y) ? options.location.y : 0,
    z: isFiniteNumber(options.location?.z) ? options.location.z : 0,
  };

  let facilities = new Map();
  let items = new Map();
  let deathLog = [];
  let subscribers = new Set();
  let boundFacilityId = null;
  let selectedRespawnFacilityId = null;
  let pendingFacilityIds = [];
  let cloneSuiToken = 0;
  let insuranceSuiToken = 0;
  let nextSuiPageId = 100;
  let nextDeathId = 1;
  let credits = initialCredits;
  let totalInsuranceSpent = 0;
  let currentLocation = cloneLocation(defaultLoc);
  let wounds = { health: 0, action: 0, mind: 0, battleFatigue: 0 };
  let cloneSickness = {
    active: false,
    startedAtMs: null,
    expiresAtMs: null,
    durationMs: cloneSicknessDurationMs,
  };
  let lastNowMs = initialNowMs;
  let respawnFlow = new ClonedRespawnFlowModel({ maxTransitions: 64 });

  function readTime(nowMs) {
    if (nowMs !== undefined) {
      if (!isFiniteNumber(nowMs)) return null;
      if (nowMs > lastNowMs) lastNowMs = nowMs;
      return nowMs;
    }
    if (clockFn) {
      const sample = clockFn();
      if (isFiniteNumber(sample)) {
        if (sample > lastNowMs) lastNowMs = sample;
        return sample;
      }
    }
    return lastNowMs;
  }

  function effectiveTime(nowMs) {
    if (nowMs !== undefined && isFiniteNumber(nowMs)) {
      return Math.max(lastNowMs, nowMs);
    }
    if (clockFn) {
      const sample = clockFn();
      if (isFiniteNumber(sample)) {
        return Math.max(lastNowMs, sample);
      }
    }
    return lastNowMs;
  }

  function syncCloneSickness(t) {
    if (!cloneSickness.active) return false;
    if (cloneSickness.expiresAtMs !== null && t >= cloneSickness.expiresAtMs) {
      cloneSickness.active = false;
      return true;
    }
    return false;
  }

  function getNearestFacilities(planet = currentLocation.planet) {
    const list = [];
    for (const fac of facilities.values()) {
      if (fac.planet !== planet) continue;
      list.push({
        ...fac,
        distance: distance3d(currentLocation, fac),
      });
    }
    list.sort((a, b) => {
      if (a.distance !== b.distance) return a.distance - b.distance;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return list;
  }

  function getFacilityCandidates() {
    const seen = new Set();
    const out = [];
    if (boundFacilityId && facilities.has(boundFacilityId)) {
      seen.add(boundFacilityId);
      const bound = facilities.get(boundFacilityId);
      out.push({ ...bound, distance: bound.planet === currentLocation.planet ? distance3d(currentLocation, bound) : null, isBound: true });
    }
    const nearest = getNearestFacilities(currentLocation.planet);
    for (let i = 0; i < nearest.length; i += 1) {
      if (out.length >= CLONING_INSURANCE_LIMITS.maxCloneOptions) break;
      const fac = nearest[i];
      if (seen.has(fac.id)) continue;
      seen.add(fac.id);
      out.push({ ...fac, isBound: false });
    }
    return out;
  }

  function normalizeItemInput(raw) {
    if (!isPlainObject(raw)) return { ok: false, reason: 'invalidItem' };
    if (!isSafeKey(raw.id)) return { ok: false, reason: 'invalidItemId' };

    const existing = items.get(raw.id);
    const maxCondition = raw.maxCondition !== undefined
      ? raw.maxCondition
      : (existing ? existing.maxCondition : 100);
    if (!isFiniteNumber(maxCondition) || maxCondition <= 0 || maxCondition > CLONING_INSURANCE_LIMITS.maxCondition) {
      return { ok: false, reason: 'invalidCondition' };
    }

    const rawCondition = raw.condition !== undefined
      ? raw.condition
      : (existing ? existing.condition : maxCondition);
    if (!isFiniteNumber(rawCondition) || rawCondition < 0 || rawCondition > CLONING_INSURANCE_LIMITS.maxCondition) {
      return { ok: false, reason: 'invalidCondition' };
    }
    const condition = Math.min(maxCondition, rawCondition);

    const rawValue = raw.value !== undefined
      ? raw.value
      : (existing ? existing.value : 0);
    if (!isFiniteNumber(rawValue) || rawValue < 0 || rawValue > CLONING_INSURANCE_LIMITS.maxValue) {
      return { ok: false, reason: 'invalidValue' };
    }

    const name = raw.name !== undefined
      ? (sanitizeText(raw.name, CLONING_INSURANCE_LIMITS.maxNameLength) || raw.id)
      : (existing ? existing.name : raw.id);
    const template = raw.template !== undefined
      ? sanitizeText(raw.template, CLONING_INSURANCE_LIMITS.maxTemplateLength)
      : (existing ? existing.template : '');

    return {
      ok: true,
      item: {
        id: raw.id,
        name,
        template,
        value: Math.trunc(rawValue),
        condition: Math.round(condition),
        maxCondition: Math.round(maxCondition),
        insured: existing ? existing.insured : Boolean(raw.insured === true),
        insuredFee: existing ? existing.insuredFee : 0,
        insuredAtMs: existing ? existing.insuredAtMs : null,
        lastDecayAmount: existing ? existing.lastDecayAmount : 0,
        lastDecayInsured: existing ? existing.lastDecayInsured : null,
      },
    };
  }

  function buildSnapshot(nowMs) {
    const t = effectiveTime(nowMs);
    syncCloneSickness(t);

    const flowSnap = respawnFlow.snapshot();
    const sortedFacilities = [...facilities.values()]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((fac) => ({
        ...fac,
        isBound: fac.id === boundFacilityId,
        distance: fac.planet === currentLocation.planet ? distance3d(currentLocation, fac) : null,
      }));

    const nearestFacilities = getNearestFacilities(currentLocation.planet).map((fac) => ({
      ...fac,
      isBound: fac.id === boundFacilityId,
    }));

    let insuredCount = 0;
    let uninsuredCount = 0;
    let totalInsureAllQuote = 0;
    const itemList = [...items.values()]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((entry) => {
        const quoteFee = calculateInsuranceFee(entry, insuranceRate);
        if (entry.insured) {
          insuredCount += 1;
        } else {
          uninsuredCount += 1;
          totalInsureAllQuote += quoteFee;
        }
        return {
          ...entry,
          quoteFee,
          insuredDecayPreview: calculateDeathDecay(entry, true, {
            insuredRate: insuredDecayPenalty,
            uninsuredRate: uninsuredDecayPenalty,
          }),
          uninsuredDecayPreview: calculateDeathDecay(entry, false, {
            insuredRate: insuredDecayPenalty,
            uninsuredRate: uninsuredDecayPenalty,
          }),
        };
      });

    const boundFacility = boundFacilityId && facilities.has(boundFacilityId)
      ? { ...facilities.get(boundFacilityId), isBound: true }
      : null;

    const remainingMs = cloneSickness.active && cloneSickness.expiresAtMs !== null
      ? Math.max(0, cloneSickness.expiresAtMs - t)
      : 0;
    const progress = cloneSickness.active && cloneSickness.durationMs > 0
      ? Math.max(0, Math.min(1, remainingMs / cloneSickness.durationMs))
      : 0;

    return deepFreeze({
      schemaReady: CLONING_INSURANCE_SCHEMA_READY,
      nowMs: t,
      lifeState: flowSnap.state,
      credits,
      totalInsuranceSpent,
      insuranceRate,
      currentLocation: cloneLocation(currentLocation),
      boundFacilityId,
      boundFacility,
      selectedRespawnFacilityId,
      pendingFacilityOptions: pendingFacilityIds.slice(),
      facilities: sortedFacilities,
      nearestFacilities,
      items: itemList,
      insuredCount,
      uninsuredCount,
      totalInsureAllQuote,
      wounds: { ...wounds },
      cloneSickness: {
        active: cloneSickness.active,
        startedAtMs: cloneSickness.startedAtMs,
        expiresAtMs: cloneSickness.expiresAtMs,
        durationMs: cloneSickness.durationMs,
        remainingMs,
        progress,
        debuffPercent: cloneSickness.active ? cloneSicknessDebuffPct : 0,
      },
      deathLog: deathLog.map((entry) => ({
        ...entry,
        woundsAdded: { ...entry.woundsAdded },
        items: entry.items.map((it) => ({ ...it })),
      })),
      deathCount: deathLog.length,
      respawnFlow: {
        ...flowSnap,
        suiOptions: flowSnap.suiOptions.slice(),
        selectedClone: flowSnap.selectedClone ? { ...flowSnap.selectedClone } : null,
        selectedInsurance: flowSnap.selectedInsurance ? { ...flowSnap.selectedInsurance } : null,
        transitions: flowSnap.transitions.map((tr) => ({ ...tr })),
      },
      limits: {
        maxFacilities,
        maxItems,
        maxDeathLog,
        maxSubscribers,
      },
    });
  }

  function emit(nowMs) {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(nowMs);
    const list = [...subscribers];
    for (let i = 0; i < list.length; i += 1) {
      list[i](snap);
    }
  }

  function registerFacility(f) {
    if (!isPlainObject(f)) return deepFreeze({ ok: false, reason: 'invalidFacility' });
    if (!isSafeKey(f.id)) return deepFreeze({ ok: false, reason: 'invalidFacilityId' });

    const planet = normalizePlanet(f.planet);
    if (!planet) return deepFreeze({ ok: false, reason: 'invalidPlanet' });

    if (!isFiniteNumber(f.x) || !isFiniteNumber(f.y ?? 0) || !isFiniteNumber(f.z)) {
      return deepFreeze({ ok: false, reason: 'invalidCoordinates' });
    }

    if (!facilities.has(f.id) && facilities.size >= maxFacilities) {
      return deepFreeze({ ok: false, reason: 'facilityLimitReached' });
    }

    const name = sanitizeText(f.name ?? f.id, CLONING_INSURANCE_LIMITS.maxNameLength) || f.id;
    const city = sanitizeText(f.city ?? '', CLONING_INSURANCE_LIMITS.maxCityLength);
    const hasInsuranceTerminal = f.hasInsuranceTerminal !== false;
    const isPlayerCity = Boolean(f.isPlayerCity);
    const feeModifier = f.feeModifier !== undefined
      ? (isFiniteNumber(f.feeModifier) && f.feeModifier >= 0 && f.feeModifier <= 5 ? f.feeModifier : null)
      : 1;
    if (feeModifier === null) return deepFreeze({ ok: false, reason: 'invalidFeeModifier' });

    const record = {
      id: f.id,
      name,
      planet,
      city,
      x: f.x,
      y: f.y ?? 0,
      z: f.z,
      hasInsuranceTerminal,
      isPlayerCity,
      feeModifier,
    };

    facilities.set(f.id, record);
    emit();
    return deepFreeze({ ok: true, facility: { ...record } });
  }

  function bindCloneFacility(id) {
    if (!isSafeKey(id)) return deepFreeze({ ok: false, reason: 'invalidFacilityId' });
    const facility = facilities.get(id);
    if (!facility) return deepFreeze({ ok: false, reason: 'facilityNotFound' });
    boundFacilityId = facility.id;
    emit();
    return deepFreeze({ ok: true, boundFacilityId, facility: { ...facility } });
  }

  function insureItem(item, fee) {
    let normalized;
    if (typeof item === 'string') {
      if (!isSafeKey(item)) return deepFreeze({ ok: false, reason: 'invalidItemId' });
      const existing = items.get(item);
      if (!existing) return deepFreeze({ ok: false, reason: 'itemNotFound' });
      normalized = { ok: true, item: { ...existing } };
    } else {
      normalized = normalizeItemInput(item);
    }
    if (!normalized.ok) return deepFreeze(normalized);

    const record = normalized.item;
    if (!items.has(record.id) && items.size >= maxItems) {
      return deepFreeze({ ok: false, reason: 'itemLimitReached' });
    }
    if (record.insured && items.has(record.id) && items.get(record.id).insured) {
      return deepFreeze({ ok: false, reason: 'alreadyInsured', itemId: record.id });
    }

    let chargedFee;
    if (fee === undefined) {
      chargedFee = calculateInsuranceFee(record, insuranceRate);
    } else {
      if (!isFiniteNumber(fee) || fee < 0 || fee > CLONING_INSURANCE_LIMITS.maxFee) {
        return deepFreeze({ ok: false, reason: 'invalidFee' });
      }
      chargedFee = Math.trunc(fee);
    }

    if (chargedFee > credits) {
      return deepFreeze({
        ok: false,
        reason: 'insufficientCredits',
        required: chargedFee,
        credits,
        itemId: record.id,
      });
    }

    const t = effectiveTime();
    credits -= chargedFee;
    totalInsuranceSpent += chargedFee;
    record.insured = true;
    record.insuredFee = chargedFee;
    record.insuredAtMs = t;
    items.set(record.id, record);
    emit(t);

    return deepFreeze({
      ok: true,
      itemId: record.id,
      fee: chargedFee,
      credits,
      item: { ...record },
    });
  }

  function insureAll(itemList) {
    let candidates;
    if (itemList === undefined) {
      candidates = [...items.values()].map((entry) => ({ ...entry }));
    } else {
      if (!Array.isArray(itemList)) {
        return deepFreeze({ ok: false, reason: 'invalidItems' });
      }
      candidates = [];
      for (let i = 0; i < itemList.length; i += 1) {
        if (!Object.hasOwn(itemList, i)) continue;
        candidates.push(itemList[i]);
      }
    }

    const toInsure = [];
    const skipped = [];
    const rejected = [];
    const plannedNewIds = new Set();
    const seenIds = new Set();
    let totalFee = 0;

    for (let i = 0; i < candidates.length; i += 1) {
      const raw = candidates[i];
      let norm;
      if (typeof raw === 'string') {
        if (!isSafeKey(raw) || !items.has(raw)) {
          rejected.push({ reason: isSafeKey(raw) ? 'itemNotFound' : 'invalidItemId' });
          continue;
        }
        norm = { ok: true, item: { ...items.get(raw) } };
      } else {
        norm = normalizeItemInput(raw);
      }
      if (!norm.ok) {
        rejected.push({ reason: norm.reason });
        continue;
      }
      const record = norm.item;
      if (seenIds.has(record.id)) {
        skipped.push(record.id);
        continue;
      }
      seenIds.add(record.id);

      const existing = items.get(record.id);
      if (existing && existing.insured) {
        skipped.push(record.id);
        continue;
      }
      if (!existing && items.size + plannedNewIds.size >= maxItems) {
        rejected.push({ id: record.id, reason: 'itemLimitReached' });
        continue;
      }

      const fee = calculateInsuranceFee(record, insuranceRate);
      if (!isFiniteNumber(fee) || fee < 0 || !isFiniteNumber(totalFee + fee)) {
        rejected.push({ id: record.id, reason: 'invalidFee' });
        continue;
      }
      if (!existing) plannedNewIds.add(record.id);
      totalFee += fee;
      toInsure.push({ record, fee });
    }

    if (totalFee > credits) {
      return deepFreeze({
        ok: false,
        reason: 'insufficientCredits',
        required: totalFee,
        credits,
        insuredIds: [],
        skipped,
        rejected,
      });
    }

    const t = effectiveTime();
    const insuredIds = [];
    for (let i = 0; i < toInsure.length; i += 1) {
      const { record, fee } = toInsure[i];
      record.insured = true;
      record.insuredFee = fee;
      record.insuredAtMs = t;
      items.set(record.id, record);
      insuredIds.push(record.id);
    }
    credits -= totalFee;
    totalInsuranceSpent += totalFee;
    if (insuredIds.length > 0) emit(t);

    return deepFreeze({
      ok: true,
      count: insuredIds.length,
      totalFee,
      credits,
      insuredIds,
      skipped,
      rejected,
    });
  }

  function recordDeath(nowMs) {
    const t = readTime(nowMs);
    if (t === null) return deepFreeze({ ok: false, reason: 'invalidTime' });

    const currentState = respawnFlow.snapshot().state;
    if (currentState !== 'alive' && currentState !== 'incapacitated' && currentState !== 'deathBlow') {
      return deepFreeze({ ok: false, reason: 'invalidState', state: currentState });
    }

    const enterRes = respawnFlow.enterDead({ now: t });
    if (!enterRes.ok) return deepFreeze(enterRes);

    const candidates = getFacilityCandidates();
    pendingFacilityIds = candidates.map((c) => c.id);
    selectedRespawnFacilityId = null;

    if (candidates.length > 0) {
      const labels = candidates.map((c) => (c.isBound ? `${c.name} (Bound)` : c.name));
      const suiRes = respawnFlow.presentCloneSui({
        pageId: nextSuiPageId++,
        options: labels,
        hasInsuranceOption: true,
        now: t,
      });
      if (suiRes.ok) cloneSuiToken = suiRes.token;
    } else {
      cloneSuiToken = 0;
    }

    // Apply death wounds & battle fatigue.
    const prevWounds = { ...wounds };
    wounds.health = Math.min(CLONING_INSURANCE_LIMITS.maxWounds, wounds.health + woundPenalty);
    wounds.action = Math.min(CLONING_INSURANCE_LIMITS.maxWounds, wounds.action + woundPenalty);
    wounds.mind = Math.min(CLONING_INSURANCE_LIMITS.maxWounds, wounds.mind + woundPenalty);
    wounds.battleFatigue = Math.min(
      CLONING_INSURANCE_LIMITS.maxBattleFatigue,
      wounds.battleFatigue + battleFatiguePenalty,
    );
    const woundsAdded = {
      health: wounds.health - prevWounds.health,
      action: wounds.action - prevWounds.action,
      mind: wounds.mind - prevWounds.mind,
      battleFatigue: wounds.battleFatigue - prevWounds.battleFatigue,
    };

    // Apply insured vs uninsured item decay penalty and consume active insurance policies.
    let insuredCount = 0;
    let uninsuredCount = 0;
    let totalConditionLost = 0;
    const itemReports = [];
    for (const entry of items.values()) {
      const wasInsured = entry.insured;
      const loss = calculateDeathDecay(entry, wasInsured, {
        insuredRate: insuredDecayPenalty,
        uninsuredRate: uninsuredDecayPenalty,
      });
      entry.condition = Math.max(0, entry.condition - loss);
      entry.lastDecayAmount = loss;
      entry.lastDecayInsured = wasInsured;
      if (wasInsured) {
        insuredCount += 1;
        entry.insured = false;
        entry.insuredFee = 0;
        entry.insuredAtMs = null;
      } else {
        uninsuredCount += 1;
      }
      totalConditionLost += loss;
      itemReports.push({
        id: entry.id,
        name: entry.name,
        wasInsured,
        conditionLost: loss,
        remainingCondition: entry.condition,
      });
    }

    const deathEntry = {
      id: nextDeathId++,
      diedAtMs: t,
      planet: currentLocation.planet,
      x: currentLocation.x,
      y: currentLocation.y,
      z: currentLocation.z,
      woundsAdded,
      insuredCount,
      uninsuredCount,
      totalConditionLost,
      items: itemReports,
      respawnFacilityId: null,
      respawnedAtMs: null,
      cloneSicknessExpiresAtMs: null,
    };
    deathLog.push(deathEntry);
    while (deathLog.length > maxDeathLog) {
      deathLog.shift();
    }

    emit(t);
    return deepFreeze({
      ok: true,
      deathId: deathEntry.id,
      state: respawnFlow.snapshot().state,
      pendingFacilityOptions: pendingFacilityIds.slice(),
      insuredCount,
      uninsuredCount,
      totalConditionLost,
      wounds: { ...wounds },
      woundsAdded,
    });
  }

  function selectRespawnFacility(id) {
    if (!isSafeKey(id)) return deepFreeze({ ok: false, reason: 'invalidFacilityId' });
    const facility = facilities.get(id);
    if (!facility) return deepFreeze({ ok: false, reason: 'facilityNotFound' });

    const flowState = respawnFlow.snapshot().state;
    if (flowState !== 'choosingClone') {
      return deepFreeze({ ok: false, reason: 'invalidState', state: flowState });
    }

    const index = pendingFacilityIds.indexOf(id);
    if (index < 0) {
      return deepFreeze({ ok: false, reason: 'facilityNotAvailable', facilityId: id });
    }

    const t = effectiveTime();
    const selRes = respawnFlow.selectCloneOption({
      token: cloneSuiToken,
      index,
      now: t,
    });
    if (!selRes.ok) return deepFreeze(selRes);

    const insRes = respawnFlow.presentInsuranceSui({
      pageId: nextSuiPageId++,
      options: ['Confirm Clone & Claim Policies', 'Clone Immediately'],
      now: t,
    });
    if (insRes.ok) insuranceSuiToken = insRes.token;

    selectedRespawnFacilityId = facility.id;
    emit(t);
    return deepFreeze({
      ok: true,
      facilityId: facility.id,
      facility: { ...facility },
      state: respawnFlow.snapshot().state,
    });
  }

  function completeRespawn(nowMs) {
    const t = readTime(nowMs);
    if (t === null) return deepFreeze({ ok: false, reason: 'invalidTime' });

    const flowState = respawnFlow.snapshot().state;
    if (flowState === 'choosingClone') {
      return deepFreeze({ ok: false, reason: 'facilityNotSelected', state: flowState });
    }
    if (flowState === 'choosingInsurance') {
      const insSel = respawnFlow.selectInsuranceOption({
        token: insuranceSuiToken,
        index: 0,
        now: t,
      });
      if (!insSel.ok) return deepFreeze(insSel);
    }

    const ack = respawnFlow.acknowledgeRespawn({ now: t });
    if (!ack.ok) {
      return deepFreeze({ ok: false, reason: ack.reason, state: respawnFlow.snapshot().state });
    }

    const chosenFacility = selectedRespawnFacilityId ? facilities.get(selectedRespawnFacilityId) : null;
    if (chosenFacility) {
      currentLocation = {
        planet: chosenFacility.planet,
        x: chosenFacility.x,
        y: chosenFacility.y,
        z: chosenFacility.z,
      };
    }

    if (cloneSicknessDurationMs > 0) {
      cloneSickness = {
        active: true,
        startedAtMs: t,
        expiresAtMs: t + cloneSicknessDurationMs,
        durationMs: cloneSicknessDurationMs,
      };
    } else {
      cloneSickness = {
        active: false,
        startedAtMs: t,
        expiresAtMs: t,
        durationMs: 0,
      };
    }

    if (deathLog.length > 0) {
      const latest = deathLog[deathLog.length - 1];
      if (latest.respawnedAtMs === null) {
        latest.respawnFacilityId = selectedRespawnFacilityId;
        latest.respawnedAtMs = t;
        latest.cloneSicknessExpiresAtMs = cloneSickness.expiresAtMs;
      }
    }

    pendingFacilityIds = [];
    cloneSuiToken = 0;
    insuranceSuiToken = 0;
    emit(t);

    return deepFreeze({
      ok: true,
      state: respawnFlow.snapshot().state,
      facilityId: selectedRespawnFacilityId,
      location: cloneLocation(currentLocation),
      cloneSicknessActive: cloneSickness.active,
      cloneSicknessExpiresAtMs: cloneSickness.expiresAtMs,
      cloneSicknessRemainingMs: cloneSickness.active ? cloneSickness.durationMs : 0,
      wounds: { ...wounds },
    });
  }

  function tick(nowMs) {
    const t = readTime(nowMs);
    if (t === null) return deepFreeze({ ok: false, reason: 'invalidTime' });
    const cleared = syncCloneSickness(t);
    if (cleared) emit(t);
    const remainingMs = cloneSickness.active && cloneSickness.expiresAtMs !== null
      ? Math.max(0, cloneSickness.expiresAtMs - t)
      : 0;
    return deepFreeze({
      ok: true,
      nowMs: t,
      cloneSicknessCleared: cleared,
      cloneSicknessActive: cloneSickness.active,
      cloneSicknessRemainingMs: remainingMs,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe expects a function listener.');
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
      return () => {};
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
    facilities = new Map();
    items = new Map();
    deathLog = [];
    boundFacilityId = null;
    selectedRespawnFacilityId = null;
    pendingFacilityIds = [];
    cloneSuiToken = 0;
    insuranceSuiToken = 0;
    nextSuiPageId = 100;
    nextDeathId = 1;
    credits = initialCredits;
    totalInsuranceSpent = 0;
    currentLocation = cloneLocation(defaultLoc);
    wounds = { health: 0, action: 0, mind: 0, battleFatigue: 0 };
    cloneSickness = {
      active: false,
      startedAtMs: null,
      expiresAtMs: null,
      durationMs: cloneSicknessDurationMs,
    };
    lastNowMs = initialNowMs;
    respawnFlow = new ClonedRespawnFlowModel({ maxTransitions: 64 });
    emit(initialNowMs);
  }

  // Seed optional initial facilities and items.
  if (Array.isArray(options.facilities)) {
    for (let i = 0; i < options.facilities.length; i += 1) {
      if (!Object.hasOwn(options.facilities, i)) continue;
      registerFacility(options.facilities[i]);
    }
  }
  if (isSafeKey(options.boundFacilityId) && facilities.has(options.boundFacilityId)) {
    boundFacilityId = options.boundFacilityId;
  }
  if (Array.isArray(options.items)) {
    for (let i = 0; i < options.items.length; i += 1) {
      if (!Object.hasOwn(options.items, i)) continue;
      if (items.size >= maxItems) break;
      const norm = normalizeItemInput(options.items[i]);
      if (norm.ok) items.set(norm.item.id, norm.item);
    }
  }

  return Object.freeze({
    registerFacility,
    bindCloneFacility,
    insureItem,
    insureAll,
    recordDeath,
    selectRespawnFacility,
    completeRespawn,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

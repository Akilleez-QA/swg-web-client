// Live Shipwright Salvage, Insurance & Scrap Recycling runtime.
// Reuses existing SWG parity modules:
//   - lib/parity/object-baselines-ship.js (SHIP_OBJECT_TAGS.SHIP, WIRE_TAG_TO_SHIP_OBJECT)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS)
//
// Pure, zero-host-path ESM (browser/Node-safe, zero Node-only imports, zero DOM globals).

import {
  SHIP_OBJECT_TAGS,
  WIRE_TAG_TO_SHIP_OBJECT,
} from './object-baselines-ship.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SHIP_WIRE_TAG = SHIP_OBJECT_TAGS.SHIP;
const SHIP_OBJECT_TYPE = WIRE_TAG_TO_SHIP_OBJECT[SHIP_WIRE_TAG] ?? 'SHIP';
const SHIP_TAG_REGISTERED = PARITY_OBJECT_TAGS.includes(SHIP_WIRE_TAG);

export const SHIP_SALVAGE_TABS = Object.freeze([
  'queue',
  'scrap',
  'insurance',
]);

export const SCRAP_TYPES = Object.freeze([
  'alloy',
  'electronics',
  'hull_plate',
]);

export const SHIP_PART_CATALOG = Object.freeze({
  reactor: Object.freeze({
    kind: 'reactor',
    label: 'Reactor',
    scrapType: 'electronics',
    secondaryType: 'alloy',
    yieldFactor: 1.25,
    baseUnitPrice: 22,
  }),
  engine: Object.freeze({
    kind: 'engine',
    label: 'Engine',
    scrapType: 'alloy',
    secondaryType: 'hull_plate',
    yieldFactor: 1.15,
    baseUnitPrice: 18,
  }),
  shield: Object.freeze({
    kind: 'shield',
    label: 'Shield Generator',
    scrapType: 'electronics',
    secondaryType: 'hull_plate',
    yieldFactor: 1.2,
    baseUnitPrice: 21,
  }),
  armor: Object.freeze({
    kind: 'armor',
    label: 'Armor Plating',
    scrapType: 'hull_plate',
    secondaryType: 'alloy',
    yieldFactor: 1.35,
    baseUnitPrice: 15,
  }),
  capacitor: Object.freeze({
    kind: 'capacitor',
    label: 'Capacitor',
    scrapType: 'electronics',
    secondaryType: 'alloy',
    yieldFactor: 1.1,
    baseUnitPrice: 19,
  }),
  booster: Object.freeze({
    kind: 'booster',
    label: 'Booster',
    scrapType: 'alloy',
    secondaryType: 'electronics',
    yieldFactor: 1.05,
    baseUnitPrice: 17,
  }),
  weapon: Object.freeze({
    kind: 'weapon',
    label: 'Weapon',
    scrapType: 'alloy',
    secondaryType: 'electronics',
    yieldFactor: 1.22,
    baseUnitPrice: 24,
  }),
  droid_interface: Object.freeze({
    kind: 'droid_interface',
    label: 'Droid Interface',
    scrapType: 'electronics',
    secondaryType: 'alloy',
    yieldFactor: 1.0,
    baseUnitPrice: 20,
  }),
  cargo_hold: Object.freeze({
    kind: 'cargo_hold',
    label: 'Cargo Hold',
    scrapType: 'hull_plate',
    secondaryType: 'alloy',
    yieldFactor: 1.3,
    baseUnitPrice: 14,
  }),
  chassis: Object.freeze({
    kind: 'chassis',
    label: 'Chassis Frame',
    scrapType: 'hull_plate',
    secondaryType: 'alloy',
    yieldFactor: 1.5,
    baseUnitPrice: 16,
  }),
});

export const SHIP_PART_KINDS = Object.freeze(Object.keys(SHIP_PART_CATALOG));

export const SHIP_PART_TIERS = Object.freeze({
  1: Object.freeze({ tier: 1, label: 'Mk I', scrapMult: 1.0, creditMult: 1.0, recycleEfficiency: 0.55 }),
  2: Object.freeze({ tier: 2, label: 'Mk II', scrapMult: 1.35, creditMult: 1.5, recycleEfficiency: 0.6 }),
  3: Object.freeze({ tier: 3, label: 'Mk III', scrapMult: 1.75, creditMult: 2.2, recycleEfficiency: 0.65 }),
  4: Object.freeze({ tier: 4, label: 'Mk IV', scrapMult: 2.25, creditMult: 3.1, recycleEfficiency: 0.72 }),
  5: Object.freeze({ tier: 5, label: 'Mk V', scrapMult: 2.85, creditMult: 4.2, recycleEfficiency: 0.8 }),
});

export const SHIP_SALVAGE_LIMITS = Object.freeze({
  defaultMaxQueueParts: 64,
  maxQueuePartsCap: 512,
  defaultMaxPolicies: 32,
  maxPoliciesCap: 256,
  defaultMaxLedgerEntries: 128,
  maxLedgerEntriesCap: 512,
  defaultMaxSubscribers: 64,
  maxSubscribersCap: 256,
  defaultInitialCredits: 50_000,
  defaultInitialScrap: 0,
  defaultClaimCooldownMs: 300_000,
  defaultCoverageMultiplier: 4,
  maxScrapBalance: 10_000_000,
  maxCredits: 2_000_000_000,
  maxUnitPrice: 1_000_000,
  maxFee: 50_000_000,
  maxMass: 500_000,
  maxHitPoints: 1_000_000,
  maxLabelLength: 96,
  minTier: 1,
  maxTier: 5,
  minEfficiency: 0.1,
  maxEfficiency: 2.0,
  shipWireTag: SHIP_WIRE_TAG,
  shipObjectType: SHIP_OBJECT_TYPE,
  shipTagRegistered: SHIP_TAG_REGISTERED,
});

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (Object.hasOwn(obj, '__proto__') || Object.hasOwn(obj, 'constructor') || Object.hasOwn(obj, 'prototype')) {
    return true;
  }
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

function isNonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isPositiveFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isPositiveSafeInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function clampCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function sanitizeText(input, maxLength = SHIP_SALVAGE_LIMITS.maxLabelLength) {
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

function sumScrapByType(byType) {
  return byType.alloy + byType.electronics + byType.hull_plate;
}

function computePartYield(part) {
  const kindSpec = SHIP_PART_CATALOG[part.kind];
  const tierSpec = SHIP_PART_TIERS[part.tier];
  const conditionFactor = 0.25 + 0.75 * clamp(part.condition, 0, 1);
  const efficiencyFactor = 0.75 + 0.25 * clamp(part.efficiency, 0.5, SHIP_SALVAGE_LIMITS.maxEfficiency);

  const rawUnits = Math.floor(
    (part.mass / 25) * kindSpec.yieldFactor * tierSpec.scrapMult * conditionFactor * efficiencyFactor,
  );
  const rawScrap = Math.max(1, rawUnits);
  const recycleBonusScrap = Math.max(0, Math.floor(rawScrap * (tierSpec.recycleEfficiency - 0.5)));
  const scrapUnits = Math.min(SHIP_SALVAGE_LIMITS.maxScrapBalance, rawScrap + recycleBonusScrap);

  const primaryUnits = Math.ceil(scrapUnits * 0.75);
  const secondaryUnits = Math.max(0, scrapUnits - primaryUnits);
  const breakdown = {
    alloy: 0,
    electronics: 0,
    hull_plate: 0,
  };
  breakdown[kindSpec.scrapType] += primaryUnits;
  breakdown[kindSpec.secondaryType] += secondaryUnits;

  const estimatedUnitPrice = Math.max(1, Math.round(kindSpec.baseUnitPrice * tierSpec.creditMult));
  const estimatedCredits = Math.min(
    SHIP_SALVAGE_LIMITS.maxCredits,
    Math.floor(scrapUnits * estimatedUnitPrice),
  );

  return {
    id: part.id,
    partName: part.name,
    kind: part.kind,
    tier: part.tier,
    scrapType: kindSpec.scrapType,
    secondaryType: kindSpec.secondaryType,
    scrapUnits,
    rawScrap,
    recycleBonusScrap,
    conditionFactor: Number(conditionFactor.toFixed(4)),
    efficiencyFactor: Number(efficiencyFactor.toFixed(4)),
    estimatedUnitPrice,
    estimatedCredits,
    breakdown,
  };
}

export function createShipSalvageRecycleRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const maxQueueParts = clampCap(
    options.maxQueueParts,
    SHIP_SALVAGE_LIMITS.defaultMaxQueueParts,
    1,
    SHIP_SALVAGE_LIMITS.maxQueuePartsCap,
  );
  const maxPolicies = clampCap(
    options.maxPolicies,
    SHIP_SALVAGE_LIMITS.defaultMaxPolicies,
    1,
    SHIP_SALVAGE_LIMITS.maxPoliciesCap,
  );
  const maxLedgerEntries = clampCap(
    options.maxLedgerEntries,
    SHIP_SALVAGE_LIMITS.defaultMaxLedgerEntries,
    1,
    SHIP_SALVAGE_LIMITS.maxLedgerEntriesCap,
  );
  const maxSubscribers = clampCap(
    options.maxSubscribers,
    SHIP_SALVAGE_LIMITS.defaultMaxSubscribers,
    1,
    SHIP_SALVAGE_LIMITS.maxSubscribersCap,
  );
  const defaultClaimCooldownMs = isNonNegativeFinite(options.claimCooldownMs)
    ? Math.trunc(options.claimCooldownMs)
    : SHIP_SALVAGE_LIMITS.defaultClaimCooldownMs;
  const coverageMultiplier = isPositiveFinite(options.coverageMultiplier)
    ? options.coverageMultiplier
    : SHIP_SALVAGE_LIMITS.defaultCoverageMultiplier;

  const initialCredits = isNonNegativeFinite(options.initialCredits) && options.initialCredits <= SHIP_SALVAGE_LIMITS.maxCredits
    ? Math.trunc(options.initialCredits)
    : SHIP_SALVAGE_LIMITS.defaultInitialCredits;
  const initialScrap = isNonNegativeFinite(options.initialScrap) && options.initialScrap <= SHIP_SALVAGE_LIMITS.maxScrapBalance
    ? Math.trunc(options.initialScrap)
    : SHIP_SALVAGE_LIMITS.defaultInitialScrap;
  const initialNowMs = isNonNegativeFinite(options.nowMs) ? options.nowMs : 0;
  const clockFn = typeof options.clock === 'function' ? options.clock : null;

  const queue = new Map();
  const policies = new Map();
  const ledger = [];
  const subscribers = new Set();

  let nowMs = initialNowMs;
  let credits = initialCredits;
  let scrapByType = {
    alloy: initialScrap,
    electronics: 0,
    hull_plate: 0,
  };
  let partSeq = 0;
  let ledgerSeq = 0;
  let lastError = null;
  let stats = createEmptyStats();

  function createEmptyStats() {
    return {
      partsQueued: 0,
      partsSalvaged: 0,
      partsRemoved: 0,
      totalScrapYielded: 0,
      totalScrapSold: 0,
      totalSaleCredits: 0,
      totalPremiumsPaid: 0,
      totalClaimsPaid: 0,
      totalClaimPayouts: 0,
      rejectedOps: 0,
    };
  }

  function currentTimeMs() {
    if (clockFn) {
      const sampled = clockFn();
      if (isNonNegativeFinite(sampled) && sampled >= nowMs) {
        nowMs = sampled;
      }
    }
    return nowMs;
  }

  function recordError(code) {
    lastError = code;
    stats.rejectedOps += 1;
    return deepFreeze({ ok: false, error: code });
  }

  function appendLedger(entry) {
    ledgerSeq += 1;
    ledger.push({
      seq: ledgerSeq,
      ...entry,
    });
    while (ledger.length > maxLedgerEntries) {
      ledger.shift();
    }
  }

  function serializePart(part) {
    const estimate = computePartYield(part);
    return {
      id: part.id,
      name: part.name,
      kind: part.kind,
      tier: part.tier,
      mass: part.mass,
      condition: part.condition,
      efficiency: part.efficiency,
      shipWireTag: part.shipWireTag,
      queuedAtMs: part.queuedAtMs,
      estimate,
    };
  }

  function serializePolicy(policy, ts) {
    const expired = policy.expiresAtMs !== null && ts >= policy.expiresAtMs;
    const active = policy.active && !expired;
    const cooldownRemainingMs = policy.nextClaimAtMs !== null && ts < policy.nextClaimAtMs
      ? policy.nextClaimAtMs - ts
      : 0;
    const ready = active && cooldownRemainingMs === 0;
    return {
      shipId: policy.shipId,
      shipName: policy.shipName,
      shipWireTag: policy.shipWireTag,
      fee: policy.fee,
      coverageValue: policy.coverageValue,
      cooldownMs: policy.cooldownMs,
      purchasedAtMs: policy.purchasedAtMs,
      expiresAtMs: policy.expiresAtMs,
      lastClaimAtMs: policy.lastClaimAtMs,
      nextClaimAtMs: policy.nextClaimAtMs,
      cooldownRemainingMs,
      claimsCount: policy.claimsCount,
      expired,
      active,
      ready,
    };
  }

  function buildSnapshot(explicitNowMs) {
    let ts = currentTimeMs();
    if (explicitNowMs !== undefined && isNonNegativeFinite(explicitNowMs) && explicitNowMs >= ts) {
      ts = explicitNowMs;
    }
    const queueList = [];
    for (const part of queue.values()) {
      queueList.push(serializePart(part));
    }
    const policyList = [];
    for (const policy of policies.values()) {
      policyList.push(serializePolicy(policy, ts));
    }
    const scrapBalance = sumScrapByType(scrapByType);
    return deepFreeze({
      nowMs: ts,
      shipWireTag: SHIP_WIRE_TAG,
      shipObjectType: SHIP_OBJECT_TYPE,
      shipTagRegistered: SHIP_TAG_REGISTERED,
      credits,
      scrapBalance,
      scrapByType: {
        alloy: scrapByType.alloy,
        electronics: scrapByType.electronics,
        hull_plate: scrapByType.hull_plate,
      },
      queue: queueList,
      queueCount: queue.size,
      queueCap: maxQueueParts,
      policies: policyList,
      policyCount: policies.size,
      policyCap: maxPolicies,
      ledger: ledger.map((entry) => ({ ...entry })),
      ledgerCount: ledger.length,
      ledgerCap: maxLedgerEntries,
      stats: { ...stats },
      lastError,
    });
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    const list = [...subscribers];
    for (let i = 0; i < list.length; i += 1) {
      try {
        list[i](snap);
      } catch {
        // Keep runtime consistent if an external listener throws.
      }
    }
  }

  function queuePart(part) {
    if (!isPlainObject(part) || hasForbiddenOwnKey(part)) {
      return recordError('invalid_part');
    }
    if (queue.size >= maxQueueParts) {
      return recordError('queue_full');
    }
    if (part.salvageable === false) {
      return recordError('part_not_salvageable');
    }

    let id = null;
    if (part.id !== undefined) {
      if (!isValidSafeKey(part.id)) {
        return recordError('invalid_part_id');
      }
      if (queue.has(part.id)) {
        return recordError('duplicate_part_id');
      }
      id = part.id;
    } else {
      do {
        partSeq += 1;
        id = `part_${partSeq}`;
      } while (queue.has(id));
    }

    const rawKind = part.kind === undefined ? 'chassis' : part.kind;
    if (typeof rawKind !== 'string' || !Object.hasOwn(SHIP_PART_CATALOG, rawKind)) {
      return recordError('invalid_part_kind');
    }

    const rawTier = part.tier === undefined ? 1 : part.tier;
    if (typeof rawTier !== 'number' || !Number.isInteger(rawTier) || rawTier < SHIP_SALVAGE_LIMITS.minTier || rawTier > SHIP_SALVAGE_LIMITS.maxTier) {
      return recordError('invalid_part_tier');
    }

    const mass = part.mass === undefined ? 500 : part.mass;
    if (!isPositiveFinite(mass) || mass > SHIP_SALVAGE_LIMITS.maxMass) {
      return recordError('invalid_part_mass');
    }

    let condition = 1;
    if (part.condition !== undefined) {
      if (!isNonNegativeFinite(part.condition) || part.condition > 1) {
        return recordError('invalid_part_condition');
      }
      condition = part.condition;
    } else if (part.hitPoints !== undefined || part.maxHitPoints !== undefined) {
      if (!isNonNegativeFinite(part.hitPoints) || !isPositiveFinite(part.maxHitPoints)) {
        return recordError('invalid_part_condition');
      }
      if (part.maxHitPoints > SHIP_SALVAGE_LIMITS.maxHitPoints || part.hitPoints > part.maxHitPoints) {
        return recordError('invalid_part_condition');
      }
      condition = part.hitPoints / part.maxHitPoints;
    }

    const efficiency = part.efficiency === undefined ? 1 : part.efficiency;
    if (
      !isPositiveFinite(efficiency)
      || efficiency < SHIP_SALVAGE_LIMITS.minEfficiency
      || efficiency > SHIP_SALVAGE_LIMITS.maxEfficiency
    ) {
      return recordError('invalid_part_efficiency');
    }

    const defaultName = `${SHIP_PART_TIERS[rawTier].label} ${SHIP_PART_CATALOG[rawKind].label}`;
    const name = sanitizeText(part.name, SHIP_SALVAGE_LIMITS.maxLabelLength) || defaultName;
    const shipWireTag = part.shipWireTag === undefined
      ? SHIP_WIRE_TAG
      : (part.shipWireTag === SHIP_WIRE_TAG ? SHIP_WIRE_TAG : null);
    if (!shipWireTag) {
      return recordError('invalid_ship_tag');
    }

    const record = {
      id,
      name,
      kind: rawKind,
      tier: rawTier,
      mass,
      condition,
      efficiency,
      shipWireTag,
      queuedAtMs: currentTimeMs(),
    };
    queue.set(id, record);
    stats.partsQueued += 1;
    lastError = null;
    const view = serializePart(record);
    emit();
    return deepFreeze({ ok: true, part: view });
  }

  function removePart(id) {
    if (!isValidSafeKey(id)) {
      return recordError('invalid_part_id');
    }
    if (!queue.has(id)) {
      return recordError('part_not_found');
    }
    queue.delete(id);
    stats.partsRemoved += 1;
    lastError = null;
    emit();
    return deepFreeze({ ok: true, id, removed: true });
  }

  function estimateYield(id) {
    if (!isValidSafeKey(id)) {
      return deepFreeze({ ok: false, error: 'invalid_part_id', estimate: null });
    }
    const part = queue.get(id);
    if (!part) {
      return deepFreeze({ ok: false, error: 'part_not_found', estimate: null });
    }
    return deepFreeze({ ok: true, estimate: computePartYield(part) });
  }

  function salvagePart(id) {
    if (!isValidSafeKey(id)) {
      return recordError('invalid_part_id');
    }
    const part = queue.get(id);
    if (!part) {
      return recordError('part_not_found');
    }
    const yieldInfo = computePartYield(part);
    const currentScrap = sumScrapByType(scrapByType);
    if (currentScrap + yieldInfo.scrapUnits > SHIP_SALVAGE_LIMITS.maxScrapBalance) {
      return recordError('scrap_cap_exceeded');
    }

    queue.delete(id);
    scrapByType.alloy += yieldInfo.breakdown.alloy;
    scrapByType.electronics += yieldInfo.breakdown.electronics;
    scrapByType.hull_plate += yieldInfo.breakdown.hull_plate;
    const newScrapBalance = sumScrapByType(scrapByType);

    stats.partsSalvaged += 1;
    stats.totalScrapYielded += yieldInfo.scrapUnits;
    lastError = null;
    appendLedger({
      kind: 'salvage',
      refId: part.id,
      label: part.name,
      scrapDelta: yieldInfo.scrapUnits,
      creditDelta: 0,
      balanceAfter: credits,
      scrapBalanceAfter: newScrapBalance,
      timestampMs: currentTimeMs(),
    });
    emit();
    return deepFreeze({
      ok: true,
      id: part.id,
      yield: yieldInfo,
      scrapBalance: newScrapBalance,
      credits,
    });
  }

  function sellScrap(qty, unitPrice) {
    if (!isPositiveSafeInt(qty)) {
      return recordError('invalid_quantity');
    }
    if (!isPositiveFinite(unitPrice) || unitPrice > SHIP_SALVAGE_LIMITS.maxUnitPrice) {
      return recordError('invalid_unit_price');
    }
    const currentScrap = sumScrapByType(scrapByType);
    if (qty > currentScrap) {
      return recordError('insufficient_scrap');
    }
    const totalCredits = Math.floor(qty * unitPrice);
    if (!Number.isSafeInteger(totalCredits) || totalCredits <= 0) {
      return recordError('invalid_sale_total');
    }
    if (credits + totalCredits > SHIP_SALVAGE_LIMITS.maxCredits) {
      return recordError('credit_cap_exceeded');
    }

    let remaining = qty;
    const soldByType = { alloy: 0, electronics: 0, hull_plate: 0 };
    for (let i = 0; i < SCRAP_TYPES.length && remaining > 0; i += 1) {
      const key = SCRAP_TYPES[i];
      const take = Math.min(scrapByType[key], remaining);
      scrapByType[key] -= take;
      soldByType[key] = take;
      remaining -= take;
    }

    credits += totalCredits;
    const newScrapBalance = sumScrapByType(scrapByType);
    stats.totalScrapSold += qty;
    stats.totalSaleCredits += totalCredits;
    lastError = null;

    appendLedger({
      kind: 'scrap_sale',
      refId: `sale_${ledgerSeq + 1}`,
      label: `Sold ${qty} scrap @ ${unitPrice} cr`,
      qty,
      unitPrice,
      scrapDelta: -qty,
      creditDelta: totalCredits,
      balanceAfter: credits,
      scrapBalanceAfter: newScrapBalance,
      timestampMs: currentTimeMs(),
    });
    emit();
    return deepFreeze({
      ok: true,
      qty,
      unitPrice,
      totalCredits,
      soldByType,
      scrapBalance: newScrapBalance,
      credits,
    });
  }

  function insureShip(shipId, fee, policyOpts = {}) {
    if (!isValidSafeKey(shipId)) {
      return recordError('invalid_ship_id');
    }
    if (!isPositiveSafeInt(fee) || fee > SHIP_SALVAGE_LIMITS.maxFee) {
      return recordError('invalid_insurance_fee');
    }
    if (credits < fee) {
      return recordError('insufficient_credits');
    }
    if (!policies.has(shipId) && policies.size >= maxPolicies) {
      return recordError('policy_cap_exceeded');
    }

    const optsObj = isPlainObject(policyOpts) && !hasForbiddenOwnKey(policyOpts) ? policyOpts : {};
    const ts = optsObj.nowMs !== undefined ? optsObj.nowMs : currentTimeMs();
    if (!isNonNegativeFinite(ts)) {
      return recordError('invalid_timestamp');
    }
    if (ts > nowMs) {
      nowMs = ts;
    }

    const maxCoverageValue = Math.min(
      SHIP_SALVAGE_LIMITS.maxCredits,
      Math.max(fee, Math.floor(fee * coverageMultiplier)),
    );
    let coverageValue = maxCoverageValue;
    if (optsObj.coverageValue !== undefined) {
      if (!isPositiveSafeInt(optsObj.coverageValue) || optsObj.coverageValue > maxCoverageValue) {
        return recordError('invalid_coverage_value');
      }
      coverageValue = optsObj.coverageValue;
    }

    const existing = policies.get(shipId);
    let cooldownMs = defaultClaimCooldownMs;
    if (optsObj.cooldownMs !== undefined) {
      if (!isNonNegativeFinite(optsObj.cooldownMs)) {
        return recordError('invalid_cooldown');
      }
      const requestedCooldownMs = Math.trunc(optsObj.cooldownMs);
      if (!Number.isSafeInteger(requestedCooldownMs) || requestedCooldownMs < defaultClaimCooldownMs) {
        return recordError('invalid_cooldown');
      }
      cooldownMs = requestedCooldownMs;
    }
    if (existing && existing.active && (existing.expiresAtMs === null || ts < existing.expiresAtMs)) {
      cooldownMs = Math.max(cooldownMs, existing.cooldownMs);
    }

    let expiresAtMs = null;
    if (optsObj.durationMs !== undefined) {
      if (!isPositiveFinite(optsObj.durationMs)) {
        return recordError('invalid_duration');
      }
      expiresAtMs = ts + Math.trunc(optsObj.durationMs);
      if (!Number.isFinite(expiresAtMs)) {
        return recordError('invalid_duration');
      }
    }

    const shipName = sanitizeText(optsObj.shipName, SHIP_SALVAGE_LIMITS.maxLabelLength)
      || existing?.shipName
      || `Ship ${shipId}`;

    credits -= fee;
    stats.totalPremiumsPaid += fee;
    lastError = null;

    // Preserve prior claim cooldown/count on renewal so re-insuring cannot bypass cooldown.
    const record = {
      shipId,
      shipName,
      shipWireTag: SHIP_WIRE_TAG,
      fee,
      coverageValue,
      cooldownMs,
      purchasedAtMs: ts,
      expiresAtMs,
      lastClaimAtMs: existing ? existing.lastClaimAtMs : null,
      nextClaimAtMs: existing ? existing.nextClaimAtMs : null,
      claimsCount: existing ? existing.claimsCount : 0,
      active: true,
    };
    policies.set(shipId, record);

    const scrapBalance = sumScrapByType(scrapByType);
    appendLedger({
      kind: 'insurance_premium',
      refId: shipId,
      label: shipName,
      scrapDelta: 0,
      creditDelta: -fee,
      balanceAfter: credits,
      scrapBalanceAfter: scrapBalance,
      timestampMs: ts,
    });
    emit();
    return deepFreeze({
      ok: true,
      policy: serializePolicy(record, ts),
      credits,
    });
  }

  function claimLoss(shipId, explicitNowMs) {
    if (!isValidSafeKey(shipId)) {
      return recordError('invalid_ship_id');
    }
    const ts = explicitNowMs === undefined ? currentTimeMs() : explicitNowMs;
    if (!isNonNegativeFinite(ts)) {
      return recordError('invalid_timestamp');
    }
    const policy = policies.get(shipId);
    if (!policy) {
      return recordError('policy_not_found');
    }
    if (ts < policy.purchasedAtMs || (policy.lastClaimAtMs !== null && ts < policy.lastClaimAtMs)) {
      return recordError('clock_regression');
    }
    if (ts > nowMs) {
      nowMs = ts;
    }

    if (!policy.active || (policy.expiresAtMs !== null && ts >= policy.expiresAtMs)) {
      policy.active = false;
      return recordError('policy_expired');
    }
    if (policy.nextClaimAtMs !== null && ts < policy.nextClaimAtMs) {
      const cooldownRemainingMs = policy.nextClaimAtMs - ts;
      lastError = 'claim_on_cooldown';
      stats.rejectedOps += 1;
      return deepFreeze({
        ok: false,
        error: 'claim_on_cooldown',
        shipId,
        cooldownRemainingMs,
        nextClaimAtMs: policy.nextClaimAtMs,
      });
    }
    if (credits + policy.coverageValue > SHIP_SALVAGE_LIMITS.maxCredits) {
      return recordError('credit_cap_exceeded');
    }

    const maxAllowedPayout = Math.min(
      SHIP_SALVAGE_LIMITS.maxCredits,
      Math.max(policy.fee, Math.floor(policy.fee * coverageMultiplier)),
    );
    const payout = Math.min(policy.coverageValue, maxAllowedPayout);
    const effectiveCooldownMs = Math.max(defaultClaimCooldownMs, policy.cooldownMs);
    if (!Number.isSafeInteger(credits + payout) || credits + payout > SHIP_SALVAGE_LIMITS.maxCredits) {
      return recordError('credit_cap_exceeded');
    }

    credits += payout;
    policy.lastClaimAtMs = ts;
    policy.nextClaimAtMs = ts + effectiveCooldownMs;
    policy.claimsCount += 1;

    stats.totalClaimsPaid += 1;
    stats.totalClaimPayouts += payout;
    lastError = null;

    const scrapBalance = sumScrapByType(scrapByType);
    appendLedger({
      kind: 'insurance_claim',
      refId: shipId,
      label: policy.shipName,
      scrapDelta: 0,
      creditDelta: payout,
      balanceAfter: credits,
      scrapBalanceAfter: scrapBalance,
      timestampMs: ts,
    });
    emit();
    return deepFreeze({
      ok: true,
      shipId,
      payout,
      credits,
      claimsCount: policy.claimsCount,
      cooldownMs: effectiveCooldownMs,
      nextClaimAtMs: policy.nextClaimAtMs,
    });
  }

  function tick(explicitNowMs) {
    if (!isNonNegativeFinite(explicitNowMs)) {
      return deepFreeze({ ok: false, error: 'invalid_timestamp', nowMs });
    }
    if (explicitNowMs < nowMs) {
      return deepFreeze({ ok: false, error: 'clock_regression', nowMs });
    }
    const prevNowMs = nowMs;
    nowMs = explicitNowMs;

    let changed = false;
    let expiredPolicies = 0;
    let readyPolicies = 0;
    let coolingPolicies = 0;

    for (const policy of policies.values()) {
      if (policy.active && policy.expiresAtMs !== null && nowMs >= policy.expiresAtMs) {
        policy.active = false;
        changed = true;
      }
      if (!policy.active) {
        expiredPolicies += 1;
        continue;
      }
      if (policy.nextClaimAtMs !== null && nowMs < policy.nextClaimAtMs) {
        coolingPolicies += 1;
      } else {
        readyPolicies += 1;
        if (policy.nextClaimAtMs !== null && prevNowMs < policy.nextClaimAtMs && nowMs >= policy.nextClaimAtMs) {
          changed = true;
        }
      }
    }

    if (changed) {
      emit();
    }
    return deepFreeze({
      ok: true,
      nowMs,
      expiredPolicies,
      readyPolicies,
      coolingPolicies,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      recordError('subscriber_cap_reached');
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
    queue.clear();
    policies.clear();
    ledger.length = 0;
    nowMs = initialNowMs;
    credits = initialCredits;
    scrapByType = {
      alloy: initialScrap,
      electronics: 0,
      hull_plate: 0,
    };
    partSeq = 0;
    ledgerSeq = 0;
    lastError = null;
    stats = createEmptyStats();
    emit();
    return buildSnapshot();
  }

  return Object.freeze({
    queuePart,
    removePart,
    estimateYield,
    salvagePart,
    sellScrap,
    insureShip,
    claimLoss,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

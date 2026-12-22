// Live Smuggler Contraband Cargo, Inspection Risk & Heat Decay Planner runtime.
// Pure, zero-host-path ESM (browser/Node-safe, zero Node-only APIs, no DOM globals).
// Reuses ui-mediators.js (SAFE_KEY_RE, HudCooldownTracker) and lib/parity/index.js.
// Aligned with live-smuggler-slicing.js heat scale (0..100) and inspection flag threshold (70).

import {
  SAFE_KEY_RE,
  HudCooldownTracker,
} from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  UI_MEDIATOR_MODEL_NAMES,
  getParityWireOwner,
} from './index.js';

export const CONTRABAND_CATEGORIES = Object.freeze([
  'spice',
  'illegal_weapons',
  'restricted_datadiscs',
  'black_market_stims',
  'forged_permits',
]);

export const CONTRABAND_FACTIONS = Object.freeze([
  'imperial',
  'rebel',
  'neutral',
]);

export const INSPECTION_OUTCOMES = Object.freeze({
  CLEAR: 'clear',
  EVADED: 'evaded',
  FLAGGED: 'flagged',
  SEIZED: 'seized',
});

export const SLICER_RANKS = Object.freeze([
  Object.freeze({
    rank: 0,
    label: 'Novice',
    riskReductionPct: 0,
    heatScale: 1.0,
    bribeCooldownScale: 1.0,
  }),
  Object.freeze({
    rank: 1,
    label: 'Street Tech',
    riskReductionPct: 6,
    heatScale: 0.9,
    bribeCooldownScale: 0.92,
  }),
  Object.freeze({
    rank: 2,
    label: 'Underworld Slicer',
    riskReductionPct: 12,
    heatScale: 0.8,
    bribeCooldownScale: 0.84,
  }),
  Object.freeze({
    rank: 3,
    label: 'Master Slicer',
    riskReductionPct: 18,
    heatScale: 0.7,
    bribeCooldownScale: 0.76,
  }),
  Object.freeze({
    rank: 4,
    label: 'Syndicate Ghost',
    riskReductionPct: 24,
    heatScale: 0.6,
    bribeCooldownScale: 0.68,
  }),
]);

export const CONTRABAND_CATALOG = Object.freeze([
  Object.freeze({
    id: 'spice_glitterstim',
    category: 'spice',
    label: 'Glitterstim Spice',
    weight: 4,
    baseCost: 1200,
    basePayout: 2100,
    riskRating: 3,
    heatPerUnit: 6,
    penaltyRate: 0.35,
  }),
  Object.freeze({
    id: 'spice_ryll',
    category: 'spice',
    label: 'Ryll Kor Crate',
    weight: 6,
    baseCost: 1800,
    basePayout: 3100,
    riskRating: 4,
    heatPerUnit: 8,
    penaltyRate: 0.4,
  }),
  Object.freeze({
    id: 'illegal_weapons',
    category: 'illegal_weapons',
    label: 'Unregistered Blaster Rifles',
    weight: 12,
    baseCost: 3200,
    basePayout: 5500,
    riskRating: 5,
    heatPerUnit: 11,
    penaltyRate: 0.5,
  }),
  Object.freeze({
    id: 'restricted_datadiscs',
    category: 'restricted_datadiscs',
    label: 'Restricted Datadiscs',
    weight: 2,
    baseCost: 1500,
    basePayout: 2750,
    riskRating: 4,
    heatPerUnit: 9,
    penaltyRate: 0.45,
  }),
  Object.freeze({
    id: 'black_market_stims',
    category: 'black_market_stims',
    label: 'Black-Market Stims',
    weight: 3,
    baseCost: 900,
    basePayout: 1650,
    riskRating: 2,
    heatPerUnit: 4,
    penaltyRate: 0.25,
  }),
  Object.freeze({
    id: 'forged_permits',
    category: 'forged_permits',
    label: 'Forged Starport Permits',
    weight: 1,
    baseCost: 1100,
    basePayout: 2050,
    riskRating: 3,
    heatPerUnit: 5,
    penaltyRate: 0.3,
  }),
]);

export const CONTRABAND_ROUTE_CATALOG = Object.freeze([
  Object.freeze({
    id: 'tatooine_corellia',
    label: 'Mos Eisley -> Coronet',
    originPlanet: 'Tatooine',
    originStarport: 'Mos Eisley',
    destinationPlanet: 'Corellia',
    destinationStarport: 'Coronet',
    faction: 'imperial',
    checkpoints: 2,
    inspectionRiskPct: 28,
    payoutMultiplier: 1.15,
    fuelCost: 450,
    heatDecayMod: 1.0,
    distanceLy: 42,
  }),
  Object.freeze({
    id: 'corellia_naboo',
    label: 'Coronet -> Theed',
    originPlanet: 'Corellia',
    originStarport: 'Coronet',
    destinationPlanet: 'Naboo',
    destinationStarport: 'Theed',
    faction: 'imperial',
    checkpoints: 3,
    inspectionRiskPct: 36,
    payoutMultiplier: 1.25,
    fuelCost: 600,
    heatDecayMod: 0.9,
    distanceLy: 58,
  }),
  Object.freeze({
    id: 'naboo_lok',
    label: "Moenia -> Nym's Stronghold",
    originPlanet: 'Naboo',
    originStarport: 'Moenia',
    destinationPlanet: 'Lok',
    destinationStarport: "Nym's Stronghold",
    faction: 'neutral',
    checkpoints: 1,
    inspectionRiskPct: 18,
    payoutMultiplier: 1.05,
    fuelCost: 500,
    heatDecayMod: 1.2,
    distanceLy: 34,
  }),
  Object.freeze({
    id: 'lok_dantooine',
    label: "Nym's Stronghold -> Mining Outpost",
    originPlanet: 'Lok',
    originStarport: "Nym's Stronghold",
    destinationPlanet: 'Dantooine',
    destinationStarport: 'Mining Outpost',
    faction: 'rebel',
    checkpoints: 2,
    inspectionRiskPct: 24,
    payoutMultiplier: 1.2,
    fuelCost: 750,
    heatDecayMod: 1.1,
    distanceLy: 71,
  }),
  Object.freeze({
    id: 'tatooine_talus',
    label: 'Bestine -> Dearic',
    originPlanet: 'Tatooine',
    originStarport: 'Bestine',
    destinationPlanet: 'Talus',
    destinationStarport: 'Dearic',
    faction: 'imperial',
    checkpoints: 3,
    inspectionRiskPct: 42,
    payoutMultiplier: 1.38,
    fuelCost: 800,
    heatDecayMod: 0.85,
    distanceLy: 64,
  }),
  Object.freeze({
    id: 'corellia_dathomir',
    label: 'Tyrena -> Trade Outpost',
    originPlanet: 'Corellia',
    originStarport: 'Tyrena',
    destinationPlanet: 'Dathomir',
    destinationStarport: 'Trade Outpost',
    faction: 'imperial',
    checkpoints: 4,
    inspectionRiskPct: 55,
    payoutMultiplier: 1.65,
    fuelCost: 1100,
    heatDecayMod: 0.75,
    distanceLy: 88,
  }),
  Object.freeze({
    id: 'rori_endor',
    label: 'Restuss -> Smuggler Outpost',
    originPlanet: 'Rori',
    originStarport: 'Restuss',
    destinationPlanet: 'Endor',
    destinationStarport: 'Smuggler Outpost',
    faction: 'rebel',
    checkpoints: 3,
    inspectionRiskPct: 48,
    payoutMultiplier: 1.5,
    fuelCost: 950,
    heatDecayMod: 0.9,
    distanceLy: 79,
  }),
  Object.freeze({
    id: 'talus_yavin4',
    label: 'Nashal -> Labor Outpost',
    originPlanet: 'Talus',
    originStarport: 'Nashal',
    destinationPlanet: 'Yavin 4',
    destinationStarport: 'Labor Outpost',
    faction: 'neutral',
    checkpoints: 2,
    inspectionRiskPct: 33,
    payoutMultiplier: 1.32,
    fuelCost: 700,
    heatDecayMod: 1.05,
    distanceLy: 62,
  }),
]);

export const SMUGGLER_ROUTE_LIMITS = Object.freeze({
  maxBayWeight: 50,
  maxBaySlots: 6,
  maxUnitsPerCargo: 20,
  maxHeat: 100,
  heatElevatedThreshold: 35,
  heatFlagThreshold: 70,
  heatDecayPerSecIdle: 1.5,
  heatDecayPerSecFlagged: 0.5,
  bribeDurationMs: 30_000,
  bribeCooldownMs: 45_000,
  bribeRiskReductionPct: 22,
  bribeCostCredits: 600,
  bribeHeatRelief: 8,
  slicerCooldownMs: 60_000,
  minSlicerRank: 0,
  maxSlicerRank: 4,
  finePerHeatPoint: 15,
  maxRiskContributionFromCargo: 35,
  minEffectiveRiskPct: 2,
  maxEffectiveRiskPct: 98,
  maxLedgerEntries: 32,
  maxWarnings: 32,
  maxSubscribers: 64,
  maxStringLength: 128,
});

const MAX_LIMIT_CAPS = Object.freeze({
  maxBayWeight: 500,
  maxBaySlots: 32,
  maxUnitsPerCargo: 200,
  maxLedgerEntries: 128,
  maxWarnings: 128,
  maxSubscribers: 256,
  maxStringLength: 512,
  maxHeat: 100,
});

const ROUTE_WIRE_FILTER = Object.freeze([
  'BeginTradeMessage',
  'ClientOpenContainerMessage',
  'EnterTicketPurchaseModeMessage',
  'FactionResponseMessage',
  'PlanetTravelPointListRequest',
  'PlanetTravelPointListResponse',
  'SuiCreatePageMessage',
  'SuiEventNotification',
  'TradeCompleteMessage',
]);

export const SMUGGLER_ROUTE_WIRE_MESSAGES = Object.freeze(
  PARITY_WIRE_MESSAGE_NAMES
    .filter((name) => ROUTE_WIRE_FILTER.includes(name))
    .map((name) => Object.freeze({
      name,
      owner: getParityWireOwner(name) ?? 'unknown',
    })),
);

const ROUTE_MEDIATOR_FILTER = Object.freeze([
  'HudCooldownTracker',
  'InventoryActionBuilder',
  'MissionBrowserModel',
  'PlanetMapModel',
  'GcwStatusModel',
  'TicketTravelModel',
]);

export const SMUGGLER_ROUTE_MEDIATOR_MODELS = Object.freeze(
  UI_MEDIATOR_MODEL_NAMES.filter((name) => ROUTE_MEDIATOR_FILTER.includes(name)),
);

const CARGO_BY_ID = new Map(CONTRABAND_CATALOG.map((item) => [item.id, item]));
const ROUTE_BY_ID = new Map(CONTRABAND_ROUTE_CATALOG.map((route) => [route.id, route]));
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const COOLDOWN_GROUP_BRIBE = 'smuggler_bribe';
const COOLDOWN_GROUP_SLICER = 'smuggler_slicer';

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

function round1(value) {
  return Math.round(value * 10) / 10;
}

function round2(value) {
  return Math.round(value * 100) / 100;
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

function getSlicerSpec(rank) {
  const idx = clampInt(rank, 0, SMUGGLER_ROUTE_LIMITS.minSlicerRank, SMUGGLER_ROUTE_LIMITS.maxSlicerRank);
  return SLICER_RANKS[idx];
}

function computeHeatLevel(value, flagThreshold = SMUGGLER_ROUTE_LIMITS.heatFlagThreshold) {
  if (value >= flagThreshold) return 'critical';
  if (value >= SMUGGLER_ROUTE_LIMITS.heatElevatedThreshold) return 'elevated';
  return 'low';
}

function computeDecayedHeat(currentHeat, elapsedMs, decayMod, limits) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || currentHeat <= 0) {
    return clamp(round1(currentHeat), 0, limits.maxHeat);
  }
  const baseRate = currentHeat >= limits.heatFlagThreshold
    ? SMUGGLER_ROUTE_LIMITS.heatDecayPerSecFlagged
    : SMUGGLER_ROUTE_LIMITS.heatDecayPerSecIdle;
  const effectiveRate = baseRate * (isFiniteNumber(decayMod) && decayMod > 0 ? decayMod : 1);
  return clamp(round1(currentHeat - (elapsedMs / 1000) * effectiveRate), 0, limits.maxHeat);
}

export function computeEffectiveInspectionRisk({
  route,
  cargoEntries = [],
  heat = 0,
  bribeActive = false,
  slicerRank = 0,
}) {
  const baseRisk = route && isFiniteNumber(route.inspectionRiskPct) ? route.inspectionRiskPct : 0;
  let cargoRiskRaw = 0;
  for (let i = 0; i < cargoEntries.length; i += 1) {
    const entry = cargoEntries[i];
    const spec = CARGO_BY_ID.get(entry.cargoId);
    if (!spec) continue;
    cargoRiskRaw += spec.riskRating * entry.quantity * 1.5;
  }
  const cargoRisk = Math.min(cargoRiskRaw, SMUGGLER_ROUTE_LIMITS.maxRiskContributionFromCargo);
  const heatRisk = clamp(heat, 0, SMUGGLER_ROUTE_LIMITS.maxHeat) * 0.35;
  const bribeReduction = bribeActive ? SMUGGLER_ROUTE_LIMITS.bribeRiskReductionPct : 0;
  const slicerReduction = getSlicerSpec(slicerRank).riskReductionPct;
  const total = baseRisk + cargoRisk + heatRisk - bribeReduction - slicerReduction;
  return round1(clamp(
    total,
    SMUGGLER_ROUTE_LIMITS.minEffectiveRiskPct,
    SMUGGLER_ROUTE_LIMITS.maxEffectiveRiskPct,
  ));
}

export function computeDeterministicScanScore({
  seed = 'swg-source-routes',
  scanSeq = 0,
  routeId = '',
  cargoSignature = '',
  nowMs = 0,
  checkpointLabel = '',
}) {
  const material = `${String(seed)}|scan:${scanSeq}|route:${routeId}|cargo:${cargoSignature}|t:${nowMs}|cp:${checkpointLabel}`;
  const hash = fnv1a32(material);
  return Object.freeze({
    hash,
    roll: hash % 100,
  });
}

export function computeRouteEconomics({
  cargoEntries = [],
  route = null,
  heat = 0,
  bribeActive = false,
  bribeCost = 0,
  slicerRank = 0,
  accruedFines = 0,
  seizureRatePct = 0,
  fixedSeizureLoss = null,
}) {
  let cargoWeight = 0;
  let cargoUnits = 0;
  let cargoCost = 0;
  let basePayoutTotal = 0;
  let weightedPenaltyNumerator = 0;
  let estimatedHeatGain = 0;

  for (let i = 0; i < cargoEntries.length; i += 1) {
    const entry = cargoEntries[i];
    const spec = CARGO_BY_ID.get(entry.cargoId);
    if (!spec || !isFiniteNumber(entry.quantity) || entry.quantity <= 0) continue;
    const qty = entry.quantity;
    const linePayout = spec.basePayout * qty;
    cargoWeight += spec.weight * qty;
    cargoUnits += qty;
    cargoCost += spec.baseCost * qty;
    basePayoutTotal += linePayout;
    weightedPenaltyNumerator += linePayout * spec.penaltyRate;
    estimatedHeatGain += spec.heatPerUnit * qty;
  }

  const payoutMult = route && isFiniteNumber(route.payoutMultiplier) ? route.payoutMultiplier : 1;
  const fuelCost = cargoUnits > 0 && route && isFiniteNumber(route.fuelCost) ? route.fuelCost : 0;
  const grossPayout = Math.round(basePayoutTotal * payoutMult);
  const safeBribeCost = isFiniteNumber(bribeCost) && bribeCost > 0 ? Math.round(bribeCost) : 0;
  const safeFines = isFiniteNumber(accruedFines) && accruedFines > 0 ? Math.round(accruedFines) : 0;
  const seizureLoss = isFiniteNumber(fixedSeizureLoss) && fixedSeizureLoss >= 0
    ? Math.round(fixedSeizureLoss)
    : Math.round(grossPayout * clamp(seizureRatePct, 0, 1));
  const totalDeductions = cargoCost + fuelCost + safeBribeCost + safeFines + seizureLoss;
  const netProfit = cargoUnits > 0 ? Math.round(grossPayout - totalDeductions) : -safeBribeCost - safeFines;

  const effectiveRiskPct = computeEffectiveInspectionRisk({
    route,
    cargoEntries,
    heat,
    bribeActive,
    slicerRank,
  });

  const weightedPenaltyRate = basePayoutTotal > 0 ? weightedPenaltyNumerator / basePayoutTotal : 0;
  const detectionProb = effectiveRiskPct / 100;
  const expectedFineOnDetect = Math.round(clamp(heat, 0, 100) * SMUGGLER_ROUTE_LIMITS.finePerHeatPoint);
  const successProfit = cargoUnits > 0
    ? grossPayout - cargoCost - fuelCost - safeBribeCost - safeFines
    : -safeBribeCost - safeFines;
  const detectedProfit = cargoUnits > 0
    ? grossPayout * (1 - weightedPenaltyRate) - cargoCost - fuelCost - safeBribeCost - safeFines - expectedFineOnDetect
    : -safeBribeCost - safeFines;
  const riskAdjustedEv = cargoUnits > 0
    ? round2((1 - detectionProb) * successProfit + detectionProb * detectedProfit)
    : round2(-safeBribeCost - safeFines);

  const slicerSpec = getSlicerSpec(slicerRank);
  const bribeHeatScale = bribeActive ? 0.75 : 1.0;
  const projectedDeliveryHeat = round1(estimatedHeatGain * slicerSpec.heatScale * bribeHeatScale);

  return Object.freeze({
    cargoWeight: round1(cargoWeight),
    cargoUnits,
    cargoCost,
    fuelCost,
    bribeCost: safeBribeCost,
    finesPaid: safeFines,
    seizureLoss,
    grossPayout,
    netProfit,
    effectiveRiskPct,
    weightedPenaltyRate: round2(weightedPenaltyRate),
    expectedFineOnDetect,
    riskAdjustedEv,
    projectedDeliveryHeat,
  });
}

function buildLimits(opts) {
  return Object.freeze({
    maxBayWeight: clampInt(opts.maxBayWeight, SMUGGLER_ROUTE_LIMITS.maxBayWeight, 1, MAX_LIMIT_CAPS.maxBayWeight),
    maxBaySlots: clampInt(opts.maxBaySlots, SMUGGLER_ROUTE_LIMITS.maxBaySlots, 1, MAX_LIMIT_CAPS.maxBaySlots),
    maxUnitsPerCargo: clampInt(opts.maxUnitsPerCargo, SMUGGLER_ROUTE_LIMITS.maxUnitsPerCargo, 1, MAX_LIMIT_CAPS.maxUnitsPerCargo),
    maxHeat: SMUGGLER_ROUTE_LIMITS.maxHeat,
    heatElevatedThreshold: SMUGGLER_ROUTE_LIMITS.heatElevatedThreshold,
    heatFlagThreshold: SMUGGLER_ROUTE_LIMITS.heatFlagThreshold,
    bribeDurationMs: isFiniteNumber(opts.bribeDurationMs) && opts.bribeDurationMs >= 0
      ? Math.round(opts.bribeDurationMs)
      : SMUGGLER_ROUTE_LIMITS.bribeDurationMs,
    bribeCooldownMs: isFiniteNumber(opts.bribeCooldownMs) && opts.bribeCooldownMs >= 0
      ? Math.round(opts.bribeCooldownMs)
      : SMUGGLER_ROUTE_LIMITS.bribeCooldownMs,
    bribeCostCredits: isFiniteNumber(opts.bribeCostCredits) && opts.bribeCostCredits >= 0
      ? Math.round(opts.bribeCostCredits)
      : SMUGGLER_ROUTE_LIMITS.bribeCostCredits,
    slicerCooldownMs: isFiniteNumber(opts.slicerCooldownMs) && opts.slicerCooldownMs >= 0
      ? Math.round(opts.slicerCooldownMs)
      : SMUGGLER_ROUTE_LIMITS.slicerCooldownMs,
    maxLedgerEntries: clampInt(opts.maxLedgerEntries, SMUGGLER_ROUTE_LIMITS.maxLedgerEntries, 1, MAX_LIMIT_CAPS.maxLedgerEntries),
    maxWarnings: clampInt(opts.maxWarnings, SMUGGLER_ROUTE_LIMITS.maxWarnings, 1, MAX_LIMIT_CAPS.maxWarnings),
    maxSubscribers: clampInt(opts.maxSubscribers, SMUGGLER_ROUTE_LIMITS.maxSubscribers, 1, MAX_LIMIT_CAPS.maxSubscribers),
    maxStringLength: clampInt(opts.maxStringLength, SMUGGLER_ROUTE_LIMITS.maxStringLength, 16, MAX_LIMIT_CAPS.maxStringLength),
  });
}

export function createSmugglerContrabandRoutesRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};
  const limits = buildLimits(options);
  const seed = typeof options.seed === 'string' && options.seed.length > 0
    ? sanitizeLabel(options.seed, 64, 'swg-source-routes')
    : (isFiniteNumber(options.seed) ? String(options.seed) : 'swg-source-routes');
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;
  const initialSlicerRank = clampInt(
    options.slicerRank,
    0,
    SMUGGLER_ROUTE_LIMITS.minSlicerRank,
    SMUGGLER_ROUTE_LIMITS.maxSlicerRank,
  );
  const defaultRouteId = CONTRABAND_ROUTE_CATALOG[0].id;

  let lastNowMs = initialNowMs;
  let cargoBay = new Map(); // cargoId -> quantity
  let selectedRouteId = defaultRouteId;
  let heat = 0;
  let factionHeat = {
    imperial: 0,
    rebel: 0,
    neutral: 0,
  };
  let slicerRank = initialSlicerRank;
  let bribeActiveUntilMs = 0;
  let pendingBribeCost = 0;
  let pendingFines = 0;
  let pendingSeizureRatePct = 0;
  let pendingSeizureLoss = 0;
  let lastScan = null;
  let scanSeq = 0;
  let deliverySeq = 0;
  let ledger = [];
  let warnings = [];
  let stats = {
    deliveriesCompleted: 0,
    totalGrossPayout: 0,
    totalNetProfit: 0,
    totalFinesPaid: 0,
    totalBribesPaid: 0,
    totalBribesUsed: 0,
    totalScans: 0,
    totalClear: 0,
    totalEvaded: 0,
    totalFlagged: 0,
    totalSeized: 0,
  };
  const listeners = new Set();

  // Pass an explicit deterministic clock so HudCooldownTracker never falls back to wall-clock time.
  const cooldowns = new HudCooldownTracker({
    maxEntries: 16,
    clock: () => lastNowMs,
  });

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
    warnings.push({
      code: String(code),
      detail: sanitizeLabel(String(detail ?? ''), limits.maxStringLength, ''),
      atMs: isFiniteNumber(nowMs) ? nowMs : lastNowMs,
    });
    if (warnings.length > limits.maxWarnings) {
      warnings = warnings.slice(warnings.length - limits.maxWarnings);
    }
  }

  function pushLedger(entry) {
    ledger.push(entry);
    if (ledger.length > limits.maxLedgerEntries) {
      ledger = ledger.slice(ledger.length - limits.maxLedgerEntries);
    }
  }

  function getActiveRoute() {
    return ROUTE_BY_ID.get(selectedRouteId) ?? CONTRABAND_ROUTE_CATALOG[0];
  }

  function buildCargoEntries() {
    const out = [];
    for (const [cargoId, quantity] of cargoBay.entries()) {
      out.push({ cargoId, quantity });
    }
    return out;
  }

  function computeCargoSignature(entries) {
    return entries
      .map((e) => `${e.cargoId}:${e.quantity}`)
      .sort()
      .join(',');
  }

  function currentBayWeight() {
    let total = 0;
    for (const [cargoId, qty] of cargoBay.entries()) {
      const spec = CARGO_BY_ID.get(cargoId);
      if (spec) total += spec.weight * qty;
    }
    return round1(total);
  }

  function applyHeatDelta(delta, faction) {
    if (!isFiniteNumber(delta) || delta === 0) return;
    heat = clamp(round1(heat + delta), 0, limits.maxHeat);
    if (faction && Object.hasOwn(factionHeat, faction)) {
      factionHeat[faction] = clamp(round1(factionHeat[faction] + delta), 0, limits.maxHeat);
    }
  }

  function applyElapsed(targetNowMs) {
    let changed = false;
    if (targetNowMs > lastNowMs) {
      const elapsedMs = targetNowMs - lastNowMs;
      const route = getActiveRoute();
      const nextHeat = computeDecayedHeat(heat, elapsedMs, route.heatDecayMod, limits);
      if (nextHeat !== heat) {
        heat = nextHeat;
        changed = true;
      }
      for (let i = 0; i < CONTRABAND_FACTIONS.length; i += 1) {
        const fac = CONTRABAND_FACTIONS[i];
        const nextFacHeat = computeDecayedHeat(factionHeat[fac], elapsedMs, route.heatDecayMod, limits);
        if (nextFacHeat !== factionHeat[fac]) {
          factionHeat[fac] = nextFacHeat;
          changed = true;
        }
      }
      if (bribeActiveUntilMs > 0 && targetNowMs >= bribeActiveUntilMs) {
        bribeActiveUntilMs = 0;
        changed = true;
      }
      lastNowMs = targetNowMs;
      const pruned = cooldowns.prune(lastNowMs);
      if (pruned > 0) changed = true;
    }
    return changed;
  }

  function peekCooldownRemaining(group, evalNowMs) {
    if (evalNowMs === lastNowMs) {
      return Math.max(0, Math.round(cooldowns.getState(group, { now: lastNowMs }).remainingMs));
    }
    // Pure read without advancing HudCooldownTracker's internal monotonic clock.
    const currentRemaining = cooldowns.getState(group, { now: lastNowMs }).remainingMs;
    const elapsed = Math.max(0, evalNowMs - lastNowMs);
    return Math.max(0, Math.round(currentRemaining - elapsed));
  }

  function buildSnapshotInternal(evalNowMs) {
    const nowMs = isFiniteNumber(evalNowMs) && evalNowMs >= lastNowMs ? evalNowMs : lastNowMs;
    const elapsedMs = Math.max(0, nowMs - lastNowMs);
    const route = getActiveRoute();
    const viewHeat = computeDecayedHeat(heat, elapsedMs, route.heatDecayMod, limits);
    const viewFactionHeat = {
      imperial: computeDecayedHeat(factionHeat.imperial, elapsedMs, route.heatDecayMod, limits),
      rebel: computeDecayedHeat(factionHeat.rebel, elapsedMs, route.heatDecayMod, limits),
      neutral: computeDecayedHeat(factionHeat.neutral, elapsedMs, route.heatDecayMod, limits),
    };
    const bribeActive = bribeActiveUntilMs > 0 && nowMs < bribeActiveUntilMs;
    const bribeActiveRemainingMs = bribeActive ? Math.max(0, Math.round(bribeActiveUntilMs - nowMs)) : 0;
    const bribeCooldownRemainingMs = peekCooldownRemaining(COOLDOWN_GROUP_BRIBE, nowMs);
    const slicerCooldownRemainingMs = peekCooldownRemaining(COOLDOWN_GROUP_SLICER, nowMs);

    const cargoEntries = buildCargoEntries();
    const cargoItems = cargoEntries.map((entry) => {
      const spec = CARGO_BY_ID.get(entry.cargoId);
      return {
        cargoId: spec.id,
        category: spec.category,
        label: spec.label,
        quantity: entry.quantity,
        unitWeight: spec.weight,
        totalWeight: round1(spec.weight * entry.quantity),
        unitCost: spec.baseCost,
        unitPayout: spec.basePayout,
        riskRating: spec.riskRating,
        heatPerUnit: spec.heatPerUnit,
        penaltyRate: spec.penaltyRate,
      };
    });

    const economics = computeRouteEconomics({
      cargoEntries,
      route,
      heat: viewHeat,
      bribeActive,
      bribeCost: pendingBribeCost,
      slicerRank,
      accruedFines: pendingFines,
      seizureRatePct: pendingSeizureRatePct,
      fixedSeizureLoss: pendingSeizureLoss,
    });

    const slicerSpec = getSlicerSpec(slicerRank);

    const snapshot = {
      nowMs,
      selectedRouteId: route.id,
      route: { ...route },
      routes: CONTRABAND_ROUTE_CATALOG.map((r) => ({ ...r })),
      catalog: CONTRABAND_CATALOG.map((c) => ({ ...c })),
      cargo: cargoItems,
      bay: {
        usedWeight: economics.cargoWeight,
        maxWeight: limits.maxBayWeight,
        usedSlots: cargoItems.length,
        maxSlots: limits.maxBaySlots,
        totalUnits: economics.cargoUnits,
      },
      economics,
      heat: viewHeat,
      maxHeat: limits.maxHeat,
      heatLevel: computeHeatLevel(viewHeat, limits.heatFlagThreshold),
      factionHeat: viewFactionHeat,
      effectiveRiskPct: economics.effectiveRiskPct,
      bribe: {
        active: bribeActive,
        activeUntilMs: bribeActive ? bribeActiveUntilMs : 0,
        activeRemainingMs: bribeActiveRemainingMs,
        cooldownRemainingMs: bribeCooldownRemainingMs,
        ready: bribeCooldownRemainingMs === 0,
        costCredits: limits.bribeCostCredits,
        riskReductionPct: SMUGGLER_ROUTE_LIMITS.bribeRiskReductionPct,
      },
      slicer: {
        rank: slicerSpec.rank,
        label: slicerSpec.label,
        riskReductionPct: slicerSpec.riskReductionPct,
        heatScale: slicerSpec.heatScale,
        bribeCooldownScale: slicerSpec.bribeCooldownScale,
        cooldownRemainingMs: slicerCooldownRemainingMs,
        ready: slicerCooldownRemainingMs === 0,
      },
      pendingPenalties: {
        bribeCost: pendingBribeCost,
        fines: pendingFines,
        seizureRatePct: round2(pendingSeizureRatePct),
        seizureLoss: pendingSeizureLoss,
      },
      lastScan: lastScan ? { ...lastScan } : null,
      ledger: ledger.map((entry) => ({
        ...entry,
        items: entry.items.map((it) => ({ ...it })),
      })),
      stats: { ...stats },
      warnings: warnings.map((w) => ({ ...w })),
      limits: { ...limits },
      wireBacking: SMUGGLER_ROUTE_WIRE_MESSAGES.map((m) => ({ ...m })),
      mediatorModels: [...SMUGGLER_ROUTE_MEDIATOR_MODELS],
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

  function loadCargo(input, quantityOpt) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'loadCargo clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    let cargoId;
    let quantity;
    if (typeof input === 'string') {
      cargoId = input;
      quantity = quantityOpt === undefined ? 1 : quantityOpt;
    } else if (isPlainObject(input) && !hasForbiddenOwnKey(input)) {
      cargoId = input.cargoId !== undefined ? input.cargoId : input.id;
      quantity = input.quantity === undefined ? 1 : input.quantity;
    } else {
      addWarning('invalid_cargo_input', 'loadCargo requires cargo id or safe plain object', lastNowMs);
      return failResult('invalid_cargo_input');
    }

    if (!isSafeKey(cargoId)) {
      addWarning('invalid_cargo_id', String(cargoId ?? ''), lastNowMs);
      return failResult('invalid_cargo_id');
    }
    const spec = CARGO_BY_ID.get(cargoId);
    if (!spec) {
      addWarning('unknown_cargo', cargoId, lastNowMs);
      return failResult('unknown_cargo');
    }

    if (!isFiniteNumber(quantity) || !Number.isInteger(quantity) || quantity < 1) {
      addWarning('invalid_quantity', 'quantity must be a finite positive integer', lastNowMs);
      return failResult('invalid_quantity');
    }

    const existingQty = cargoBay.get(cargoId) ?? 0;
    const nextQty = existingQty + quantity;
    if (nextQty > limits.maxUnitsPerCargo) {
      return failResult('cargo_unit_cap_exceeded');
    }
    if (existingQty === 0 && cargoBay.size >= limits.maxBaySlots) {
      return failResult('bay_slots_full');
    }

    const nextWeight = round1(currentBayWeight() + spec.weight * quantity);
    if (nextWeight > limits.maxBayWeight) {
      return failResult('bay_weight_exceeded');
    }

    cargoBay.set(cargoId, nextQty);
    return okResult({ cargoId, quantity: nextQty });
  }

  function unloadCargo(input, quantityOpt) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'unloadCargo clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    let cargoId;
    let quantity;
    if (typeof input === 'string') {
      cargoId = input;
      quantity = quantityOpt;
    } else if (isPlainObject(input) && !hasForbiddenOwnKey(input)) {
      cargoId = input.cargoId !== undefined ? input.cargoId : input.id;
      quantity = input.quantity;
    } else {
      addWarning('invalid_cargo_input', 'unloadCargo requires cargo id or safe plain object', lastNowMs);
      return failResult('invalid_cargo_input');
    }

    if (!isSafeKey(cargoId)) {
      addWarning('invalid_cargo_id', String(cargoId ?? ''), lastNowMs);
      return failResult('invalid_cargo_id');
    }

    const existingQty = cargoBay.get(cargoId) ?? 0;
    if (existingQty <= 0) {
      return failResult('cargo_not_loaded');
    }

    let removeQty;
    if (quantity === undefined) {
      removeQty = existingQty;
    } else {
      if (!isFiniteNumber(quantity) || !Number.isInteger(quantity) || quantity < 1) {
        addWarning('invalid_quantity', 'unload quantity must be a finite positive integer', lastNowMs);
        return failResult('invalid_quantity');
      }
      removeQty = Math.min(existingQty, quantity);
    }

    const remaining = existingQty - removeQty;
    if (remaining <= 0) {
      cargoBay.delete(cargoId);
    } else {
      cargoBay.set(cargoId, remaining);
    }
    return okResult({ cargoId, unloaded: removeQty, remaining });
  }

  function selectRoute(routeId) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'selectRoute clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (!isSafeKey(routeId)) {
      addWarning('invalid_route_id', String(routeId ?? ''), lastNowMs);
      return failResult('invalid_route_id');
    }
    if (!ROUTE_BY_ID.has(routeId)) {
      addWarning('unknown_route', routeId, lastNowMs);
      return failResult('unknown_route');
    }

    selectedRouteId = routeId;
    return okResult({ routeId });
  }

  function setSlicerRank(rank) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'setSlicerRank clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (!isFiniteNumber(rank) || !Number.isInteger(rank)) {
      addWarning('invalid_slicer_rank', 'slicerRank must be a finite integer', lastNowMs);
      return failResult('invalid_slicer_rank');
    }
    if (rank < SMUGGLER_ROUTE_LIMITS.minSlicerRank || rank > SMUGGLER_ROUTE_LIMITS.maxSlicerRank) {
      addWarning('slicer_rank_out_of_range', `rank ${rank} out of bounds`, lastNowMs);
      return failResult('slicer_rank_out_of_range');
    }

    const cdState = cooldowns.getState(COOLDOWN_GROUP_SLICER, { now: lastNowMs });
    if (!cdState.ready) {
      return failResult('slicer_cooldown_active', {
        cooldownRemainingMs: Math.round(cdState.remainingMs),
      });
    }

    slicerRank = rank;
    if (limits.slicerCooldownMs > 0) {
      cooldowns.start(COOLDOWN_GROUP_SLICER, limits.slicerCooldownMs, { now: lastNowMs });
    }
    return okResult({
      slicerRank,
      cooldownMs: limits.slicerCooldownMs,
    });
  }

  function activateBribe() {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'activateBribe clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    const cdState = cooldowns.getState(COOLDOWN_GROUP_BRIBE, { now: lastNowMs });
    if (!cdState.ready) {
      return failResult('bribe_cooldown_active', {
        cooldownRemainingMs: Math.round(cdState.remainingMs),
      });
    }

    const slicerSpec = getSlicerSpec(slicerRank);
    const effectiveCooldownMs = Math.round(limits.bribeCooldownMs * slicerSpec.bribeCooldownScale);
    bribeActiveUntilMs = lastNowMs + limits.bribeDurationMs;
    if (effectiveCooldownMs > 0) {
      cooldowns.start(COOLDOWN_GROUP_BRIBE, effectiveCooldownMs, { now: lastNowMs });
    }

    const route = getActiveRoute();
    applyHeatDelta(-SMUGGLER_ROUTE_LIMITS.bribeHeatRelief, route.faction);
    pendingBribeCost += limits.bribeCostCredits;
    stats.totalBribesUsed += 1;

    return okResult({
      bribeCostCredits: limits.bribeCostCredits,
      activeUntilMs: bribeActiveUntilMs,
      cooldownMs: effectiveCooldownMs,
    });
  }

  function triggerScanCheck(checkpointLabelInput) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'triggerScanCheck clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    const route = getActiveRoute();
    const checkpointLabel = sanitizeLabel(
      checkpointLabelInput,
      limits.maxStringLength,
      `${route.destinationStarport} Checkpoint`,
    );

    const cargoEntries = buildCargoEntries();
    const bribeActive = bribeActiveUntilMs > 0 && lastNowMs < bribeActiveUntilMs;
    const effectiveRiskPct = computeEffectiveInspectionRisk({
      route,
      cargoEntries,
      heat,
      bribeActive,
      slicerRank,
    });

    scanSeq += 1;
    const { hash, roll } = computeDeterministicScanScore({
      seed,
      scanSeq,
      routeId: route.id,
      cargoSignature: computeCargoSignature(cargoEntries),
      nowMs: lastNowMs,
      checkpointLabel,
    });

    const slicerSpec = getSlicerSpec(slicerRank);
    let outcome;
    let heatDelta = 0;
    let fineApplied = 0;
    let seizureDeltaPct = 0;
    let seizureLossApplied = 0;

    if (roll >= effectiveRiskPct) {
      if (roll >= effectiveRiskPct + 15) {
        outcome = INSPECTION_OUTCOMES.CLEAR;
        stats.totalClear += 1;
      } else {
        outcome = INSPECTION_OUTCOMES.EVADED;
        heatDelta = round1(2 * slicerSpec.heatScale);
        stats.totalEvaded += 1;
      }
    } else if (heat >= limits.heatFlagThreshold || roll < effectiveRiskPct * 0.35) {
      outcome = INSPECTION_OUTCOMES.SEIZED;
      heatDelta = round1(16 * slicerSpec.heatScale);
      fineApplied = Math.round(Math.max(heat, 10) * SMUGGLER_ROUTE_LIMITS.finePerHeatPoint * 1.5);
      seizureDeltaPct = cargoEntries.length > 0 ? 0.35 : 0;
      stats.totalSeized += 1;
    } else {
      outcome = INSPECTION_OUTCOMES.FLAGGED;
      heatDelta = round1(10 * slicerSpec.heatScale);
      fineApplied = Math.round(Math.max(heat, 10) * SMUGGLER_ROUTE_LIMITS.finePerHeatPoint);
      stats.totalFlagged += 1;
    }

    stats.totalScans += 1;
    applyHeatDelta(heatDelta, route.faction);
    if (fineApplied > 0) pendingFines += fineApplied;
    if (seizureDeltaPct > 0) {
      let scanBasePayout = 0;
      for (let i = 0; i < cargoEntries.length; i += 1) {
        const entry = cargoEntries[i];
        const spec = CARGO_BY_ID.get(entry.cargoId);
        if (spec && isFiniteNumber(entry.quantity) && entry.quantity > 0) {
          scanBasePayout += spec.basePayout * entry.quantity;
        }
      }
      const payoutMult = isFiniteNumber(route.payoutMultiplier) ? route.payoutMultiplier : 1;
      const scanGrossPayout = Math.round(scanBasePayout * payoutMult);
      const prevRate = pendingSeizureRatePct;
      pendingSeizureRatePct = clamp(pendingSeizureRatePct + seizureDeltaPct, 0, 1);
      const appliedRateDelta = pendingSeizureRatePct - prevRate;
      seizureLossApplied = Math.round(scanGrossPayout * appliedRateDelta);
      pendingSeizureLoss += seizureLossApplied;
    }

    const scanRecord = {
      scanSeq,
      routeId: route.id,
      faction: route.faction,
      checkpointLabel,
      hash,
      roll,
      effectiveRiskPct,
      outcome,
      bribeActive,
      slicerRank,
      heatDelta,
      fineApplied,
      seizureDeltaPct,
      seizureLossApplied,
      atMs: lastNowMs,
    };
    lastScan = scanRecord;

    return okResult({ scan: scanRecord });
  }

  function completeDelivery(deliveryOpts) {
    const nowMs = readNow();
    if (nowMs === null) {
      addWarning('invalid_now_ms', 'completeDelivery clock invalid', lastNowMs);
      return failResult('invalid_now_ms');
    }
    applyElapsed(nowMs);

    if (deliveryOpts !== undefined && (!isPlainObject(deliveryOpts) || hasForbiddenOwnKey(deliveryOpts))) {
      addWarning('invalid_delivery_opts', 'deliveryOpts must be a safe plain object', lastNowMs);
      return failResult('invalid_delivery_opts');
    }

    const cargoEntries = buildCargoEntries();
    if (cargoEntries.length === 0) {
      return failResult('no_cargo');
    }

    const route = getActiveRoute();
    const bribeActive = bribeActiveUntilMs > 0 && lastNowMs < bribeActiveUntilMs;
    const economics = computeRouteEconomics({
      cargoEntries,
      route,
      heat,
      bribeActive,
      bribeCost: pendingBribeCost,
      slicerRank,
      accruedFines: pendingFines,
      seizureRatePct: pendingSeizureRatePct,
      fixedSeizureLoss: pendingSeizureLoss,
    });

    const note = deliveryOpts && typeof deliveryOpts.note === 'string'
      ? sanitizeLabel(deliveryOpts.note, limits.maxStringLength, '')
      : '';

    deliverySeq += 1;
    const itemsSummary = cargoEntries.map((entry) => {
      const spec = CARGO_BY_ID.get(entry.cargoId);
      return {
        cargoId: spec.id,
        label: spec.label,
        quantity: entry.quantity,
      };
    });

    const entryOutcome = (pendingSeizureLoss > 0 || pendingSeizureRatePct > 0)
      ? INSPECTION_OUTCOMES.SEIZED
      : (pendingFines > 0 ? INSPECTION_OUTCOMES.FLAGGED : INSPECTION_OUTCOMES.CLEAR);

    const record = {
      deliveryId: `delivery_${deliverySeq}`,
      routeId: route.id,
      routeLabel: route.label,
      destinationPlanet: route.destinationPlanet,
      faction: route.faction,
      items: itemsSummary,
      cargoUnits: economics.cargoUnits,
      cargoWeight: economics.cargoWeight,
      grossPayout: economics.grossPayout,
      cargoCost: economics.cargoCost,
      fuelCost: economics.fuelCost,
      bribeCost: economics.bribeCost,
      finesPaid: economics.finesPaid,
      seizureLoss: economics.seizureLoss,
      netProfit: economics.netProfit,
      riskAdjustedEv: economics.riskAdjustedEv,
      effectiveRiskPct: economics.effectiveRiskPct,
      heatDelta: economics.projectedDeliveryHeat,
      outcome: entryOutcome,
      note,
      atMs: lastNowMs,
    };

    pushLedger(record);
    applyHeatDelta(economics.projectedDeliveryHeat, route.faction);

    stats.deliveriesCompleted += 1;
    stats.totalGrossPayout += economics.grossPayout;
    stats.totalNetProfit += economics.netProfit;
    stats.totalFinesPaid += economics.finesPaid;
    stats.totalBribesPaid += economics.bribeCost;

    cargoBay.clear();
    bribeActiveUntilMs = 0;
    pendingBribeCost = 0;
    pendingFines = 0;
    pendingSeizureRatePct = 0;
    pendingSeizureLoss = 0;

    return okResult({ delivery: record });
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

  function getSnapshot(evalNowMs) {
    if (evalNowMs !== undefined && !isFiniteNumber(evalNowMs)) {
      return buildSnapshotInternal(lastNowMs);
    }
    return buildSnapshotInternal(evalNowMs);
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
    cargoBay.clear();
    selectedRouteId = defaultRouteId;
    heat = 0;
    factionHeat = { imperial: 0, rebel: 0, neutral: 0 };
    slicerRank = initialSlicerRank;
    bribeActiveUntilMs = 0;
    pendingBribeCost = 0;
    pendingFines = 0;
    pendingSeizureRatePct = 0;
    pendingSeizureLoss = 0;
    lastScan = null;
    scanSeq = 0;
    deliverySeq = 0;
    ledger = [];
    warnings = [];
    stats = {
      deliveriesCompleted: 0,
      totalGrossPayout: 0,
      totalNetProfit: 0,
      totalFinesPaid: 0,
      totalBribesPaid: 0,
      totalBribesUsed: 0,
      totalScans: 0,
      totalClear: 0,
      totalEvaded: 0,
      totalFlagged: 0,
      totalSeized: 0,
    };
    cooldowns.reset();
    emit();
    return buildSnapshotInternal(lastNowMs);
  }

  return Object.freeze({
    loadCargo,
    unloadCargo,
    selectRoute,
    triggerScanCheck,
    activateBribe,
    setSlicerRank,
    completeDelivery,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Live Player Vendor Maintenance, City Tax & Profit Margin Estimator runtime.
// Reuses existing SWG Source parity modules:
//   - lib/parity/economy-messages.js (ECONOMY_MESSAGE_NAMES, VENDOR_OWNER_RESULT_NAMES, AUCTION_RESULT_NAMES, AUCTION_FLAGS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (getParityCoverageSummary, getParityWireOwner)
//
// Pure, zero-host-path, browser-safe ES module (zero node:* imports, zero PRNG, zero wall-clock fallback).

import {
  ECONOMY_MESSAGE_NAMES,
  VENDOR_OWNER_RESULT_NAMES,
  AUCTION_RESULT_NAMES,
  AUCTION_FLAGS,
} from './economy-messages.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { getParityCoverageSummary, getParityWireOwner } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;
export const BPS_DENOMINATOR = 10_000;

export const VENDOR_ECONOMICS_LIMITS = Object.freeze({
  maxVendors: 32,
  maxVendorsCap: 128,
  maxSkus: 128,
  maxSkusCap: 512,
  maxCities: 32,
  maxCitiesCap: 128,
  maxLedgerEntries: 256,
  maxLedgerEntriesCap: 2048,
  maxPrice: 1_000_000_000,
  maxUnitCost: 1_000_000_000,
  maxQuantity: 100_000,
  maxSlotsPerVendorCap: 1_000,
  maxMaintenancePerHour: 1_000_000,
  maxMaintenanceBalance: 10_000_000_000,
  maxListingFee: 100_000,
  maxTaxBps: 5_000,
  maxTaxPercent: 50,
  defaultRestockThreshold: 3,
  defaultSlotAlertRatio: 0.85,
  defaultSlotCriticalRatio: 0.95,
  maxSubscribers: 64,
});

export const VENDOR_TIER_IDS = Object.freeze([
  'standard',
  'register',
  'structure',
  'mall',
]);

export const VENDOR_TIERS = Object.freeze({
  standard: Object.freeze({
    id: 'standard',
    label: 'Standard',
    maintenancePerHour: 15,
    maintenancePerDay: 360,
    listingFee: 20,
    maxSlots: 100,
    requiresStructure: false,
    publicSearchable: true,
  }),
  register: Object.freeze({
    id: 'register',
    label: 'Register',
    maintenancePerHour: 25,
    maintenancePerDay: 600,
    listingFee: 15,
    maxSlots: 150,
    requiresStructure: false,
    publicSearchable: true,
  }),
  structure: Object.freeze({
    id: 'structure',
    label: 'Structure',
    maintenancePerHour: 45,
    maintenancePerDay: 1080,
    listingFee: 10,
    maxSlots: 250,
    requiresStructure: true,
    publicSearchable: true,
  }),
  mall: Object.freeze({
    id: 'mall',
    label: 'Mall',
    maintenancePerHour: 80,
    maintenancePerDay: 1920,
    listingFee: 5,
    maxSlots: 400,
    requiresStructure: true,
    publicSearchable: true,
  }),
});

export const VENDOR_TAX_MODES = Object.freeze([
  'seller_absorbs',
  'buyer_pays',
]);

export const VENDOR_ECONOMICS_TABS = Object.freeze([
  'fleet',
  'margins',
  'compare',
]);

export const SLOT_ALERT_LEVELS = Object.freeze([
  'ok',
  'warning',
  'critical',
  'full',
]);

export const STOCK_ALERT_LEVELS = Object.freeze([
  'in_stock',
  'low_stock',
  'out_of_stock',
]);

export const DEFAULT_CITY_TAX_PRESETS = Object.freeze([
  Object.freeze({ cityId: 'mos_eisley', label: 'Mos Eisley', planet: 'tatooine', taxBps: 0, taxPercent: 0 }),
  Object.freeze({ cityId: 'coronet', label: 'Coronet', planet: 'corellia', taxBps: 500, taxPercent: 5 }),
  Object.freeze({ cityId: 'anchorhead', label: 'Anchorhead', planet: 'tatooine', taxBps: 800, taxPercent: 8 }),
  Object.freeze({ cityId: 'theed', label: 'Theed', planet: 'naboo', taxBps: 1000, taxPercent: 10 }),
  Object.freeze({ cityId: 'bestine', label: 'Bestine', planet: 'tatooine', taxBps: 1500, taxPercent: 15 }),
]);

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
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

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function hasUnsafeOwnKeys(obj) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenKey(keys[i])) return true;
  }
  return false;
}

function normalizeKey(raw) {
  let str;
  if (typeof raw === 'string') {
    str = raw.trim();
  } else if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) return null;
    str = String(raw);
  } else if (typeof raw === 'bigint') {
    if (raw < 0n) return null;
    str = raw.toString();
  } else {
    return null;
  }
  if (!str || isForbiddenKey(str) || !SAFE_KEY_RE.test(str)) return null;
  return str;
}

function normalizeCityKey(raw) {
  const key = normalizeKey(raw);
  return key ? key.toLowerCase() : null;
}

function sanitizeText(input, maxLength = 64, fallback = '') {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return fallback;
  }
  const cleaned = String(input)
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function clampCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function isNonNegSafeInt(value, max = Number.MAX_SAFE_INTEGER) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function isPosSafeInt(value, max = Number.MAX_SAFE_INTEGER) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveTier(raw) {
  if (raw === undefined || raw === null) return VENDOR_TIERS.standard;
  if (typeof raw !== 'string') return null;
  const id = raw.trim().toLowerCase();
  if (!id || isForbiddenKey(id) || !Object.hasOwn(VENDOR_TIERS, id)) return null;
  return VENDOR_TIERS[id];
}

function resolveTaxMode(raw, fallback = 'seller_absorbs') {
  if (raw === undefined || raw === null) return fallback;
  if (raw === 'seller_absorbs' || raw === 'buyer_pays') return raw;
  return null;
}

function resolveOwnerResult(ownerResult) {
  if (ownerResult === undefined || ownerResult === null) {
    return { code: 0, name: VENDOR_OWNER_RESULT_NAMES[0] };
  }
  if (typeof ownerResult === 'number' && Number.isInteger(ownerResult)) {
    if (ownerResult < 0 || ownerResult >= VENDOR_OWNER_RESULT_NAMES.length) return null;
    return { code: ownerResult, name: VENDOR_OWNER_RESULT_NAMES[ownerResult] };
  }
  if (typeof ownerResult === 'string') {
    const idx = VENDOR_OWNER_RESULT_NAMES.indexOf(ownerResult);
    if (idx < 0) return null;
    return { code: idx, name: ownerResult };
  }
  return null;
}

function parseTaxBpsFromPercent(percent) {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return null;
  if (percent < 0 || percent > VENDOR_ECONOMICS_LIMITS.maxTaxPercent) return null;
  const bps = Math.round(percent * 100);
  if (bps < 0 || bps > VENDOR_ECONOMICS_LIMITS.maxTaxBps) return null;
  return bps;
}

// Exact integer tax calculation using BigInt to avoid floating-point drift.
function calcTaxCredits(grossPrice, taxBps) {
  if (grossPrice <= 0 || taxBps <= 0) return 0;
  return Number((BigInt(grossPrice) * BigInt(taxBps)) / BigInt(BPS_DENOMINATOR));
}

function calcMarginBps(netProfit, unitPrice) {
  if (unitPrice <= 0) return 0;
  return Number((BigInt(netProfit) * BigInt(BPS_DENOMINATOR)) / BigInt(unitPrice));
}

function calcBreakEvenUnitsPerDay(dailyMaintenance, unitNetProfit) {
  if (unitNetProfit <= 0) return null;
  if (dailyMaintenance <= 0) return 0;
  const d = BigInt(dailyMaintenance);
  const p = BigInt(unitNetProfit);
  return Number((d + p - 1n) / p);
}

function computeUnitEconomics({
  unitPrice,
  unitCost,
  taxBps,
  listingFee,
  dailyMaintenance,
  taxMode,
  expectedDailySales,
  stock,
}) {
  const taxCredits = calcTaxCredits(unitPrice, taxBps);
  const buyerTotal = taxMode === 'buyer_pays' ? unitPrice + taxCredits : unitPrice;
  const sellerProceeds = taxMode === 'buyer_pays' ? unitPrice : unitPrice - taxCredits;
  const grossMarginPerUnit = sellerProceeds - unitCost;
  const unitNetProfit = grossMarginPerUnit - listingFee;
  const marginBps = calcMarginBps(unitNetProfit, unitPrice);
  const marginPercent = marginBps / 100;
  const profitable = unitNetProfit > 0;
  const breakEvenUnitsPerDay = calcBreakEvenUnitsPerDay(dailyMaintenance, unitNetProfit);
  const breakEvenReachable = breakEvenUnitsPerDay !== null;
  const breakEvenRevenue = breakEvenUnitsPerDay === null ? null : breakEvenUnitsPerDay * buyerTotal;
  const dailyGrossAtExpectedSales = expectedDailySales * sellerProceeds;
  const dailyProfitAtExpectedSales = expectedDailySales * unitNetProfit - dailyMaintenance;
  const stockValueAtList = stock * unitPrice;
  const stockNetProfitPotential = stock * unitNetProfit;

  return {
    unitPrice,
    unitCost,
    taxBps,
    taxPercent: taxBps / 100,
    taxMode,
    taxCredits,
    buyerTotal,
    sellerProceeds,
    listingFee,
    grossMarginPerUnit,
    unitNetProfit,
    marginBps,
    marginPercent,
    profitable,
    dailyMaintenance,
    breakEvenReachable,
    breakEvenUnitsPerDay,
    breakEvenRevenue,
    expectedDailySales,
    dailyGrossAtExpectedSales,
    dailyProfitAtExpectedSales,
    stockValueAtList,
    stockNetProfitPotential,
  };
}

function computeSlotUtilization(usedSlots, maxSlots, alertRatio, criticalRatio) {
  const safeMax = maxSlots > 0 ? maxSlots : 1;
  const ratio = Math.round((usedSlots / safeMax) * BPS_DENOMINATOR) / BPS_DENOMINATOR;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  let slotAlertLevel = 'ok';
  if (usedSlots >= maxSlots) {
    slotAlertLevel = 'full';
  } else if (clampedRatio >= criticalRatio) {
    slotAlertLevel = 'critical';
  } else if (clampedRatio >= alertRatio) {
    slotAlertLevel = 'warning';
  }
  return {
    usedSlots,
    maxSlots,
    availableSlots: Math.max(0, maxSlots - usedSlots),
    slotUtilizationRatio: clampedRatio,
    slotUtilizationPercent: Math.round(clampedRatio * 1000) / 10,
    slotAlertLevel,
    slotAlert: slotAlertLevel !== 'ok',
  };
}

function buildParityWiringSummary() {
  const ownerWire = getParityWireOwner('IsVendorOwnerResponseMessage');
  const coverage = getParityCoverageSummary();
  return Object.freeze({
    economyWireOwner: ownerWire,
    hasVendorOwnerMessage: ECONOMY_MESSAGE_NAMES.includes('IsVendorOwnerResponseMessage'),
    economyMessageCount: ECONOMY_MESSAGE_NAMES.length,
    vendorOwnerResults: VENDOR_OWNER_RESULT_NAMES,
    auctionResultCount: AUCTION_RESULT_NAMES.length,
    auctionFlagsActiveBit: AUCTION_FLAGS.ACTIVE,
    auctionFlagsVendorTransferBit: AUCTION_FLAGS.VENDOR_TRANSFER,
    coverageSummary: coverage,
  });
}

export function createVendorTaxEconomicsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const initialNowMs =
    typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs) && options.initialNowMs >= 0
      ? options.initialNowMs
      : 0;

  let clockFn = null;
  if (typeof options.clock === 'function') {
    clockFn = options.clock;
  } else if (typeof options.nowMs === 'function') {
    clockFn = options.nowMs;
  }

  const maxVendors = clampCap(
    options.maxVendors,
    VENDOR_ECONOMICS_LIMITS.maxVendors,
    1,
    VENDOR_ECONOMICS_LIMITS.maxVendorsCap,
  );
  const maxSkus = clampCap(
    options.maxSkus,
    VENDOR_ECONOMICS_LIMITS.maxSkus,
    1,
    VENDOR_ECONOMICS_LIMITS.maxSkusCap,
  );
  const maxCities = clampCap(
    options.maxCities,
    VENDOR_ECONOMICS_LIMITS.maxCities,
    1,
    VENDOR_ECONOMICS_LIMITS.maxCitiesCap,
  );
  const maxLedgerEntries = clampCap(
    options.maxLedgerEntries,
    VENDOR_ECONOMICS_LIMITS.maxLedgerEntries,
    1,
    VENDOR_ECONOMICS_LIMITS.maxLedgerEntriesCap,
  );
  const defaultRestockThreshold = clampCap(
    options.defaultRestockThreshold,
    VENDOR_ECONOMICS_LIMITS.defaultRestockThreshold,
    0,
    VENDOR_ECONOMICS_LIMITS.maxQuantity,
  );
  const defaultSlotAlertRatio =
    typeof options.slotAlertRatio === 'number' &&
    Number.isFinite(options.slotAlertRatio) &&
    options.slotAlertRatio > 0 &&
    options.slotAlertRatio <= 1
      ? options.slotAlertRatio
      : VENDOR_ECONOMICS_LIMITS.defaultSlotAlertRatio;
  const defaultSlotCriticalRatio = Math.max(
    defaultSlotAlertRatio,
    typeof options.slotCriticalRatio === 'number' &&
      Number.isFinite(options.slotCriticalRatio) &&
      options.slotCriticalRatio > 0 &&
      options.slotCriticalRatio <= 1
      ? options.slotCriticalRatio
      : VENDOR_ECONOMICS_LIMITS.defaultSlotCriticalRatio,
  );

  const parityWiring = buildParityWiringSummary();

  let lastNowMs = initialNowMs;
  let saleSeq = 0;
  let lastError = null;
  let lifetimeSalesCount = 0;
  let lifetimeUnitsSold = 0;
  let lifetimeGrossRevenue = 0;
  let lifetimeTaxCredits = 0;
  let lifetimeListingFees = 0;
  let lifetimeCost = 0;
  let lifetimeNetProfit = 0;
  let totalMaintenanceAccrued = 0;

  const cities = new Map();
  const vendors = new Map();
  const skus = new Map();
  const ledger = [];
  const subscribers = new Set();

  function seedCitiesIfRequested() {
    if (options.seedDefaultCities !== true) return;
    for (const preset of DEFAULT_CITY_TAX_PRESETS) {
      if (cities.size >= maxCities) break;
      cities.set(preset.cityId, {
        cityId: preset.cityId,
        label: preset.label,
        planet: preset.planet,
        taxBps: preset.taxBps,
        taxPercent: preset.taxPercent,
        updatedAtMs: lastNowMs,
      });
    }
  }
  seedCitiesIfRequested();

  function readClock() {
    if (!clockFn) return lastNowMs;
    const raw = clockFn();
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      const safeRaw = Math.trunc(raw);
      return safeRaw >= lastNowMs ? safeRaw : lastNowMs;
    }
    return lastNowMs;
  }

  function advanceClockTo(nextNowMs) {
    const safeNextMs = Math.trunc(nextNowMs);
    if (safeNextMs <= lastNowMs) {
      return { elapsedMs: 0, accrued: 0 };
    }
    const elapsedMs = safeNextMs - lastNowMs;
    let accrued = 0;
    for (const vendor of vendors.values()) {
      if (!vendor.active || vendor.maintenancePerHour <= 0) {
        vendor.lastTickMs = safeNextMs;
        continue;
      }
      const prevRemNum = typeof vendor.maintenanceRemainderNum === 'bigint' ? vendor.maintenanceRemainderNum : 0n;
      const msPerHourBig = BigInt(MS_PER_HOUR);
      const numerator = prevRemNum + BigInt(vendor.maintenancePerHour) * BigInt(elapsedMs);
      const drain = Number(numerator / msPerHourBig);
      vendor.maintenanceRemainderNum = numerator % msPerHourBig;
      vendor.maintenanceRemainderMs =
        vendor.maintenancePerHour > 0
          ? Number(vendor.maintenanceRemainderNum / BigInt(vendor.maintenancePerHour))
          : 0;
      if (drain > 0) {
        const applied = Math.min(vendor.maintenanceBalance, drain);
        vendor.maintenanceBalance -= applied;
        vendor.maintenanceAccrued += drain;
        vendor.maintenanceSpent += applied;
        accrued += drain;
        totalMaintenanceAccrued += drain;
      }
      vendor.lastTickMs = safeNextMs;
    }
    lastNowMs = safeNextMs;
    return { elapsedMs, accrued };
  }

  function recordError(code, error) {
    lastError = { code, error };
    return fail(code, error);
  }

  function getCityRecord(cityId) {
    const normalized = normalizeCityKey(cityId) ?? 'unassigned';
    const existing = cities.get(normalized);
    if (existing) return existing;
    return {
      cityId: normalized,
      label: normalized === 'unassigned' ? 'Unassigned' : normalized,
      planet: 'unknown',
      taxBps: 0,
      taxPercent: 0,
      updatedAtMs: 0,
    };
  }

  function countSkusForVendor(vendorId) {
    let count = 0;
    let lowStock = 0;
    let outOfStock = 0;
    for (const sku of skus.values()) {
      if (sku.vendorId !== vendorId) continue;
      count += 1;
      if (sku.stock <= 0) outOfStock += 1;
      else if (sku.stock <= sku.restockThreshold) lowStock += 1;
    }
    return { count, lowStock, outOfStock };
  }

  function buildVendorSnapshot(vendor) {
    const city = getCityRecord(vendor.city);
    const skuCounts = countSkusForVendor(vendor.id);
    const effectiveUsedSlots = vendor.hasManualUsedSlots ? vendor.usedSlots : skuCounts.count;
    const slots = computeSlotUtilization(
      effectiveUsedSlots,
      vendor.maxSlots,
      vendor.slotAlertRatio,
      defaultSlotCriticalRatio,
    );
    const maintenancePerDay = vendor.maintenancePerHour * 24;
    const runwayHours =
      vendor.maintenancePerHour <= 0
        ? null
        : Math.round((vendor.maintenanceBalance / vendor.maintenancePerHour) * 100) / 100;
    const maintenanceDepleted = vendor.maintenancePerHour > 0 && vendor.maintenanceBalance <= 0 && vendor.hadBalance;

    return {
      id: vendor.id,
      name: vendor.name,
      tier: vendor.tier,
      tierLabel: VENDOR_TIERS[vendor.tier].label,
      city: city.cityId,
      cityLabel: city.label,
      planet: vendor.planet !== 'unknown' ? vendor.planet : city.planet,
      taxBps: city.taxBps,
      taxPercent: city.taxPercent,
      taxMode: vendor.taxMode,
      active: vendor.active,
      ownerResult: vendor.ownerResult,
      ownerResultName: vendor.ownerResultName,
      isOwner: vendor.ownerResult === 0,
      maintenancePerHour: vendor.maintenancePerHour,
      maintenancePerDay,
      maintenanceBalance: vendor.maintenanceBalance,
      maintenanceAccrued: vendor.maintenanceAccrued,
      maintenanceSpent: vendor.maintenanceSpent,
      maintenanceDepleted,
      runwayHours,
      listingFee: vendor.listingFee,
      skuCount: skuCounts.count,
      lowStockSkuCount: skuCounts.lowStock,
      outOfStockSkuCount: skuCounts.outOfStock,
      totalSalesCount: vendor.totalSalesCount,
      totalUnitsSold: vendor.totalUnitsSold,
      totalGrossRevenue: vendor.totalGrossRevenue,
      totalTaxCredits: vendor.totalTaxCredits,
      totalListingFees: vendor.totalListingFees,
      totalCost: vendor.totalCost,
      totalNetProfit: vendor.totalNetProfit,
      createdAtMs: vendor.createdAtMs,
      updatedAtMs: vendor.updatedAtMs,
      ...slots,
    };
  }

  function buildSkuSnapshot(sku) {
    const vendor = vendors.get(sku.vendorId);
    const city = vendor ? getCityRecord(vendor.city) : getCityRecord('unassigned');
    const listingFee = sku.listingFeeOverride !== null ? sku.listingFeeOverride : (vendor ? vendor.listingFee : 0);
    const dailyMaintenance = vendor ? vendor.maintenancePerHour * 24 : 0;
    const taxMode = sku.taxModeOverride ?? (vendor ? vendor.taxMode : 'seller_absorbs');
    const econ = computeUnitEconomics({
      unitPrice: sku.unitPrice,
      unitCost: sku.unitCost,
      taxBps: city.taxBps,
      listingFee,
      dailyMaintenance,
      taxMode,
      expectedDailySales: sku.expectedDailySales,
      stock: sku.stock,
    });
    let stockStatus = 'in_stock';
    if (sku.stock <= 0) stockStatus = 'out_of_stock';
    else if (sku.stock <= sku.restockThreshold) stockStatus = 'low_stock';
    const restockAlert = stockStatus !== 'in_stock';

    return {
      id: sku.id,
      vendorId: sku.vendorId,
      vendorName: vendor ? vendor.name : sku.vendorId,
      city: city.cityId,
      cityLabel: city.label,
      tier: vendor ? vendor.tier : 'standard',
      name: sku.name,
      category: sku.category,
      stock: sku.stock,
      restockThreshold: sku.restockThreshold,
      stockStatus,
      restockAlert,
      auctionFlags: sku.auctionFlags,
      isActiveListing: (sku.auctionFlags & AUCTION_FLAGS.ACTIVE) !== 0,
      unitsSold: sku.unitsSold,
      salesCount: sku.salesCount,
      lifetimeNetProfit: sku.lifetimeNetProfit,
      ...econ,
      createdAtMs: sku.createdAtMs,
      updatedAtMs: sku.updatedAtMs,
    };
  }

  function buildComparisonMatrix(spec = {}) {
    let unitPrice = 0;
    let unitCost = 0;
    let expectedDailySales = 1;
    let taxModeOverride = null;
    let listingFeeOverride = null;
    let baseDailyMaintenance = VENDOR_TIERS.standard.maintenancePerDay;
    let baseListingFee = VENDOR_TIERS.standard.listingFee;
    let skuId = null;

    if (typeof spec === 'string') {
      const key = normalizeKey(spec);
      if (!key) return fail('invalid_sku_id', 'SKU id must be a safe alphanumeric key.');
      const existing = skus.get(key);
      if (!existing) return fail('unknown_sku', `SKU "${key}" not found.`);
      skuId = existing.id;
      unitPrice = existing.unitPrice;
      unitCost = existing.unitCost;
      expectedDailySales = existing.expectedDailySales;
      taxModeOverride = existing.taxModeOverride;
      listingFeeOverride = existing.listingFeeOverride;
      const v = vendors.get(existing.vendorId);
      if (v) {
        baseDailyMaintenance = v.maintenancePerHour * 24;
        baseListingFee = existing.listingFeeOverride !== null ? existing.listingFeeOverride : v.listingFee;
      }
    } else if (isPlainObject(spec)) {
      if (hasUnsafeOwnKeys(spec)) {
        return fail('forbidden_key', 'Comparison descriptor contains forbidden prototype key.');
      }
      if (spec.skuId !== undefined && spec.skuId !== null) {
        const key = normalizeKey(spec.skuId);
        if (!key) return fail('invalid_sku_id', 'SKU id must be a safe alphanumeric key.');
        const existing = skus.get(key);
        if (!existing) return fail('unknown_sku', `SKU "${key}" not found.`);
        skuId = existing.id;
        unitPrice = existing.unitPrice;
        unitCost = existing.unitCost;
        expectedDailySales = existing.expectedDailySales;
        taxModeOverride = existing.taxModeOverride;
        listingFeeOverride = existing.listingFeeOverride;
        const v = vendors.get(existing.vendorId);
        if (v) {
          baseDailyMaintenance = v.maintenancePerHour * 24;
          baseListingFee = existing.listingFeeOverride !== null ? existing.listingFeeOverride : v.listingFee;
        }
      }
      if (spec.unitPrice !== undefined) {
        if (!isPosSafeInt(spec.unitPrice, VENDOR_ECONOMICS_LIMITS.maxPrice)) {
          return fail('invalid_price', 'unitPrice must be a positive safe integer.');
        }
        unitPrice = spec.unitPrice;
      }
      if (spec.unitCost !== undefined) {
        if (!isNonNegSafeInt(spec.unitCost, VENDOR_ECONOMICS_LIMITS.maxUnitCost)) {
          return fail('invalid_cost', 'unitCost must be a non-negative safe integer.');
        }
        unitCost = spec.unitCost;
      }
      if (spec.expectedDailySales !== undefined) {
        if (!isNonNegSafeInt(spec.expectedDailySales, VENDOR_ECONOMICS_LIMITS.maxQuantity)) {
          return fail('invalid_quantity', 'expectedDailySales must be a non-negative safe integer.');
        }
        expectedDailySales = spec.expectedDailySales;
      }
      if (spec.listingFee !== undefined) {
        if (!isNonNegSafeInt(spec.listingFee, VENDOR_ECONOMICS_LIMITS.maxListingFee)) {
          return fail('invalid_listing_fee', 'listingFee must be a non-negative safe integer.');
        }
        listingFeeOverride = spec.listingFee;
        baseListingFee = spec.listingFee;
      }
      if (spec.dailyMaintenance !== undefined) {
        if (!isNonNegSafeInt(spec.dailyMaintenance, VENDOR_ECONOMICS_LIMITS.maxMaintenancePerHour * 24)) {
          return fail('invalid_maintenance', 'dailyMaintenance must be a non-negative safe integer.');
        }
        baseDailyMaintenance = spec.dailyMaintenance;
      }
      if (spec.taxMode !== undefined) {
        const mode = resolveTaxMode(spec.taxMode, null);
        if (!mode) return fail('invalid_tax_mode', 'taxMode must be "seller_absorbs" or "buyer_pays".');
        taxModeOverride = mode;
      }
    } else if (spec !== undefined && spec !== null) {
      return fail('invalid_compare_input', 'Comparison input must be a SKU id or plain object.');
    }

    if (unitPrice <= 0) {
      return fail('invalid_price', 'unitPrice must be a positive safe integer.');
    }

    const effectiveTaxMode = taxModeOverride ?? 'seller_absorbs';

    const vendorRows = [];
    for (const vendor of vendors.values()) {
      const city = getCityRecord(vendor.city);
      const listingFee = listingFeeOverride !== null ? listingFeeOverride : vendor.listingFee;
      const mode = taxModeOverride ?? vendor.taxMode;
      const econ = computeUnitEconomics({
        unitPrice,
        unitCost,
        taxBps: city.taxBps,
        listingFee,
        dailyMaintenance: vendor.maintenancePerHour * 24,
        taxMode: mode,
        expectedDailySales,
        stock: 0,
      });
      vendorRows.push({
        vendorId: vendor.id,
        vendorName: vendor.name,
        tier: vendor.tier,
        tierLabel: VENDOR_TIERS[vendor.tier].label,
        city: city.cityId,
        cityLabel: city.label,
        planet: vendor.planet !== 'unknown' ? vendor.planet : city.planet,
        ...econ,
      });
    }
    vendorRows.sort((a, b) => {
      if (b.unitNetProfit !== a.unitNetProfit) return b.unitNetProfit - a.unitNetProfit;
      const aBe = a.breakEvenUnitsPerDay === null ? Number.MAX_SAFE_INTEGER : a.breakEvenUnitsPerDay;
      const bBe = b.breakEvenUnitsPerDay === null ? Number.MAX_SAFE_INTEGER : b.breakEvenUnitsPerDay;
      if (aBe !== bBe) return aBe - bBe;
      if (a.taxBps !== b.taxBps) return a.taxBps - b.taxBps;
      return compareText(a.vendorId, b.vendorId);
    });

    const cityMap = new Map();
    for (const c of cities.values()) {
      cityMap.set(c.cityId, c);
    }
    for (const v of vendors.values()) {
      const c = getCityRecord(v.city);
      if (!cityMap.has(c.cityId)) cityMap.set(c.cityId, c);
    }

    const cityRows = [];
    for (const city of cityMap.values()) {
      const econ = computeUnitEconomics({
        unitPrice,
        unitCost,
        taxBps: city.taxBps,
        listingFee: baseListingFee,
        dailyMaintenance: baseDailyMaintenance,
        taxMode: effectiveTaxMode,
        expectedDailySales,
        stock: 0,
      });
      cityRows.push({
        cityId: city.cityId,
        label: city.label,
        planet: city.planet,
        ...econ,
      });
    }
    cityRows.sort((a, b) => {
      if (b.unitNetProfit !== a.unitNetProfit) return b.unitNetProfit - a.unitNetProfit;
      if (a.taxBps !== b.taxBps) return a.taxBps - b.taxBps;
      return compareText(a.cityId, b.cityId);
    });

    const bestVendor = vendorRows[0] ?? null;
    const bestCity = cityRows[0] ?? null;
    const rankedVendors = vendorRows.map((row, idx) => ({
      rank: idx + 1,
      deltaFromBestUnitProfit: bestVendor ? row.unitNetProfit - bestVendor.unitNetProfit : 0,
      ...row,
    }));
    const rankedCities = cityRows.map((row, idx) => ({
      rank: idx + 1,
      deltaFromBestUnitProfit: bestCity ? row.unitNetProfit - bestCity.unitNetProfit : 0,
      ...row,
    }));

    return ok({
      skuId,
      unitPrice,
      unitCost,
      taxMode: effectiveTaxMode,
      expectedDailySales,
      baseListingFee,
      baseDailyMaintenance,
      bestVendorId: bestVendor ? bestVendor.vendorId : null,
      bestCityId: bestCity ? bestCity.cityId : null,
      vendors: rankedVendors,
      cities: rankedCities,
    });
  }

  function buildSnapshot() {
    const citySnapshots = [...cities.values()]
      .map((c) => ({ ...c }))
      .sort((a, b) => a.taxBps - b.taxBps || compareText(a.cityId, b.cityId));

    const vendorSnapshots = [...vendors.values()]
      .map(buildVendorSnapshot)
      .sort((a, b) => compareText(a.name.toLowerCase(), b.name.toLowerCase()) || compareText(a.id, b.id));

    const skuSnapshots = [...skus.values()]
      .map(buildSkuSnapshot)
      .sort((a, b) => b.unitNetProfit - a.unitNetProfit || compareText(a.id, b.id));

    const alerts = [];
    let totalHourlyMaintenance = 0;
    let totalDailyMaintenance = 0;
    let totalMaintenanceBalance = 0;
    let slotAlertCount = 0;

    for (const v of vendorSnapshots) {
      totalHourlyMaintenance += v.maintenancePerHour;
      totalDailyMaintenance += v.maintenancePerDay;
      totalMaintenanceBalance += v.maintenanceBalance;
      if (v.slotAlert) {
        slotAlertCount += 1;
        alerts.push({
          type: 'slot_utilization',
          severity: v.slotAlertLevel === 'full' || v.slotAlertLevel === 'critical' ? 'critical' : 'warning',
          vendorId: v.id,
          vendorName: v.name,
          level: v.slotAlertLevel,
          message: `${v.name} storage slots ${v.usedSlots}/${v.maxSlots} (${v.slotUtilizationPercent}%)`,
        });
      }
      if (v.maintenanceDepleted) {
        alerts.push({
          type: 'maintenance_depleted',
          severity: 'critical',
          vendorId: v.id,
          vendorName: v.name,
          level: 'empty',
          message: `${v.name} maintenance balance depleted`,
        });
      }
    }

    let restockAlertCount = 0;
    let unprofitableSkuCount = 0;
    for (const s of skuSnapshots) {
      if (s.restockAlert) {
        restockAlertCount += 1;
        alerts.push({
          type: 'restock',
          severity: s.stockStatus === 'out_of_stock' ? 'critical' : 'warning',
          vendorId: s.vendorId,
          skuId: s.id,
          level: s.stockStatus,
          message: `${s.name} ${s.stockStatus === 'out_of_stock' ? 'out of stock' : `low stock (${s.stock}/${s.restockThreshold})`}`,
        });
      }
      if (!s.profitable) {
        unprofitableSkuCount += 1;
      }
    }

    let defaultComparison = null;
    if (skuSnapshots.length > 0 && vendorSnapshots.length > 0) {
      const refSku = skuSnapshots[0];
      const cmp = buildComparisonMatrix({ skuId: refSku.id });
      if (cmp.ok) {
        defaultComparison = {
          skuId: cmp.skuId,
          unitPrice: cmp.unitPrice,
          unitCost: cmp.unitCost,
          taxMode: cmp.taxMode,
          expectedDailySales: cmp.expectedDailySales,
          baseListingFee: cmp.baseListingFee,
          baseDailyMaintenance: cmp.baseDailyMaintenance,
          bestVendorId: cmp.bestVendorId,
          bestCityId: cmp.bestCityId,
          vendors: cmp.vendors,
          cities: cmp.cities,
        };
      }
    }

    return deepFreeze({
      nowMs: lastNowMs,
      limits: VENDOR_ECONOMICS_LIMITS,
      tierCatalog: VENDOR_TIERS,
      tabs: VENDOR_ECONOMICS_TABS,
      parityWiring,
      lastError,
      cities: citySnapshots,
      vendors: vendorSnapshots,
      skus: skuSnapshots,
      alerts,
      comparison: defaultComparison,
      ledger: ledger.slice().reverse(),
      totals: {
        vendorCount: vendorSnapshots.length,
        skuCount: skuSnapshots.length,
        cityCount: citySnapshots.length,
        ledgerCount: ledger.length,
        ledgerCapacity: maxLedgerEntries,
        lifetimeSalesCount,
        lifetimeUnitsSold,
        lifetimeGrossRevenue,
        lifetimeTaxCredits,
        lifetimeListingFees,
        lifetimeCost,
        lifetimeNetProfit,
        totalHourlyMaintenance,
        totalDailyMaintenance,
        totalMaintenanceAccrued,
        totalMaintenanceBalance,
        slotAlertCount,
        restockAlertCount,
        unprofitableSkuCount,
      },
    });
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of subscribers) {
      fn(snap);
    }
  }

  function addVendorProfile(profile) {
    if (!isPlainObject(profile)) {
      return recordError('invalid_vendor', 'Vendor profile must be a plain object.');
    }
    if (hasUnsafeOwnKeys(profile)) {
      return recordError('forbidden_key', 'Vendor profile contains forbidden prototype key.');
    }

    const vendorId = normalizeKey(profile.id ?? profile.vendorId);
    if (!vendorId) {
      return recordError('invalid_vendor_id', 'Vendor id must be a safe alphanumeric key.');
    }

    const tier = resolveTier(profile.tier);
    if (!tier) {
      return recordError('invalid_tier', `Unknown vendor tier. Valid tiers: ${VENDOR_TIER_IDS.join(', ')}.`);
    }

    const cityKey = profile.city !== undefined ? normalizeCityKey(profile.city) : 'unassigned';
    if (!cityKey) {
      return recordError('invalid_city', 'City id must be a safe alphanumeric key.');
    }

    const taxMode = resolveTaxMode(profile.taxMode, 'seller_absorbs');
    if (!taxMode) {
      return recordError('invalid_tax_mode', 'taxMode must be "seller_absorbs" or "buyer_pays".');
    }

    const ownerInfo = resolveOwnerResult(profile.ownerResult);
    if (!ownerInfo) {
      return recordError('invalid_owner_result', 'ownerResult must match VENDOR_OWNER_RESULT_NAMES.');
    }

    const maxSlots = profile.maxSlots !== undefined ? profile.maxSlots : tier.maxSlots;
    if (!isPosSafeInt(maxSlots, VENDOR_ECONOMICS_LIMITS.maxSlotsPerVendorCap)) {
      return recordError('invalid_max_slots', 'maxSlots must be a positive safe integer within cap.');
    }

    const hasManualUsedSlots = profile.usedSlots !== undefined;
    const usedSlots = hasManualUsedSlots ? profile.usedSlots : 0;
    if (!isNonNegSafeInt(usedSlots, VENDOR_ECONOMICS_LIMITS.maxSlotsPerVendorCap * 2)) {
      return recordError('invalid_used_slots', 'usedSlots must be a non-negative safe integer.');
    }

    const maintenancePerHour =
      profile.maintenancePerHour !== undefined ? profile.maintenancePerHour : tier.maintenancePerHour;
    if (!isNonNegSafeInt(maintenancePerHour, VENDOR_ECONOMICS_LIMITS.maxMaintenancePerHour)) {
      return recordError('invalid_maintenance_rate', 'maintenancePerHour must be a non-negative safe integer.');
    }

    const maintenanceBalance = profile.maintenanceBalance !== undefined ? profile.maintenanceBalance : 0;
    if (!isNonNegSafeInt(maintenanceBalance, VENDOR_ECONOMICS_LIMITS.maxMaintenanceBalance)) {
      return recordError('invalid_maintenance_balance', 'maintenanceBalance must be a non-negative safe integer.');
    }

    const listingFee = profile.listingFee !== undefined ? profile.listingFee : tier.listingFee;
    if (!isNonNegSafeInt(listingFee, VENDOR_ECONOMICS_LIMITS.maxListingFee)) {
      return recordError('invalid_listing_fee', 'listingFee must be a non-negative safe integer.');
    }

    const slotAlertRatio =
      profile.slotAlertRatio !== undefined ? profile.slotAlertRatio : defaultSlotAlertRatio;
    if (typeof slotAlertRatio !== 'number' || !Number.isFinite(slotAlertRatio) || slotAlertRatio <= 0 || slotAlertRatio > 1) {
      return recordError('invalid_slot_alert_ratio', 'slotAlertRatio must be a finite number in (0, 1].');
    }

    const exists = vendors.has(vendorId);
    if (!exists && vendors.size >= maxVendors) {
      return recordError('max_vendors_reached', `Maximum vendor cap (${maxVendors}) reached.`);
    }

    const nowMs = readClock();
    if (nowMs > lastNowMs) advanceClockTo(nowMs);

    const existing = vendors.get(vendorId);
    const record = {
      id: vendorId,
      name: sanitizeText(profile.name, 64, existing ? existing.name : `Vendor ${vendorId}`),
      tier: tier.id,
      city: cityKey,
      planet: sanitizeText(profile.planet, 32, existing ? existing.planet : 'unknown').toLowerCase(),
      taxMode,
      active: profile.active !== undefined ? Boolean(profile.active) : true,
      ownerResult: ownerInfo.code,
      ownerResultName: ownerInfo.name,
      maxSlots,
      usedSlots,
      hasManualUsedSlots,
      slotAlertRatio,
      maintenancePerHour,
      maintenanceBalance,
      hadBalance: maintenanceBalance > 0 || (existing ? existing.hadBalance : false),
      maintenanceAccrued: existing ? existing.maintenanceAccrued : 0,
      maintenanceSpent: existing ? existing.maintenanceSpent : 0,
      maintenanceRemainderMs: existing ? existing.maintenanceRemainderMs : 0,
      maintenanceRemainderNum: existing && typeof existing.maintenanceRemainderNum === 'bigint' ? existing.maintenanceRemainderNum : 0n,
      listingFee,
      totalSalesCount: existing ? existing.totalSalesCount : 0,
      totalUnitsSold: existing ? existing.totalUnitsSold : 0,
      totalGrossRevenue: existing ? existing.totalGrossRevenue : 0,
      totalTaxCredits: existing ? existing.totalTaxCredits : 0,
      totalListingFees: existing ? existing.totalListingFees : 0,
      totalCost: existing ? existing.totalCost : 0,
      totalNetProfit: existing ? existing.totalNetProfit : 0,
      createdAtMs: existing ? existing.createdAtMs : lastNowMs,
      updatedAtMs: lastNowMs,
      lastTickMs: lastNowMs,
    };

    vendors.set(vendorId, record);
    lastError = null;
    emit();
    return ok({
      vendorId: record.id,
      tier: record.tier,
      city: record.city,
      maxSlots: record.maxSlots,
      usedSlots: record.usedSlots,
      maintenancePerHour: record.maintenancePerHour,
      maintenancePerDay: record.maintenancePerHour * 24,
      listingFee: record.listingFee,
      taxMode: record.taxMode,
    });
  }

  function removeVendorProfile(vendorIdRaw) {
    const vendorId = normalizeKey(vendorIdRaw);
    if (!vendorId) {
      return recordError('invalid_vendor_id', 'Vendor id must be a safe alphanumeric key.');
    }
    if (!vendors.has(vendorId)) {
      return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);
    }
    vendors.delete(vendorId);
    let removedSkus = 0;
    for (const [skuId, sku] of skus.entries()) {
      if (sku.vendorId === vendorId) {
        skus.delete(skuId);
        removedSkus += 1;
      }
    }
    lastError = null;
    emit();
    return ok({ vendorId, removedSkus });
  }

  function setCitySalesTax(cityIdRaw, taxInput) {
    const cityId = normalizeCityKey(cityIdRaw);
    if (!cityId) {
      return recordError('invalid_city', 'City id must be a safe alphanumeric key.');
    }

    let taxBps = null;
    let label = null;
    let planet = null;

    if (typeof taxInput === 'number') {
      taxBps = parseTaxBpsFromPercent(taxInput);
      if (taxBps === null) {
        return recordError('invalid_tax_rate', `Sales tax must be a finite number in [0, ${VENDOR_ECONOMICS_LIMITS.maxTaxPercent}].`);
      }
    } else if (isPlainObject(taxInput)) {
      if (hasUnsafeOwnKeys(taxInput)) {
        return recordError('forbidden_key', 'City tax descriptor contains forbidden prototype key.');
      }
      if (taxInput.taxBps !== undefined) {
        if (!isNonNegSafeInt(taxInput.taxBps, VENDOR_ECONOMICS_LIMITS.maxTaxBps)) {
          return recordError('invalid_tax_rate', `taxBps must be an integer in [0, ${VENDOR_ECONOMICS_LIMITS.maxTaxBps}].`);
        }
        taxBps = taxInput.taxBps;
      } else if (taxInput.taxPercent !== undefined) {
        taxBps = parseTaxBpsFromPercent(taxInput.taxPercent);
        if (taxBps === null) {
          return recordError('invalid_tax_rate', `taxPercent must be a finite number in [0, ${VENDOR_ECONOMICS_LIMITS.maxTaxPercent}].`);
        }
      } else {
        return recordError('invalid_tax_rate', 'Provide taxBps or taxPercent.');
      }
      if (taxInput.label !== undefined) label = sanitizeText(taxInput.label, 64, cityId);
      else if (taxInput.name !== undefined) label = sanitizeText(taxInput.name, 64, cityId);
      if (taxInput.planet !== undefined) planet = sanitizeText(taxInput.planet, 32, 'unknown').toLowerCase();
    } else {
      return recordError('invalid_tax_rate', 'Sales tax must be a finite number or plain object.');
    }

    const exists = cities.has(cityId);
    if (!exists && cities.size >= maxCities) {
      return recordError('max_cities_reached', `Maximum city cap (${maxCities}) reached.`);
    }

    const nowMs = readClock();
    if (nowMs > lastNowMs) advanceClockTo(nowMs);

    const existing = cities.get(cityId);
    const record = {
      cityId,
      label: label ?? (existing ? existing.label : cityId),
      planet: planet ?? (existing ? existing.planet : 'unknown'),
      taxBps,
      taxPercent: taxBps / 100,
      updatedAtMs: lastNowMs,
    };
    cities.set(cityId, record);
    lastError = null;
    emit();
    return ok({
      cityId: record.cityId,
      label: record.label,
      planet: record.planet,
      taxBps: record.taxBps,
      taxPercent: record.taxPercent,
    });
  }

  function addSkuMargin(skuInput) {
    if (!isPlainObject(skuInput)) {
      return recordError('invalid_sku', 'SKU margin entry must be a plain object.');
    }
    if (hasUnsafeOwnKeys(skuInput)) {
      return recordError('forbidden_key', 'SKU margin entry contains forbidden prototype key.');
    }

    const skuId = normalizeKey(skuInput.id ?? skuInput.skuId);
    if (!skuId) {
      return recordError('invalid_sku_id', 'SKU id must be a safe alphanumeric key.');
    }

    const vendorId = normalizeKey(skuInput.vendorId);
    if (!vendorId) {
      return recordError('invalid_vendor_id', 'vendorId must be a safe alphanumeric key.');
    }
    const vendor = vendors.get(vendorId);
    if (!vendor) {
      return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);
    }

    if (!isPosSafeInt(skuInput.unitPrice, VENDOR_ECONOMICS_LIMITS.maxPrice)) {
      return recordError('invalid_price', 'unitPrice must be a positive safe integer.');
    }
    if (!isNonNegSafeInt(skuInput.unitCost, VENDOR_ECONOMICS_LIMITS.maxUnitCost)) {
      return recordError('invalid_cost', 'unitCost must be a non-negative safe integer.');
    }

    const stock = skuInput.stock !== undefined ? skuInput.stock : 0;
    if (!isNonNegSafeInt(stock, VENDOR_ECONOMICS_LIMITS.maxQuantity)) {
      return recordError('invalid_stock', 'stock must be a non-negative safe integer.');
    }

    const restockThreshold =
      skuInput.restockThreshold !== undefined ? skuInput.restockThreshold : defaultRestockThreshold;
    if (!isNonNegSafeInt(restockThreshold, VENDOR_ECONOMICS_LIMITS.maxQuantity)) {
      return recordError('invalid_restock_threshold', 'restockThreshold must be a non-negative safe integer.');
    }

    const expectedDailySales =
      skuInput.expectedDailySales !== undefined ? skuInput.expectedDailySales : 1;
    if (!isNonNegSafeInt(expectedDailySales, VENDOR_ECONOMICS_LIMITS.maxQuantity)) {
      return recordError('invalid_quantity', 'expectedDailySales must be a non-negative safe integer.');
    }

    let listingFeeOverride = null;
    if (skuInput.listingFeeOverride !== undefined && skuInput.listingFeeOverride !== null) {
      if (!isNonNegSafeInt(skuInput.listingFeeOverride, VENDOR_ECONOMICS_LIMITS.maxListingFee)) {
        return recordError('invalid_listing_fee', 'listingFeeOverride must be a non-negative safe integer.');
      }
      listingFeeOverride = skuInput.listingFeeOverride;
    }

    let taxModeOverride = null;
    if (skuInput.taxMode !== undefined && skuInput.taxMode !== null) {
      taxModeOverride = resolveTaxMode(skuInput.taxMode, null);
      if (!taxModeOverride) {
        return recordError('invalid_tax_mode', 'taxMode must be "seller_absorbs" or "buyer_pays".');
      }
    }

    const auctionFlags =
      skuInput.auctionFlags !== undefined
        ? skuInput.auctionFlags
        : AUCTION_FLAGS.ACTIVE | AUCTION_FLAGS.VENDOR_TRANSFER;
    if (!isNonNegSafeInt(auctionFlags, 0x7fffffff)) {
      return recordError('invalid_flags', 'auctionFlags must be a non-negative 32-bit integer bitmask.');
    }

    const exists = skus.has(skuId);
    if (!exists && skus.size >= maxSkus) {
      return recordError('max_skus_reached', `Maximum SKU cap (${maxSkus}) reached.`);
    }

    const nowMs = readClock();
    if (nowMs > lastNowMs) advanceClockTo(nowMs);

    const existing = skus.get(skuId);
    const record = {
      id: skuId,
      vendorId,
      name: sanitizeText(skuInput.name, 80, existing ? existing.name : skuId),
      category: sanitizeText(skuInput.category, 32, existing ? existing.category : 'general').toLowerCase(),
      unitPrice: skuInput.unitPrice,
      unitCost: skuInput.unitCost,
      stock,
      restockThreshold,
      expectedDailySales,
      listingFeeOverride,
      taxModeOverride,
      auctionFlags,
      unitsSold: existing ? existing.unitsSold : 0,
      salesCount: existing ? existing.salesCount : 0,
      lifetimeNetProfit: existing ? existing.lifetimeNetProfit : 0,
      createdAtMs: existing ? existing.createdAtMs : lastNowMs,
      updatedAtMs: lastNowMs,
    };

    skus.set(skuId, record);
    const snap = buildSkuSnapshot(record);
    lastError = null;
    emit();
    return ok({
      skuId: record.id,
      vendorId: record.vendorId,
      sku: deepFreeze(snap),
    });
  }

  function removeSkuMargin(skuIdRaw) {
    const skuId = normalizeKey(skuIdRaw);
    if (!skuId) {
      return recordError('invalid_sku_id', 'SKU id must be a safe alphanumeric key.');
    }
    if (!skus.has(skuId)) {
      return recordError('unknown_sku', `SKU "${skuId}" is not registered.`);
    }
    skus.delete(skuId);
    lastError = null;
    emit();
    return ok({ skuId });
  }

  function compareVendors(spec) {
    const result = buildComparisonMatrix(spec);
    if (!result.ok) {
      lastError = { code: result.code, error: result.error };
    } else {
      lastError = null;
    }
    return deepFreeze(result);
  }

  function recordSale(saleInput) {
    if (!isPlainObject(saleInput)) {
      return recordError('invalid_sale', 'Sale descriptor must be a plain object.');
    }
    if (hasUnsafeOwnKeys(saleInput)) {
      return recordError('forbidden_key', 'Sale descriptor contains forbidden prototype key.');
    }

    const vendorId = normalizeKey(saleInput.vendorId);
    if (!vendorId) {
      return recordError('invalid_vendor_id', 'vendorId must be a safe alphanumeric key.');
    }
    const vendor = vendors.get(vendorId);
    if (!vendor) {
      return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);
    }

    let sku = null;
    if (saleInput.skuId !== undefined && saleInput.skuId !== null) {
      const skuId = normalizeKey(saleInput.skuId);
      if (!skuId) {
        return recordError('invalid_sku_id', 'skuId must be a safe alphanumeric key.');
      }
      sku = skus.get(skuId) ?? null;
      if (!sku) {
        return recordError('unknown_sku', `SKU "${skuId}" is not registered.`);
      }
      if (sku.vendorId !== vendorId) {
        return recordError('vendor_sku_mismatch', `SKU "${skuId}" does not belong to vendor "${vendorId}".`);
      }
    }

    const quantity = saleInput.quantity !== undefined ? saleInput.quantity : 1;
    if (!isPosSafeInt(quantity, VENDOR_ECONOMICS_LIMITS.maxQuantity)) {
      return recordError('invalid_quantity', 'quantity must be a positive safe integer.');
    }

    if (sku && sku.stock < quantity) {
      return recordError('insufficient_stock', `Insufficient stock for SKU "${sku.id}" (${sku.stock} available).`);
    }

    const unitPrice = saleInput.unitPrice !== undefined ? saleInput.unitPrice : sku ? sku.unitPrice : null;
    if (!isPosSafeInt(unitPrice, VENDOR_ECONOMICS_LIMITS.maxPrice)) {
      return recordError('invalid_price', 'unitPrice must be a positive safe integer.');
    }

    const unitCost = saleInput.unitCost !== undefined ? saleInput.unitCost : sku ? sku.unitCost : 0;
    if (!isNonNegSafeInt(unitCost, VENDOR_ECONOMICS_LIMITS.maxUnitCost)) {
      return recordError('invalid_cost', 'unitCost must be a non-negative safe integer.');
    }

    const listingFeePerUnit =
      saleInput.listingFee !== undefined
        ? saleInput.listingFee
        : sku && sku.listingFeeOverride !== null
          ? sku.listingFeeOverride
          : vendor.listingFee;
    if (!isNonNegSafeInt(listingFeePerUnit, VENDOR_ECONOMICS_LIMITS.maxListingFee)) {
      return recordError('invalid_listing_fee', 'listingFee must be a non-negative safe integer.');
    }

    let targetNowMs = readClock();
    if (saleInput.atMs !== undefined) {
      if (typeof saleInput.atMs !== 'number' || !Number.isFinite(saleInput.atMs) || saleInput.atMs < 0) {
        return recordError('invalid_timestamp', 'atMs must be a finite non-negative number.');
      }
      targetNowMs = saleInput.atMs >= lastNowMs ? saleInput.atMs : lastNowMs;
    }
    if (targetNowMs > lastNowMs) advanceClockTo(targetNowMs);

    const city = getCityRecord(vendor.city);
    const taxMode = (sku && sku.taxModeOverride) || vendor.taxMode;
    const grossRevenue = unitPrice * quantity;
    if (!Number.isSafeInteger(grossRevenue)) {
      return recordError('credit_overflow', 'Gross revenue exceeds safe integer range.');
    }
    const taxCredits = calcTaxCredits(grossRevenue, city.taxBps);
    if (!Number.isSafeInteger(taxCredits)) {
      return recordError('credit_overflow', 'Tax credits exceed safe integer range.');
    }
    const buyerTotal = taxMode === 'buyer_pays' ? grossRevenue + taxCredits : grossRevenue;
    const sellerProceeds = taxMode === 'buyer_pays' ? grossRevenue : grossRevenue - taxCredits;
    const listingFeeTotal = listingFeePerUnit * quantity;
    const costTotal = unitCost * quantity;
    const netProfit = sellerProceeds - costTotal - listingFeeTotal;
    if (
      !Number.isSafeInteger(buyerTotal) ||
      !Number.isSafeInteger(sellerProceeds) ||
      !Number.isSafeInteger(listingFeeTotal) ||
      !Number.isSafeInteger(costTotal) ||
      !Number.isSafeInteger(netProfit)
    ) {
      return recordError('credit_overflow', 'Sale credit calculation exceeds safe integer range.');
    }

    if (
      (sku && (
        !Number.isSafeInteger(sku.unitsSold + quantity) ||
        !Number.isSafeInteger(sku.salesCount + 1) ||
        !Number.isSafeInteger(sku.lifetimeNetProfit + netProfit)
      )) ||
      !Number.isSafeInteger(vendor.totalSalesCount + 1) ||
      !Number.isSafeInteger(vendor.totalUnitsSold + quantity) ||
      !Number.isSafeInteger(vendor.totalGrossRevenue + grossRevenue) ||
      !Number.isSafeInteger(vendor.totalTaxCredits + taxCredits) ||
      !Number.isSafeInteger(vendor.totalListingFees + listingFeeTotal) ||
      !Number.isSafeInteger(vendor.totalCost + costTotal) ||
      !Number.isSafeInteger(vendor.totalNetProfit + netProfit) ||
      !Number.isSafeInteger(lifetimeSalesCount + 1) ||
      !Number.isSafeInteger(lifetimeUnitsSold + quantity) ||
      !Number.isSafeInteger(lifetimeGrossRevenue + grossRevenue) ||
      !Number.isSafeInteger(lifetimeTaxCredits + taxCredits) ||
      !Number.isSafeInteger(lifetimeListingFees + listingFeeTotal) ||
      !Number.isSafeInteger(lifetimeCost + costTotal) ||
      !Number.isSafeInteger(lifetimeNetProfit + netProfit)
    ) {
      return recordError('credit_overflow', 'Cumulative credit totals exceed safe integer range.');
    }

    if (sku) {
      sku.stock -= quantity;
      sku.unitsSold += quantity;
      sku.salesCount += 1;
      sku.lifetimeNetProfit += netProfit;
      sku.updatedAtMs = lastNowMs;
    }

    vendor.totalSalesCount += 1;
    vendor.totalUnitsSold += quantity;
    vendor.totalGrossRevenue += grossRevenue;
    vendor.totalTaxCredits += taxCredits;
    vendor.totalListingFees += listingFeeTotal;
    vendor.totalCost += costTotal;
    vendor.totalNetProfit += netProfit;
    vendor.updatedAtMs = lastNowMs;

    lifetimeSalesCount += 1;
    lifetimeUnitsSold += quantity;
    lifetimeGrossRevenue += grossRevenue;
    lifetimeTaxCredits += taxCredits;
    lifetimeListingFees += listingFeeTotal;
    lifetimeCost += costTotal;
    lifetimeNetProfit += netProfit;

    saleSeq += 1;
    const entry = {
      id: `sale_${saleSeq}`,
      vendorId: vendor.id,
      vendorName: vendor.name,
      skuId: sku ? sku.id : null,
      skuName: sku ? sku.name : sanitizeText(saleInput.itemName, 80, 'Direct Sale'),
      city: city.cityId,
      cityLabel: city.label,
      taxBps: city.taxBps,
      taxPercent: city.taxPercent,
      taxMode,
      buyerName: sanitizeText(saleInput.buyerName, 64, 'Customer'),
      quantity,
      unitPrice,
      unitCost,
      grossRevenue,
      taxCredits,
      buyerTotal,
      sellerProceeds,
      listingFeeTotal,
      costTotal,
      netProfit,
      timestampMs: lastNowMs,
    };

    ledger.push(entry);
    while (ledger.length > maxLedgerEntries) {
      ledger.shift();
    }

    lastError = null;
    emit();
    return ok({ entry: deepFreeze({ ...entry }) });
  }

  function tick(nowMsInput) {
    let targetNowMs;
    if (nowMsInput === undefined) {
      targetNowMs = readClock();
    } else {
      if (typeof nowMsInput !== 'number' || !Number.isFinite(nowMsInput) || nowMsInput < 0) {
        return recordError('invalid_timestamp', 'tick timestamp must be a finite non-negative number.');
      }
      targetNowMs = Math.trunc(nowMsInput);
    }

    if (targetNowMs > lastNowMs) {
      advanceClockTo(targetNowMs);
      emit();
    }
    lastError = null;
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (subscribers.size >= VENDOR_ECONOMICS_LIMITS.maxSubscribers) {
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
    lastNowMs = initialNowMs;
    saleSeq = 0;
    lastError = null;
    lifetimeSalesCount = 0;
    lifetimeUnitsSold = 0;
    lifetimeGrossRevenue = 0;
    lifetimeTaxCredits = 0;
    lifetimeListingFees = 0;
    lifetimeCost = 0;
    lifetimeNetProfit = 0;
    totalMaintenanceAccrued = 0;
    cities.clear();
    vendors.clear();
    skus.clear();
    ledger.length = 0;
    seedCitiesIfRequested();
    emit();
    return ok({ nowMs: lastNowMs });
  }

  return Object.freeze({
    addVendorProfile,
    removeVendorProfile,
    setCitySalesTax,
    addSkuMargin,
    removeSkuMargin,
    compareVendors,
    recordSale,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

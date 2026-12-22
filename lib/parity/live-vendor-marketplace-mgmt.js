// Live Vendor Marketplace, Maintenance Fees & Stock Analytics parity runtime.
// Reuses existing SWG parity modules:
//   - lib/parity/index.js (parseParityMessage)
//   - lib/parity/economy-messages.js (VENDOR_OWNER_RESULT_NAMES, AUCTION_RESULT_NAMES, parseIsVendorOwnerResponseMessage)
//   - lib/parity/ui-mediators-tier6.js (VendorHarvesterModel, SWG_VENDOR_TABS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//
// Pure, zero-host-path, browser/Node-safe ESM (zero node:* imports).

import { parseParityMessage } from './index.js';
import {
  VENDOR_OWNER_RESULT_NAMES,
  AUCTION_RESULT_NAMES,
  parseIsVendorOwnerResponseMessage,
} from './economy-messages.js';
import { VendorHarvesterModel, SWG_VENDOR_TABS } from './ui-mediators-tier6.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const MS_PER_HOUR = 3_600_000;
const TARGET_RUNWAY_HOURS = 168; // 7-day maintenance gauge target.
const MAX_CATEGORY_STATS = 64;

export const VENDOR_MARKETPLACE_LIMITS = Object.freeze({
  maxVendors: 32,
  maxVendorsCap: 128,
  maxListingsPerVendor: 100,
  maxListingsCap: 500,
  maxSalesHistory: 256,
  maxSalesHistoryCap: 2048,
  maxPrice: 1_000_000_000,
  maxStockPerListing: 100_000,
  maxMaintenanceBalance: 10_000_000_000,
  defaultMaintenanceRatePerHour: 250,
  defaultWarningRunwayMs: 24 * MS_PER_HOUR,
  defaultCriticalRunwayMs: 6 * MS_PER_HOUR,
  lowStockThreshold: 2,
  maxPacketBytes: 65_536,
  maxSubscribers: 64,
});

export const VENDOR_STATUS_LEVELS = Object.freeze([
  'healthy',
  'warning',
  'critical',
  'empty',
  'inactive',
]);

export const VENDOR_TAB_IDS = Object.freeze([
  'vendors',
  'inventory',
  'analytics',
]);

export const VENDOR_SORT_FIELDS = Object.freeze([
  'price',
  'stock',
  'name',
  'revenue',
  'sold',
  'updated',
]);

export const VENDOR_OWNER_RESULTS = VENDOR_OWNER_RESULT_NAMES;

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

function sanitizeCategory(input) {
  const cleaned = sanitizeText(input, 32, 'general').toLowerCase();
  if (!cleaned || isForbiddenKey(cleaned)) return 'general';
  return cleaned;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function clampNonNegFinite(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return Math.min(value, max);
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveOwnerResult(ownerResult, ownerResultName) {
  if (typeof ownerResult === 'number' && Number.isInteger(ownerResult)) {
    const name =
      ownerResult >= 0 && ownerResult < VENDOR_OWNER_RESULT_NAMES.length
        ? VENDOR_OWNER_RESULT_NAMES[ownerResult]
        : 'vor_UNKNOWN';
    return { code: ownerResult, name };
  }
  if (typeof ownerResultName === 'string') {
    const idx = VENDOR_OWNER_RESULT_NAMES.indexOf(ownerResultName);
    if (idx >= 0) return { code: idx, name: ownerResultName };
  }
  return null;
}

function resolveAuctionResult(result, resultName) {
  if (result === undefined && resultName === undefined) {
    return { code: 0, name: AUCTION_RESULT_NAMES[0] };
  }
  if (typeof result === 'number' && Number.isInteger(result)) {
    const name =
      result >= 0 && result < AUCTION_RESULT_NAMES.length
        ? AUCTION_RESULT_NAMES[result]
        : 'ar_UNKNOWN';
    return { code: result, name };
  }
  if (typeof resultName === 'string') {
    const idx = AUCTION_RESULT_NAMES.indexOf(resultName);
    if (idx >= 0) return { code: idx, name: resultName };
  }
  return null;
}

function defaultFilter() {
  return {
    search: '',
    category: 'all',
    status: 'all',
    tab: 'vendors',
    onlyOwned: false,
    sortBy: 'name',
    sortDir: 'asc',
  };
}

function hasUnsafeOwnKeys(obj) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenKey(keys[i])) return true;
  }
  return false;
}

export function createVendorMarketplaceMgmtRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  let clockFn = () => 0;
  let initialNowMs = null;
  if (typeof options.nowMs === 'function') {
    clockFn = options.nowMs;
  } else if (typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) && options.nowMs >= 0) {
    initialNowMs = options.nowMs;
    clockFn = () => lastNowMs;
  } else if (typeof options.clock === 'function') {
    clockFn = options.clock;
  }

  const maxVendors = clampInt(
    options.maxVendors,
    VENDOR_MARKETPLACE_LIMITS.maxVendors,
    1,
    VENDOR_MARKETPLACE_LIMITS.maxVendorsCap,
  );
  const defaultListingCap = clampInt(
    options.defaultListingCap ?? options.maxListingsPerVendor,
    VENDOR_MARKETPLACE_LIMITS.maxListingsPerVendor,
    1,
    VENDOR_MARKETPLACE_LIMITS.maxListingsCap,
  );
  const maxSalesHistory = clampInt(
    options.maxSalesHistory,
    VENDOR_MARKETPLACE_LIMITS.maxSalesHistory,
    1,
    VENDOR_MARKETPLACE_LIMITS.maxSalesHistoryCap,
  );
  const maxPrice = clampInt(
    options.maxPrice,
    VENDOR_MARKETPLACE_LIMITS.maxPrice,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const maxMaintenanceBalance = clampNonNegFinite(
    options.maxMaintenanceBalance,
    VENDOR_MARKETPLACE_LIMITS.maxMaintenanceBalance,
    Number.MAX_SAFE_INTEGER,
  );
  const defaultMaintenanceRatePerHour = clampNonNegFinite(
    options.defaultMaintenanceRatePerHour,
    VENDOR_MARKETPLACE_LIMITS.defaultMaintenanceRatePerHour,
    maxMaintenanceBalance,
  );
  const warningRunwayMs = clampNonNegFinite(
    options.warningRunwayMs,
    VENDOR_MARKETPLACE_LIMITS.defaultWarningRunwayMs,
    Number.MAX_SAFE_INTEGER,
  );
  const criticalRunwayMs = Math.min(
    warningRunwayMs,
    clampNonNegFinite(
      options.criticalRunwayMs,
      VENDOR_MARKETPLACE_LIMITS.defaultCriticalRunwayMs,
      Number.MAX_SAFE_INTEGER,
    ),
  );
  const lowStockThreshold = clampInt(
    options.lowStockThreshold,
    VENDOR_MARKETPLACE_LIMITS.lowStockThreshold,
    0,
    1000,
  );

  function readClock() {
    const raw = clockFn();
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      return raw;
    }
    return lastNowMs;
  }

  let lastNowMs = initialNowMs !== null ? initialNowMs : Math.max(0, Number.isFinite(clockFn()) ? clockFn() : 0);
  let selectedVendorId = null;
  let saleSeq = 0;
  let filter = defaultFilter();
  let lastError = null;
  let lastOwnerCheckMs = null;

  const vendors = new Map();
  const salesHistory = [];
  const subscribers = new Set();

  function getEffectiveNow(overrideNowMs) {
    if (overrideNowMs === undefined) {
      const c = readClock();
      return c >= lastNowMs ? c : lastNowMs;
    }
    if (typeof overrideNowMs !== 'number' || !Number.isFinite(overrideNowMs) || overrideNowMs < 0) {
      return null;
    }
    return overrideNowMs;
  }

  function createVendorRecord(id, nowMs) {
    return {
      id,
      name: `Vendor ${id}`,
      marketName: '',
      planet: 'unknown',
      location: 'unknown',
      isOwner: true,
      ownerResult: 0,
      ownerResultName: VENDOR_OWNER_RESULT_NAMES[0],
      result: 0,
      resultName: AUCTION_RESULT_NAMES[0],
      maxPageSize: 0,
      listingCap: defaultListingCap,
      maintenanceBalance: 0,
      maintenanceRatePerHour: defaultMaintenanceRatePerHour,
      totalDeposited: 0,
      totalMaintenanceSpent: 0,
      active: true,
      deactivatedReason: null,
      lastTickMs: nowMs,
      lastOwnerCheckMs: null,
      totalRevenue: 0,
      totalUnitsSold: 0,
      totalSalesCount: 0,
      listings: new Map(),
      categoryStats: new Map(),
      model: new VendorHarvesterModel(),
    };
  }

  function computeMaintenanceProjection(vendor, evalNowMs) {
    const rate = vendor.maintenanceRatePerHour;
    const elapsedMs = vendor.active && evalNowMs > vendor.lastTickMs ? evalNowMs - vendor.lastTickMs : 0;
    const projectedDrain = rate > 0 && elapsedMs > 0 ? (rate * elapsedMs) / MS_PER_HOUR : 0;
    const projectedBalance = Math.max(0, vendor.maintenanceBalance - projectedDrain);
    const runwayMs = rate <= 0 ? null : projectedBalance <= 0 ? 0 : (projectedBalance / rate) * MS_PER_HOUR;
    const runwayHours = runwayMs === null ? null : Math.round((runwayMs / MS_PER_HOUR) * 100) / 100;

    let maintenanceStatus = 'healthy';
    if (!vendor.active && vendor.deactivatedReason !== 'maintenance_depleted') {
      maintenanceStatus = 'inactive';
    } else if (projectedBalance <= 0 && rate > 0) {
      maintenanceStatus = 'empty';
    } else if (runwayMs !== null && runwayMs <= criticalRunwayMs) {
      maintenanceStatus = 'critical';
    } else if (runwayMs !== null && runwayMs <= warningRunwayMs) {
      maintenanceStatus = 'warning';
    }

    const targetBalance = rate > 0 ? Math.max(rate * TARGET_RUNWAY_HOURS, projectedBalance) : 0;
    const maintenanceRatio =
      rate <= 0
        ? 1
        : targetBalance > 0
          ? Math.max(0, Math.min(1, projectedBalance / targetBalance))
          : 0;

    return {
      projectedBalance: Math.round(projectedBalance * 100) / 100,
      runwayMs: runwayMs === null ? null : Math.round(runwayMs),
      runwayHours,
      maintenanceStatus,
      maintenanceWarning:
        maintenanceStatus === 'warning' ||
        maintenanceStatus === 'critical' ||
        maintenanceStatus === 'empty',
      maintenanceRatio: Math.round(maintenanceRatio * 10_000) / 10_000,
      active: vendor.active && (rate <= 0 || projectedBalance > 0),
    };
  }

  function snapshotListing(vendorId, vendorName, listing) {
    return {
      id: listing.id,
      vendorId,
      vendorName,
      name: listing.name,
      category: listing.category,
      description: listing.description,
      price: listing.price,
      previousPrice: listing.previousPrice,
      stock: listing.stock,
      forSale: listing.forSale,
      lowStock: listing.stock > 0 && listing.stock <= lowStockThreshold,
      outOfStock: listing.stock <= 0,
      unitsSold: listing.unitsSold,
      revenue: listing.revenue,
      listedAtMs: listing.listedAtMs,
      updatedAtMs: listing.updatedAtMs,
    };
  }

  function sortListings(items) {
    const dir = filter.sortDir === 'desc' ? -1 : 1;
    const field = filter.sortBy;
    items.sort((a, b) => {
      let cmp = 0;
      if (field === 'price') cmp = a.price - b.price;
      else if (field === 'stock') cmp = a.stock - b.stock;
      else if (field === 'revenue') cmp = a.revenue - b.revenue;
      else if (field === 'sold') cmp = a.unitsSold - b.unitsSold;
      else if (field === 'updated') cmp = a.updatedAtMs - b.updatedAtMs;
      else cmp = compareText(a.name.toLowerCase(), b.name.toLowerCase());
      if (cmp !== 0) return cmp * dir;
      return compareText(a.id, b.id);
    });
    return items;
  }

  function buildSnapshot(evalNowOverride) {
    const evalNowMs =
      typeof evalNowOverride === 'number' && Number.isFinite(evalNowOverride) && evalNowOverride >= 0
        ? evalNowOverride
        : lastNowMs;

    const vendorSnapshots = [];
    const globalCategoryStats = new Map();
    const categoriesSet = new Set();

    let totalListings = 0;
    let totalMaintenanceBalance = 0;
    let totalMaintenanceRatePerHour = 0;
    let warningVendorCount = 0;
    let criticalVendorCount = 0;
    let emptyVendorCount = 0;
    let ownedVendorCount = 0;
    let totalRevenue = 0;
    let totalUnitsSold = 0;
    let totalSalesCount = 0;
    let totalInventoryValue = 0;

    for (const vendor of vendors.values()) {
      const maint = computeMaintenanceProjection(vendor, evalNowMs);
      const modelSnap = vendor.model.getHarvesterSnapshot();
      let lowStockCount = 0;
      let outOfStockCount = 0;
      let inventoryValue = 0;
      const listingSnapshots = [];

      for (const listing of vendor.listings.values()) {
        categoriesSet.add(listing.category);
        if (listing.stock <= 0) outOfStockCount += 1;
        else if (listing.stock <= lowStockThreshold) lowStockCount += 1;
        inventoryValue += listing.price * listing.stock;
        listingSnapshots.push(snapshotListing(vendor.id, vendor.name, listing));
      }

      const vendorCategories = [];
      for (const [cat, stats] of vendor.categoryStats.entries()) {
        categoriesSet.add(cat);
        vendorCategories.push({
          category: cat,
          revenue: stats.revenue,
          unitsSold: stats.unitsSold,
          salesCount: stats.salesCount,
          share: vendor.totalRevenue > 0 ? Math.round((stats.revenue / vendor.totalRevenue) * 10_000) / 10_000 : 0,
        });
        const g = globalCategoryStats.get(cat) ?? { revenue: 0, unitsSold: 0, salesCount: 0 };
        g.revenue += stats.revenue;
        g.unitsSold += stats.unitsSold;
        g.salesCount += stats.salesCount;
        globalCategoryStats.set(cat, g);
      }
      vendorCategories.sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold || compareText(a.category, b.category));

      const listingsCount = vendor.listings.size;
      totalListings += listingsCount;
      totalMaintenanceBalance += maint.projectedBalance;
      totalMaintenanceRatePerHour += vendor.maintenanceRatePerHour;
      totalRevenue += vendor.totalRevenue;
      totalUnitsSold += vendor.totalUnitsSold;
      totalSalesCount += vendor.totalSalesCount;
      totalInventoryValue += inventoryValue;
      if (vendor.isOwner) ownedVendorCount += 1;
      if (maint.maintenanceStatus === 'warning') warningVendorCount += 1;
      else if (maint.maintenanceStatus === 'critical') criticalVendorCount += 1;
      else if (maint.maintenanceStatus === 'empty') emptyVendorCount += 1;

      vendorSnapshots.push({
        id: vendor.id,
        name: vendor.name,
        marketName: vendor.marketName,
        planet: vendor.planet,
        location: vendor.location,
        isOwner: modelSnap.isVendorOwner,
        ownerResult: vendor.ownerResult,
        ownerResultName: vendor.ownerResultName,
        result: vendor.result,
        resultName: vendor.resultName,
        maxPageSize: vendor.maxPageSize,
        active: maint.active,
        deactivatedReason: vendor.deactivatedReason,
        listingCap: vendor.listingCap,
        listingsCount,
        listingCapRatio:
          vendor.listingCap > 0 ? Math.round((listingsCount / vendor.listingCap) * 10_000) / 10_000 : 0,
        maintenanceBalance: maint.projectedBalance,
        maintenanceRatePerHour: vendor.maintenanceRatePerHour,
        totalDeposited: vendor.totalDeposited,
        totalMaintenanceSpent: Math.round(vendor.totalMaintenanceSpent * 100) / 100,
        runwayMs: maint.runwayMs,
        runwayHours: maint.runwayHours,
        maintenanceStatus: maint.maintenanceStatus,
        maintenanceWarning: maint.maintenanceWarning,
        maintenanceRatio: maint.maintenanceRatio,
        lowStockCount,
        outOfStockCount,
        inventoryValue,
        totalRevenue: vendor.totalRevenue,
        totalUnitsSold: vendor.totalUnitsSold,
        totalSalesCount: vendor.totalSalesCount,
        lastOwnerCheckMs: vendor.lastOwnerCheckMs,
        topCategories: vendorCategories,
        listings: listingSnapshots,
      });
    }

    vendorSnapshots.sort((a, b) => compareText(a.name.toLowerCase(), b.name.toLowerCase()) || compareText(a.id, b.id));

    const searchLower = filter.search.toLowerCase();
    const filteredVendors = vendorSnapshots.filter((v) => {
      if (filter.onlyOwned && !v.isOwner) return false;
      if (filter.status !== 'all' && v.maintenanceStatus !== filter.status) return false;
      if (searchLower) {
        const hay = `${v.id} ${v.name} ${v.marketName} ${v.planet} ${v.location}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const sourceVendorsForListings = selectedVendorId
      ? vendorSnapshots.filter((v) => v.id === selectedVendorId)
      : vendorSnapshots;
    const filteredListings = [];
    for (const v of sourceVendorsForListings) {
      for (const item of v.listings) {
        if (filter.category !== 'all' && item.category !== filter.category) continue;
        if (searchLower) {
          const hay = `${item.id} ${item.name} ${item.category} ${item.description}`.toLowerCase();
          if (!hay.includes(searchLower)) continue;
        }
        filteredListings.push(item);
      }
    }
    sortListings(filteredListings);

    const topCategories = [];
    for (const [category, stats] of globalCategoryStats.entries()) {
      topCategories.push({
        category,
        revenue: stats.revenue,
        unitsSold: stats.unitsSold,
        salesCount: stats.salesCount,
        share: totalRevenue > 0 ? Math.round((stats.revenue / totalRevenue) * 10_000) / 10_000 : 0,
      });
    }
    topCategories.sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold || compareText(a.category, b.category));

    const recentSales = salesHistory.slice().reverse();
    const selectedVendor = vendorSnapshots.find((v) => v.id === selectedVendorId) ?? null;

    return deepFreeze({
      nowMs: evalNowMs,
      selectedVendorId,
      selectedVendor,
      vendorCount: vendorSnapshots.length,
      maxVendors,
      warningRunwayMs,
      criticalRunwayMs,
      lastOwnerCheckMs,
      lastError,
      filter: { ...filter },
      categories: [...categoriesSet].sort(compareText),
      supportedVendorTabs: SWG_VENDOR_TABS,
      vendors: vendorSnapshots,
      filteredVendors,
      filteredListings,
      analytics: {
        totalRevenue,
        totalUnitsSold,
        totalSalesCount,
        averageOrderValue: totalSalesCount > 0 ? Math.round((totalRevenue / totalSalesCount) * 100) / 100 : 0,
        totalListings,
        totalInventoryValue,
        totalMaintenanceBalance: Math.round(totalMaintenanceBalance * 100) / 100,
        totalMaintenanceRatePerHour: Math.round(totalMaintenanceRatePerHour * 100) / 100,
        warningVendorCount,
        criticalVendorCount,
        emptyVendorCount,
        ownedVendorCount,
        topCategories,
        recentSales,
      },
    });
  }

  function notifySubscribers(snap) {
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Keep runtime resilient to faulty subscriber callbacks.
      }
    }
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(lastNowMs);
    notifySubscribers(snap);
  }

  function recordError(code, error) {
    lastError = { code, error };
    return fail(code, error);
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) {
      return recordError('invalid_message', 'Message must be a plain object.');
    }
    if (hasUnsafeOwnKeys(msg)) {
      return recordError('forbidden_key', 'Message contains forbidden prototype key.');
    }
    if (msg.type !== 'IsVendorOwnerResponseMessage') {
      return recordError('unsupported_message', `Unsupported message type: ${sanitizeText(msg.type, 48, 'unknown')}.`);
    }

    const vendorId = normalizeKey(msg.containerId);
    if (!vendorId) {
      return recordError('invalid_vendor_id', 'Invalid vendor containerId.');
    }

    const ownerInfo = resolveOwnerResult(msg.ownerResult, msg.ownerResultName);
    if (!ownerInfo) {
      return recordError('invalid_owner_result', 'Invalid IsVendorOwnerResponseMessage ownerResult.');
    }
    const auctionInfo = resolveAuctionResult(msg.result, msg.resultName);
    if (!auctionInfo) {
      return recordError('invalid_result', 'Invalid IsVendorOwnerResponseMessage result.');
    }

    if (msg.maxPageSize !== undefined && (typeof msg.maxPageSize !== 'number' || !Number.isFinite(msg.maxPageSize) || msg.maxPageSize < 0)) {
      return recordError('invalid_page_size', 'maxPageSize must be a finite non-negative number.');
    }

    const nowMs = getEffectiveNow();
    if (nowMs !== null && nowMs > lastNowMs) lastNowMs = nowMs;

    let vendor = vendors.get(vendorId);
    if (!vendor) {
      if (vendors.size >= maxVendors) {
        return recordError('max_vendors_reached', `Maximum vendor cap (${maxVendors}) reached.`);
      }
      vendor = createVendorRecord(vendorId, lastNowMs);
      vendors.set(vendorId, vendor);
    }

    const marketName = sanitizeText(msg.marketName, 64, vendor.marketName);
    const isOwner = auctionInfo.code === 0 && ownerInfo.code === 0;
    vendor.marketName = marketName;
    if (marketName) vendor.name = marketName;
    vendor.ownerResult = ownerInfo.code;
    vendor.ownerResultName = ownerInfo.name;
    vendor.result = auctionInfo.code;
    vendor.resultName = auctionInfo.name;
    vendor.isOwner = isOwner;
    if (msg.maxPageSize !== undefined) {
      vendor.maxPageSize = Math.trunc(msg.maxPageSize);
    }
    vendor.lastOwnerCheckMs = lastNowMs;
    vendor.model.setVendorOwner(isOwner);
    lastOwnerCheckMs = lastNowMs;

    if (!selectedVendorId) {
      selectedVendorId = vendorId;
    }

    lastError = null;
    emit();
    return ok({
      type: 'IsVendorOwnerResponseMessage',
      vendorId,
      isOwner,
      ownerResult: ownerInfo.code,
      ownerResultName: ownerInfo.name,
      result: auctionInfo.code,
      resultName: auctionInfo.name,
      marketName: vendor.marketName,
      maxPageSize: vendor.maxPageSize,
    });
  }

  function applyPacket(bytes) {
    if (!(bytes instanceof Uint8Array)) {
      return recordError('invalid_packet', 'Packet must be a Uint8Array.');
    }
    if (bytes.byteLength < 6 || bytes.byteLength > VENDOR_MARKETPLACE_LIMITS.maxPacketBytes) {
      return recordError('invalid_packet_size', 'Packet length is out of allowed bounds.');
    }

    let parsed;
    try {
      parsed = parseParityMessage(bytes);
    } catch {
      // Fall back to direct IsVendorOwnerResponseMessage check for exact protocol diagnostics.
      try {
        parsed = parseIsVendorOwnerResponseMessage(bytes);
      } catch {
        return recordError('malformed_packet', 'Failed to decode economy packet.');
      }
    }

    if (!parsed) {
      return recordError('unsupported_packet', 'Packet opcode is not supported.');
    }
    return applyMessage(parsed);
  }

  function registerVendor(v) {
    if (!isPlainObject(v)) {
      return recordError('invalid_vendor', 'Vendor descriptor must be a plain object.');
    }
    if (hasUnsafeOwnKeys(v)) {
      return recordError('forbidden_key', 'Vendor descriptor contains forbidden prototype key.');
    }
    const rawId = v.id ?? v.vendorId ?? v.containerId;
    const vendorId = normalizeKey(rawId);
    if (!vendorId) {
      return recordError('invalid_vendor_id', 'Vendor id must be a safe alphanumeric key.');
    }

    if (v.maintenanceBalance !== undefined && (typeof v.maintenanceBalance !== 'number' || !Number.isFinite(v.maintenanceBalance) || v.maintenanceBalance < 0)) {
      return recordError('invalid_maintenance', 'maintenanceBalance must be a finite non-negative number.');
    }
    if (v.maintenanceRatePerHour !== undefined && (typeof v.maintenanceRatePerHour !== 'number' || !Number.isFinite(v.maintenanceRatePerHour) || v.maintenanceRatePerHour < 0)) {
      return recordError('invalid_maintenance_rate', 'maintenanceRatePerHour must be a finite non-negative number.');
    }
    if (v.listingCap !== undefined && (typeof v.listingCap !== 'number' || !Number.isFinite(v.listingCap) || !Number.isInteger(v.listingCap) || v.listingCap <= 0)) {
      return recordError('invalid_listing_cap', 'listingCap must be a positive finite integer.');
    }

    const exists = vendors.has(vendorId);
    if (!exists && vendors.size >= maxVendors) {
      return recordError('max_vendors_reached', `Maximum vendor cap (${maxVendors}) reached.`);
    }

    const nowMs = getEffectiveNow();
    if (nowMs !== null && nowMs > lastNowMs) lastNowMs = nowMs;

    const vendor = exists ? vendors.get(vendorId) : createVendorRecord(vendorId, lastNowMs);
    if (exists) {
      drainVendorMaintenance(vendor, lastNowMs);
    }
    if (v.name !== undefined) vendor.name = sanitizeText(v.name, 64, vendor.name);
    if (v.marketName !== undefined) vendor.marketName = sanitizeText(v.marketName, 64, vendor.marketName);
    if (v.planet !== undefined) vendor.planet = sanitizeText(v.planet, 32, 'unknown').toLowerCase();
    if (v.location !== undefined) vendor.location = sanitizeText(v.location, 64, 'unknown');
    if (v.listingCap !== undefined) {
      vendor.listingCap = clampInt(v.listingCap, defaultListingCap, 1, VENDOR_MARKETPLACE_LIMITS.maxListingsCap);
    }
    if (v.maintenanceBalance !== undefined) {
      vendor.maintenanceBalance = Math.min(maxMaintenanceBalance, v.maintenanceBalance);
    }
    if (v.maintenanceRatePerHour !== undefined) {
      vendor.maintenanceRatePerHour = Math.min(maxMaintenanceBalance, v.maintenanceRatePerHour);
    }
    if (v.active !== undefined) {
      vendor.active = Boolean(v.active);
      vendor.deactivatedReason = vendor.active ? null : sanitizeText(v.deactivatedReason, 32, 'manual');
    }
    if (v.isOwner !== undefined) {
      vendor.isOwner = Boolean(v.isOwner);
      vendor.ownerResult = vendor.isOwner ? 0 : 1;
      vendor.ownerResultName = vendor.isOwner ? VENDOR_OWNER_RESULT_NAMES[0] : VENDOR_OWNER_RESULT_NAMES[1];
    } else if (!exists) {
      vendor.isOwner = true;
    }
    if (v.maxPageSize !== undefined && typeof v.maxPageSize === 'number' && Number.isFinite(v.maxPageSize) && v.maxPageSize >= 0) {
      vendor.maxPageSize = Math.trunc(v.maxPageSize);
    }
    vendor.model.setVendorOwner(vendor.isOwner);
    vendor.lastTickMs = lastNowMs;

    if (!exists) {
      vendors.set(vendorId, vendor);
    }
    if (!selectedVendorId) {
      selectedVendorId = vendorId;
    }

    lastError = null;
    emit();
    return ok({ vendorId, isOwner: vendor.isOwner, listingCap: vendor.listingCap });
  }

  function selectVendor(id) {
    const vendorId = normalizeKey(id);
    if (!vendorId) {
      return recordError('invalid_vendor_id', 'Invalid vendor id.');
    }
    if (!vendors.has(vendorId)) {
      return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);
    }
    selectedVendorId = vendorId;
    lastError = null;
    emit();
    return ok({ selectedVendorId });
  }

  function listItem(vendorIdRaw, item) {
    const vendorId = normalizeKey(vendorIdRaw);
    if (!vendorId) return recordError('invalid_vendor_id', 'Invalid vendor id.');
    const vendor = vendors.get(vendorId);
    if (!vendor) return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);
    if (!vendor.isOwner) return recordError('not_owner', 'Only the vendor owner can list items.');
    if (!isPlainObject(item)) return recordError('invalid_item', 'Item must be a plain object.');
    if (hasUnsafeOwnKeys(item)) return recordError('forbidden_key', 'Item contains forbidden prototype key.');

    const itemId = normalizeKey(item.id ?? item.itemId ?? item.key);
    if (!itemId) return recordError('invalid_item_id', 'Item id must be a safe alphanumeric key.');

    const rawPrice = item.price;
    if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || !Number.isSafeInteger(rawPrice) || rawPrice <= 0 || rawPrice > maxPrice) {
      return recordError('invalid_price', `Price must be an integer between 1 and ${maxPrice}.`);
    }

    const rawStock = item.stock ?? item.quantity ?? 1;
    if (
      typeof rawStock !== 'number' ||
      !Number.isFinite(rawStock) ||
      !Number.isSafeInteger(rawStock) ||
      rawStock < 0 ||
      rawStock > VENDOR_MARKETPLACE_LIMITS.maxStockPerListing
    ) {
      return recordError('invalid_stock', `Stock must be an integer between 0 and ${VENDOR_MARKETPLACE_LIMITS.maxStockPerListing}.`);
    }

    const exists = vendor.listings.has(itemId);
    if (!exists && vendor.listings.size >= vendor.listingCap) {
      return recordError('listing_cap_reached', `Vendor listing cap (${vendor.listingCap}) reached.`);
    }

    const nowMs = getEffectiveNow();
    if (nowMs !== null && nowMs > lastNowMs) lastNowMs = nowMs;

    const prev = exists ? vendor.listings.get(itemId) : null;
    const name = sanitizeText(item.name, 64, prev?.name ?? itemId);
    const category = item.category !== undefined ? sanitizeCategory(item.category) : (prev?.category ?? 'general');
    const description = item.description !== undefined ? sanitizeText(item.description, 160, '') : (prev?.description ?? '');
    const forSale = item.forSale !== undefined ? Boolean(item.forSale) && rawStock > 0 : rawStock > 0;

    const modelEntry = vendor.model.upsertVendorItem({
      key: itemId,
      name,
      price: rawPrice,
      stock: rawStock,
      forSale,
    });
    if (!modelEntry) {
      return recordError('model_rejected', 'Vendor item was rejected by state model.');
    }

    const entry = {
      id: itemId,
      name: modelEntry.name,
      category,
      description,
      price: modelEntry.price,
      previousPrice: prev ? prev.price : modelEntry.price,
      stock: modelEntry.stock,
      forSale: modelEntry.forSale,
      unitsSold: prev ? prev.unitsSold : 0,
      revenue: prev ? prev.revenue : 0,
      listedAtMs: prev ? prev.listedAtMs : lastNowMs,
      updatedAtMs: lastNowMs,
    };
    vendor.listings.set(itemId, entry);

    lastError = null;
    emit();
    return ok({ vendorId, itemId, listing: deepFreeze(snapshotListing(vendorId, vendor.name, entry)) });
  }

  function removeListing(vendorIdRaw, itemIdRaw) {
    const vendorId = normalizeKey(vendorIdRaw);
    if (!vendorId) return recordError('invalid_vendor_id', 'Invalid vendor id.');
    const vendor = vendors.get(vendorId);
    if (!vendor) return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);
    if (!vendor.isOwner) return recordError('not_owner', 'Only the vendor owner can remove listings.');

    const itemId = normalizeKey(itemIdRaw);
    if (!itemId) return recordError('invalid_item_id', 'Invalid item id.');
    const existing = vendor.listings.get(itemId);
    if (!existing) return recordError('unknown_item', `Item "${itemId}" not found on vendor "${vendorId}".`);

    vendor.listings.delete(itemId);
    vendor.model.upsertVendorItem({
      key: itemId,
      name: existing.name,
      price: existing.price,
      stock: 0,
      forSale: false,
    });

    lastError = null;
    emit();
    return ok({ vendorId, itemId });
  }

  function setPrice(vendorIdRaw, itemIdRaw, price) {
    const vendorId = normalizeKey(vendorIdRaw);
    if (!vendorId) return recordError('invalid_vendor_id', 'Invalid vendor id.');
    const vendor = vendors.get(vendorId);
    if (!vendor) return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);

    const itemId = normalizeKey(itemIdRaw);
    if (!itemId) return recordError('invalid_item_id', 'Invalid item id.');
    const existing = vendor.listings.get(itemId);
    if (!existing) return recordError('unknown_item', `Item "${itemId}" not found on vendor "${vendorId}".`);

    if (typeof price !== 'number' || !Number.isFinite(price) || !Number.isSafeInteger(price) || price <= 0 || price > maxPrice) {
      return recordError('invalid_price', `Price must be an integer between 1 and ${maxPrice}.`);
    }

    const res = vendor.model.setVendorItemPrice(itemId, price);
    if (!res.ok) {
      return recordError(res.code, res.error);
    }

    const nowMs = getEffectiveNow();
    if (nowMs !== null && nowMs > lastNowMs) lastNowMs = nowMs;

    const previousPrice = existing.price;
    existing.previousPrice = previousPrice;
    existing.price = res.price;
    existing.updatedAtMs = lastNowMs;

    lastError = null;
    emit();
    return ok({ vendorId, itemId, price: res.price, previousPrice });
  }

  function depositMaintenance(vendorIdRaw, credits) {
    const vendorId = normalizeKey(vendorIdRaw);
    if (!vendorId) return recordError('invalid_vendor_id', 'Invalid vendor id.');
    const vendor = vendors.get(vendorId);
    if (!vendor) return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);
    if (typeof credits !== 'number' || !Number.isFinite(credits) || !Number.isSafeInteger(credits) || credits <= 0) {
      return recordError('invalid_credits', 'Deposit credits must be a positive finite integer.');
    }

    const nowMs = getEffectiveNow();
    if (nowMs !== null && nowMs > lastNowMs) lastNowMs = nowMs;
    drainVendorMaintenance(vendor, lastNowMs);

    const nextBalance = vendor.maintenanceBalance + credits;
    if (!Number.isFinite(nextBalance) || nextBalance > maxMaintenanceBalance) {
      return recordError('maintenance_cap_exceeded', `Maintenance balance cannot exceed ${maxMaintenanceBalance}.`);
    }

    vendor.maintenanceBalance = nextBalance;
    vendor.totalDeposited += credits;
    if (!vendor.active && vendor.deactivatedReason === 'maintenance_depleted' && vendor.maintenanceBalance > 0) {
      vendor.active = true;
      vendor.deactivatedReason = null;
    }

    lastError = null;
    emit();
    return ok({ vendorId, deposited: credits, maintenanceBalance: vendor.maintenanceBalance });
  }

  function recordSale(vendorIdRaw, itemIdRaw, qty = 1) {
    const vendorId = normalizeKey(vendorIdRaw);
    if (!vendorId) return recordError('invalid_vendor_id', 'Invalid vendor id.');
    const vendor = vendors.get(vendorId);
    if (!vendor) return recordError('unknown_vendor', `Vendor "${vendorId}" is not registered.`);

    const nowMs = getEffectiveNow();
    if (nowMs !== null && nowMs > lastNowMs) lastNowMs = nowMs;
    drainVendorMaintenance(vendor, lastNowMs);

    if (!vendor.active || (vendor.maintenanceBalance <= 0 && vendor.maintenanceRatePerHour > 0)) {
      return recordError('vendor_inactive', `Vendor "${vendorId}" is inactive or depleted.`);
    }

    const itemId = normalizeKey(itemIdRaw);
    if (!itemId) return recordError('invalid_item_id', 'Invalid item id.');
    const listing = vendor.listings.get(itemId);
    if (!listing) return recordError('unknown_item', `Item "${itemId}" not found on vendor "${vendorId}".`);

    if (typeof qty !== 'number' || !Number.isFinite(qty) || !Number.isSafeInteger(qty) || qty <= 0) {
      return recordError('invalid_quantity', 'Sale quantity must be a positive finite integer.');
    }

    const check = vendor.model.validateVendorPurchase(itemId, qty);
    if (!check.ok) {
      return recordError(check.code, check.error);
    }

    const totalRevenueNext = vendor.totalRevenue + check.totalPrice;
    if (!Number.isSafeInteger(totalRevenueNext)) {
      return recordError('revenue_overflow', 'Revenue total exceeds safe integer bounds.');
    }

    listing.stock -= qty;
    listing.forSale = listing.stock > 0;
    listing.unitsSold += qty;
    listing.revenue += check.totalPrice;
    listing.updatedAtMs = lastNowMs;

    vendor.model.upsertVendorItem({
      key: itemId,
      name: listing.name,
      price: listing.price,
      stock: listing.stock,
      forSale: listing.forSale,
    });

    vendor.totalRevenue = totalRevenueNext;
    vendor.totalUnitsSold += qty;
    vendor.totalSalesCount += 1;

    let statsCategory = listing.category;
    if (
      !vendor.categoryStats.has(statsCategory)
      && vendor.categoryStats.size >= MAX_CATEGORY_STATS - (vendor.categoryStats.has('other') ? 0 : 1)
    ) {
      statsCategory = 'other';
    }
    const catStats = vendor.categoryStats.get(statsCategory) ?? { revenue: 0, unitsSold: 0, salesCount: 0 };
    catStats.revenue += check.totalPrice;
    catStats.unitsSold += qty;
    catStats.salesCount += 1;
    vendor.categoryStats.set(statsCategory, catStats);

    saleSeq += 1;
    const saleRecord = {
      id: `sale_${saleSeq}`,
      vendorId,
      vendorName: vendor.name,
      itemId,
      itemName: listing.name,
      category: listing.category,
      unitPrice: listing.price,
      quantity: qty,
      totalPrice: check.totalPrice,
      timestampMs: lastNowMs,
    };
    salesHistory.push(saleRecord);
    if (salesHistory.length > maxSalesHistory) {
      salesHistory.splice(0, salesHistory.length - maxSalesHistory);
    }

    lastError = null;
    emit();
    return ok({
      vendorId,
      itemId,
      quantity: qty,
      unitPrice: listing.price,
      totalPrice: check.totalPrice,
      remainingStock: listing.stock,
      saleId: saleRecord.id,
    });
  }

  function setFilter(nextFilter) {
    if (!isPlainObject(nextFilter)) {
      return recordError('invalid_filter', 'Filter must be a plain object.');
    }
    if (hasUnsafeOwnKeys(nextFilter)) {
      return recordError('forbidden_key', 'Filter contains forbidden prototype key.');
    }

    const next = { ...filter };
    if (nextFilter.search !== undefined) {
      next.search = sanitizeText(nextFilter.search, 64, '');
    }
    if (nextFilter.category !== undefined) {
      const cat = sanitizeText(nextFilter.category, 32, 'all').toLowerCase();
      next.category = !cat || isForbiddenKey(cat) ? 'all' : cat;
    }
    if (nextFilter.status !== undefined) {
      const st = String(nextFilter.status);
      if (st === 'all' || VENDOR_STATUS_LEVELS.includes(st)) {
        next.status = st;
      } else {
        return recordError('invalid_status_filter', `Unknown status filter: ${sanitizeText(st, 24, 'invalid')}.`);
      }
    }
    if (nextFilter.tab !== undefined) {
      const tab = String(nextFilter.tab);
      if (VENDOR_TAB_IDS.includes(tab)) {
        next.tab = tab;
      } else {
        return recordError('invalid_tab', `Unknown tab: ${sanitizeText(tab, 24, 'invalid')}.`);
      }
    }
    if (nextFilter.onlyOwned !== undefined) {
      next.onlyOwned = Boolean(nextFilter.onlyOwned);
    }
    if (nextFilter.sortBy !== undefined) {
      const sb = String(nextFilter.sortBy);
      if (VENDOR_SORT_FIELDS.includes(sb)) {
        next.sortBy = sb;
      } else {
        return recordError('invalid_sort', `Unknown sort field: ${sanitizeText(sb, 24, 'invalid')}.`);
      }
    }
    if (nextFilter.sortDir !== undefined) {
      next.sortDir = nextFilter.sortDir === 'desc' ? 'desc' : 'asc';
    }
    filter = next;

    lastError = null;
    emit();
    return ok({ filter: Object.freeze({ ...filter }) });
  }

  function drainVendorMaintenance(vendor, effectiveNow) {
    const dtMs = Math.max(0, effectiveNow - vendor.lastTickMs);
    if (vendor.active && vendor.maintenanceRatePerHour > 0 && dtMs > 0) {
      const drain = (vendor.maintenanceRatePerHour * dtMs) / MS_PER_HOUR;
      const actualDrain = Math.min(vendor.maintenanceBalance, drain);
      vendor.maintenanceBalance = Math.max(0, vendor.maintenanceBalance - drain);
      vendor.totalMaintenanceSpent += actualDrain;
      if (vendor.maintenanceBalance <= 0) {
        vendor.maintenanceBalance = 0;
        vendor.active = false;
        vendor.deactivatedReason = 'maintenance_depleted';
      }
    }
    vendor.lastTickMs = effectiveNow;
  }

  function tick(nowMs) {
    const evalNow = getEffectiveNow(nowMs);
    if (evalNow === null) {
      return recordError('invalid_timestamp', 'tick(nowMs) requires a finite non-negative number.');
    }

    const effectiveNow = evalNow < lastNowMs ? lastNowMs : evalNow;
    for (const vendor of vendors.values()) {
      drainVendorMaintenance(vendor, effectiveNow);
    }

    lastNowMs = effectiveNow;
    lastError = null;
    const snap = buildSnapshot(effectiveNow);
    notifySubscribers(snap);
    return snap;
  }

  function getSnapshot(nowMs) {
    if (nowMs === undefined) {
      return buildSnapshot(lastNowMs);
    }
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs < 0) {
      return buildSnapshot(lastNowMs);
    }
    return buildSnapshot(nowMs < lastNowMs ? lastNowMs : nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (subscribers.size >= VENDOR_MARKETPLACE_LIMITS.maxSubscribers) {
      throw new RangeError('Maximum subscriber limit reached');
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    vendors.clear();
    salesHistory.length = 0;
    selectedVendorId = null;
    saleSeq = 0;
    filter = defaultFilter();
    lastError = null;
    lastOwnerCheckMs = null;
    lastNowMs = initialNowMs !== null ? initialNowMs : Math.max(0, Number.isFinite(clockFn()) ? clockFn() : 0);
    emit();
    return ok({ reset: true });
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    registerVendor,
    selectVendor,
    listItem,
    removeListing,
    setPrice,
    depositMaintenance,
    recordSale,
    setFilter,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

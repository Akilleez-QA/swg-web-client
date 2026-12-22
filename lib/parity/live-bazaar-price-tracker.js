// Classic SWG Source Galactic Bazaar Price History, Trend & Deal Alert Tracker.
// Wires existing SWG Source parity modules:
//   - lib/parity/economy-messages.js (BazaarSurveyModel, AUCTION_SEARCH_TYPES, AUCTION_FLAGS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE, sanitizeMacroText)
//   - lib/parity/index.js (getParityWireOwner, parseParityMessage)
//
// Pure browser ES module: zero node:* imports, zero Math.random, zero wall-clock fallback.

import {
  BazaarSurveyModel,
  AUCTION_SEARCH_TYPES,
  AUCTION_FLAGS,
} from './economy-messages.js';
import { SAFE_KEY_RE, sanitizeMacroText } from './ui-mediators.js';
import { getParityWireOwner, parseParityMessage } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const COMMODITY_KEY_RE = /^[a-z0-9_.:-]{1,64}$/;
const ALERT_ID_RE = /^[a-z0-9_.:-]{1,64}$/i;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

export const BAZAAR_PRICE_TRACKER_LIMITS = Object.freeze({
  maxCommodities: 64,
  maxCommoditiesCap: 256,
  maxHistoryPerCommodity: 100,
  maxHistoryPerCommodityCap: 500,
  maxAlerts: 64,
  maxAlertsCap: 256,
  maxTriggeredAlerts: 128,
  maxTriggeredAlertsCap: 512,
  maxDedupKeys: 1024,
  maxPrice: 2_000_000_000,
  maxQuantity: 1_000_000,
  maxListingTtlMs: 30 * 24 * MS_PER_HOUR,
  defaultListingTtlMs: 24 * MS_PER_HOUR,
  defaultEmaAlpha: 0.3,
  maxTextLength: 64,
  maxListingsPerSnapshot: 200,
  maxSubscribers: 64,
});

export const PRICE_ALERT_RULES = Object.freeze([
  'below',
  'above',
  'pct_drop',
]);

export const BAZAAR_PLANETS = Object.freeze([
  'all',
  'tatooine',
  'naboo',
  'corellia',
  'talus',
  'rori',
  'dathomir',
  'endor',
  'yavin4',
  'lok',
  'dantooine',
]);

export const BAZAAR_TRACKER_TABS = Object.freeze([
  'history',
  'alerts',
  'record',
]);

const VALID_ALERT_RULES = new Set(PRICE_ALERT_RULES);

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

function hasUnsafeOwnKey(obj) {
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenKey(keys[i])) return true;
  }
  return false;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

function normalizeCommodityKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || isForbiddenKey(trimmed)) return null;
  if (!COMMODITY_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizePlanet(raw, { allowAll = false, fallback = null } = {}) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || isForbiddenKey(trimmed)) return null;
  if (!SAFE_KEY_RE.test(trimmed)) return null;
  if (trimmed === 'all' && !allowAll) return null;
  return trimmed;
}

function normalizeCommodityFilter(raw) {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (isForbiddenKey(trimmed)) return null;
  if (!trimmed || trimmed === 'all') return '';
  return sanitizeMacroText(trimmed, BAZAAR_PRICE_TRACKER_LIMITS.maxTextLength).toLowerCase();
}

function normalizeAlertId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || isForbiddenKey(trimmed) || !ALERT_ID_RE.test(trimmed)) return null;
  return trimmed;
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundTo(value, decimals = 4) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function computeStatsFromEntries(commodity, label, planet, entries, emaAlpha) {
  const count = entries.length;
  if (count === 0) {
    return {
      commodity,
      label,
      planet,
      count: 0,
      min: null,
      max: null,
      mean: null,
      median: null,
      ema: null,
      baseline: null,
      latest: null,
      pctChangeVsBaseline: null,
      spread: null,
      trendDirection: 'none',
      totalQuantity: 0,
      planets: [],
      history: [],
    };
  }

  const prices = new Array(count);
  let min = entries[0].price;
  let max = entries[0].price;
  let sum = 0;
  let totalQuantity = 0;
  let ema = entries[0].price;
  const planetSet = new Set();

  for (let i = 0; i < count; i += 1) {
    const e = entries[i];
    const p = e.price;
    prices[i] = p;
    if (p < min) min = p;
    if (p > max) max = p;
    sum += p;
    totalQuantity += e.quantity;
    if (i > 0) {
      ema = emaAlpha * p + (1 - emaAlpha) * ema;
    }
    planetSet.add(e.planet);
  }

  const sorted = [...prices].sort((a, b) => a - b);
  const mid = Math.floor(count / 2);
  const median = count % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const mean = sum / count;
  const baseline = prices[0];
  const latest = prices[count - 1];
  const spread = max - min;
  const pctChangeVsBaseline = baseline > 0 ? ((latest - baseline) / baseline) * 100 : 0;

  let trendDirection = 'flat';
  const delta = latest - ema;
  const epsilon = Math.max(1e-6, Math.abs(ema) * 1e-4);
  if (delta > epsilon) trendDirection = 'up';
  else if (delta < -epsilon) trendDirection = 'down';

  return {
    commodity,
    label,
    planet,
    count,
    min: roundTo(min, 4),
    max: roundTo(max, 4),
    mean: roundTo(mean, 4),
    median: roundTo(median, 4),
    ema: roundTo(ema, 4),
    baseline: roundTo(baseline, 4),
    latest: roundTo(latest, 4),
    pctChangeVsBaseline: roundTo(pctChangeVsBaseline, 4),
    spread: roundTo(spread, 4),
    trendDirection,
    totalQuantity,
    planets: [...planetSet].sort(compareText),
    history: entries.map((e) => ({
      id: e.id,
      commodity: e.commodity,
      label: e.label,
      planet: e.planet,
      price: e.price,
      quantity: e.quantity,
      seller: e.seller,
      recordedAtMs: e.recordedAtMs,
      expiresAtMs: e.expiresAtMs,
    })),
  };
}

function makeWireHeader(entry, nowMs) {
  const remainingSec = Math.max(0, Math.floor((entry.expiresAtMs - nowMs) / 1000));
  return {
    itemId: String(entry.seqId),
    itemName: entry.label,
    highBid: Math.min(2_147_483_647, Math.trunc(entry.price)),
    timer: remainingSec,
    buyNowPrice: Math.min(2_147_483_647, Math.trunc(entry.price)),
    location: `${entry.planet}.bazaar.market`,
    ownerId: '1',
    ownerName: entry.seller || 'vendor',
    highBidderId: '0',
    highBidderName: '',
    maxProxyBid: 0,
    myBid: 0,
    itemType: 0,
    resourceContainerClassCrc: 0,
    flags: AUCTION_FLAGS.ACTIVE,
    entranceCharge: 0,
    isPremium: false,
    isActive: true,
    isVendorTransfer: false,
    isMagicItem: false,
    isOfferedItem: false,
  };
}

export function createBazaarPriceTrackerRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasUnsafeOwnKey(opts) ? opts : {};

  const initialNowMs =
    typeof options.initialNowMs === 'number' &&
    Number.isFinite(options.initialNowMs) &&
    options.initialNowMs >= 0
      ? options.initialNowMs
      : 0;
  const clockFn = typeof options.clock === 'function' ? options.clock : null;

  const maxCommodities = clampInt(
    options.maxCommodities,
    BAZAAR_PRICE_TRACKER_LIMITS.maxCommodities,
    1,
    BAZAAR_PRICE_TRACKER_LIMITS.maxCommoditiesCap,
  );
  const maxHistoryPerCommodity = clampInt(
    options.maxHistoryPerCommodity,
    BAZAAR_PRICE_TRACKER_LIMITS.maxHistoryPerCommodity,
    1,
    BAZAAR_PRICE_TRACKER_LIMITS.maxHistoryPerCommodityCap,
  );
  const maxAlerts = clampInt(
    options.maxAlerts,
    BAZAAR_PRICE_TRACKER_LIMITS.maxAlerts,
    1,
    BAZAAR_PRICE_TRACKER_LIMITS.maxAlertsCap,
  );
  const maxTriggeredAlerts = clampInt(
    options.maxTriggeredAlerts,
    BAZAAR_PRICE_TRACKER_LIMITS.maxTriggeredAlerts,
    1,
    BAZAAR_PRICE_TRACKER_LIMITS.maxTriggeredAlertsCap,
  );
  const maxPrice =
    typeof options.maxPrice === 'number' &&
    Number.isFinite(options.maxPrice) &&
    options.maxPrice > 0
      ? Math.min(options.maxPrice, BAZAAR_PRICE_TRACKER_LIMITS.maxPrice)
      : BAZAAR_PRICE_TRACKER_LIMITS.maxPrice;
  const defaultListingTtlMs =
    typeof options.defaultListingTtlMs === 'number' &&
    Number.isFinite(options.defaultListingTtlMs) &&
    options.defaultListingTtlMs > 0
      ? Math.min(options.defaultListingTtlMs, BAZAAR_PRICE_TRACKER_LIMITS.maxListingTtlMs)
      : BAZAAR_PRICE_TRACKER_LIMITS.defaultListingTtlMs;
  const emaAlpha =
    typeof options.emaAlpha === 'number' &&
    Number.isFinite(options.emaAlpha) &&
    options.emaAlpha > 0 &&
    options.emaAlpha <= 1
      ? options.emaAlpha
      : BAZAAR_PRICE_TRACKER_LIMITS.defaultEmaAlpha;

  const wireOwner = getParityWireOwner('AuctionQueryHeadersResponseMessage');
  const bazaarModel = new BazaarSurveyModel({
    maxDetails: Math.min(4096, maxCommodities * 4),
    maxVendors: 64,
  });

  let nowMs = initialNowMs;
  let nextListingSeq = 1;
  let nextAlertSeq = 1;
  let nextTriggerSeq = 1;
  let planetFilter = 'all';
  let commodityFilter = '';
  let expiredListingCount = 0;
  let dedupedAlertCount = 0;

  // Map<commodityKey, { label: string, entries: Entry[] }>
  const commodities = new Map();
  // Map<alertId, AlertRule>
  const alerts = new Map();
  // Array<TriggeredAlert> (oldest first, capped at maxTriggeredAlerts)
  const triggeredAlerts = [];
  // Map<dedupKey, alertId>
  const seenAlertKeys = new Map();
  // Set<Function>
  const subscribers = new Set();

  function advanceClock(explicitNowMs) {
    let candidate = nowMs;
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs === 'number' && Number.isFinite(explicitNowMs)) {
        candidate = explicitNowMs;
      }
    } else if (clockFn) {
      const sampled = clockFn();
      if (typeof sampled === 'number' && Number.isFinite(sampled)) {
        candidate = sampled;
      }
    }
    if (candidate > nowMs) {
      nowMs = candidate;
      return true;
    }
    return false;
  }

  function syncBazaarModel() {
    const activeHeaders = [];
    for (const bucket of commodities.values()) {
      for (let i = 0; i < bucket.entries.length; i += 1) {
        const entry = bucket.entries[i];
        if (entry.expiresAtMs > nowMs) {
          activeHeaders.push(makeWireHeader(entry, nowMs));
        }
      }
    }
    // Keep parity BazaarSurveyModel synchronized with latest active bazaar listings.
    bazaarModel.apply({
      type: 'AuctionQueryHeadersResponseMessage',
      requestId: nextListingSeq,
      typeFlag: AUCTION_SEARCH_TYPES.AST_ByVendorSelling,
      auctionData: activeHeaders.slice(-BAZAAR_PRICE_TRACKER_LIMITS.maxListingsPerSnapshot),
      queryOffset: 0,
      hasMorePages: activeHeaders.length > BAZAAR_PRICE_TRACKER_LIMITS.maxListingsPerSnapshot,
    });
  }

  function pruneExpired() {
    let removed = 0;
    for (const [key, bucket] of commodities.entries()) {
      const before = bucket.entries.length;
      if (before === 0) continue;
      const kept = bucket.entries.filter((entry) => entry.expiresAtMs > nowMs);
      if (kept.length !== before) {
        removed += before - kept.length;
        if (kept.length === 0) {
          commodities.delete(key);
        } else {
          bucket.entries = kept;
        }
      }
    }
    if (removed > 0) {
      expiredListingCount += removed;
      syncBazaarModel();
    }
    return removed;
  }

  function getActiveEntries(commodityKey, targetPlanet) {
    const bucket = commodities.get(commodityKey);
    if (!bucket) return [];
    const out = [];
    for (let i = 0; i < bucket.entries.length; i += 1) {
      const e = bucket.entries[i];
      if (e.expiresAtMs <= nowMs) continue;
      if (targetPlanet && targetPlanet !== 'all' && e.planet !== targetPlanet) continue;
      out.push(e);
    }
    return out;
  }

  function addDedupKey(dedupKey, alertId) {
    seenAlertKeys.set(dedupKey, alertId);
    while (seenAlertKeys.size > BAZAAR_PRICE_TRACKER_LIMITS.maxDedupKeys) {
      const oldest = seenAlertKeys.keys().next().value;
      seenAlertKeys.delete(oldest);
    }
  }

  function evaluateAlertsForListing(entry, priorPlanetStats, priorGlobalStats) {
    const triggered = [];
    for (const rule of alerts.values()) {
      if (rule.commodity !== entry.commodity) continue;
      if (rule.planet !== 'all' && rule.planet !== entry.planet) continue;

      let matched = false;
      let referencePrice = null;
      let dropPct = null;

      if (rule.rule === 'below') {
        matched = entry.price < rule.threshold;
        referencePrice = rule.threshold;
      } else if (rule.rule === 'above') {
        matched = entry.price > rule.threshold;
        referencePrice = rule.threshold;
      } else if (rule.rule === 'pct_drop') {
        const prior = rule.planet === 'all' ? priorGlobalStats : priorPlanetStats;
        if (prior.count >= 1 && typeof prior.mean === 'number' && prior.mean > 0) {
          dropPct = ((prior.mean - entry.price) / prior.mean) * 100;
          referencePrice = prior.mean;
          matched = dropPct >= rule.threshold;
        }
      }

      if (!matched) continue;

      const roundedPrice = Math.round(entry.price * 100);
      const dedupKey = `${rule.id}|${entry.commodity}|${entry.planet}|${roundedPrice}`;
      if (seenAlertKeys.has(dedupKey)) {
        dedupedAlertCount += 1;
        continue;
      }
      addDedupKey(dedupKey, rule.id);

      const trig = {
        id: `trig-${nextTriggerSeq}`,
        alertId: rule.id,
        dedupKey,
        commodity: entry.commodity,
        label: entry.label,
        planet: entry.planet,
        rule: rule.rule,
        threshold: rule.threshold,
        price: entry.price,
        referencePrice: referencePrice !== null ? roundTo(referencePrice, 4) : null,
        dropPct: dropPct !== null ? roundTo(dropPct, 4) : null,
        listingId: entry.id,
        triggeredAtMs: nowMs,
        acknowledged: false,
        acknowledgedAtMs: null,
      };
      nextTriggerSeq += 1;
      triggeredAlerts.push(trig);
      while (triggeredAlerts.length > maxTriggeredAlerts) {
        triggeredAlerts.shift();
      }
      triggered.push(trig);
    }
    return triggered;
  }

  function buildSnapshot() {
    const activeListings = [];
    const allCommodityMeta = [];
    const filteredCommodityStats = [];
    const planetSet = new Set(BAZAAR_PLANETS);

    const sortedKeys = [...commodities.keys()].sort(compareText);
    let totalActiveListings = 0;

    for (let i = 0; i < sortedKeys.length; i += 1) {
      const key = sortedKeys[i];
      const bucket = commodities.get(key);
      const allActive = getActiveEntries(key, 'all');
      if (allActive.length === 0) continue;

      totalActiveListings += allActive.length;
      const bucketPlanets = new Set();
      for (let j = 0; j < allActive.length; j += 1) {
        bucketPlanets.add(allActive[j].planet);
        planetSet.add(allActive[j].planet);
      }

      allCommodityMeta.push({
        commodity: key,
        label: bucket.label,
        count: allActive.length,
        planets: [...bucketPlanets].sort(compareText),
      });

      const matchesCommodity =
        !commodityFilter ||
        key.includes(commodityFilter) ||
        bucket.label.toLowerCase().includes(commodityFilter);

      if (!matchesCommodity) continue;

      const scopedEntries = planetFilter === 'all' ? allActive : getActiveEntries(key, planetFilter);
      if (scopedEntries.length === 0) continue;

      filteredCommodityStats.push(
        computeStatsFromEntries(key, bucket.label, planetFilter, scopedEntries, emaAlpha),
      );
      for (let j = 0; j < scopedEntries.length; j += 1) {
        activeListings.push(scopedEntries[j]);
      }
    }

    activeListings.sort((a, b) => b.recordedAtMs - a.recordedAtMs || b.seqId - a.seqId);
    const cappedListings = activeListings
      .slice(0, BAZAAR_PRICE_TRACKER_LIMITS.maxListingsPerSnapshot)
      .map((e) => ({
        id: e.id,
        commodity: e.commodity,
        label: e.label,
        planet: e.planet,
        price: e.price,
        quantity: e.quantity,
        seller: e.seller,
        recordedAtMs: e.recordedAtMs,
        expiresAtMs: e.expiresAtMs,
      }));

    const alertList = [...alerts.values()]
      .sort((a, b) => a.createdAtMs - b.createdAtMs || compareText(a.id, b.id))
      .map((r) => ({ ...r }));

    const triggeredList = [...triggeredAlerts]
      .sort((a, b) => b.triggeredAtMs - a.triggeredAtMs || compareText(b.id, a.id))
      .map((t) => ({ ...t }));

    let unacknowledgedAlertCount = 0;
    for (let i = 0; i < triggeredAlerts.length; i += 1) {
      if (!triggeredAlerts[i].acknowledged) unacknowledgedAlertCount += 1;
    }

    const planets = ['all', ...[...planetSet].filter((p) => p !== 'all').sort(compareText)];

    return deepFreeze({
      nowMs,
      filters: {
        planet: planetFilter,
        commodity: commodityFilter,
      },
      summary: {
        commodityCount: allCommodityMeta.length,
        activeListingCount: totalActiveListings,
        alertRuleCount: alerts.size,
        triggeredAlertCount: triggeredAlerts.length,
        unacknowledgedAlertCount,
        expiredListingCount,
        dedupedAlertCount,
      },
      commodities: filteredCommodityStats,
      allCommodities: allCommodityMeta,
      listings: cappedListings,
      alerts: alertList,
      triggeredAlerts: triggeredList,
      planets,
      parity: {
        wireOwner,
        bazaarModelType: 'BazaarSurveyModel',
        bazaarListCount: bazaarModel.getList('vendorSelling')?.items.length ?? 0,
        supportsPacketIngest: typeof parseParityMessage === 'function',
      },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function recordListing(input) {
    if (!isPlainObject(input) || hasUnsafeOwnKey(input)) {
      return fail('invalid_input', 'Listing must be a plain object without unsafe keys.');
    }

    const commodity = normalizeCommodityKey(input.commodity);
    if (!commodity) {
      return fail('invalid_commodity', 'Commodity key is missing, invalid, or forbidden.');
    }

    const planet = normalizePlanet(input.planet, { allowAll: false, fallback: 'tatooine' });
    if (!planet) {
      return fail('invalid_planet', 'Planet key is invalid or forbidden.');
    }

    if (
      typeof input.price !== 'number' ||
      !Number.isFinite(input.price) ||
      input.price <= 0 ||
      input.price > maxPrice
    ) {
      return fail('invalid_price', `Price must be a finite number in (0, ${maxPrice}].`);
    }

    const quantity = input.quantity === undefined ? 1 : input.quantity;
    if (
      typeof quantity !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity <= 0 ||
      quantity > BAZAAR_PRICE_TRACKER_LIMITS.maxQuantity
    ) {
      return fail(
        'invalid_quantity',
        `Quantity must be a positive integer <= ${BAZAAR_PRICE_TRACKER_LIMITS.maxQuantity}.`,
      );
    }

    let ttlMs = defaultListingTtlMs;
    if (input.ttlMs !== undefined) {
      if (
        typeof input.ttlMs !== 'number' ||
        !Number.isFinite(input.ttlMs) ||
        input.ttlMs <= 0 ||
        input.ttlMs > BAZAAR_PRICE_TRACKER_LIMITS.maxListingTtlMs
      ) {
        return fail('invalid_ttl', 'ttlMs must be a positive finite duration.');
      }
      ttlMs = input.ttlMs;
    } else if (input.ttlMinutes !== undefined) {
      if (
        typeof input.ttlMinutes !== 'number' ||
        !Number.isFinite(input.ttlMinutes) ||
        input.ttlMinutes <= 0 ||
        input.ttlMinutes * MS_PER_MINUTE > BAZAAR_PRICE_TRACKER_LIMITS.maxListingTtlMs
      ) {
        return fail('invalid_ttl', 'ttlMinutes must be a positive finite duration.');
      }
      ttlMs = input.ttlMinutes * MS_PER_MINUTE;
    }

    const rawLabel = typeof input.label === 'string' && input.label.trim() ? input.label : commodity;
    const label = sanitizeMacroText(rawLabel, BAZAAR_PRICE_TRACKER_LIMITS.maxTextLength) || commodity;
    const seller =
      typeof input.seller === 'string'
        ? sanitizeMacroText(input.seller, BAZAAR_PRICE_TRACKER_LIMITS.maxTextLength)
        : '';

    advanceClock(input.recordedAtMs);
    pruneExpired();

    // Compute prior stats before appending the new listing (for pct_drop evaluation).
    const priorPlanetEntries = getActiveEntries(commodity, planet);
    const priorGlobalEntries = getActiveEntries(commodity, 'all');
    const priorPlanetStats = computeStatsFromEntries(
      commodity,
      label,
      planet,
      priorPlanetEntries,
      emaAlpha,
    );
    const priorGlobalStats = computeStatsFromEntries(
      commodity,
      label,
      'all',
      priorGlobalEntries,
      emaAlpha,
    );

    let bucket = commodities.get(commodity);
    if (!bucket) {
      while (commodities.size >= maxCommodities) {
        const oldestKey = commodities.keys().next().value;
        commodities.delete(oldestKey);
      }
      bucket = { label, entries: [] };
      commodities.set(commodity, bucket);
    } else {
      // Refresh LRU insertion order and keep latest clean display label.
      bucket.label = label;
      commodities.delete(commodity);
      commodities.set(commodity, bucket);
    }

    const seqId = nextListingSeq;
    nextListingSeq += 1;
    const entry = {
      id: `lst-${seqId}`,
      seqId,
      commodity,
      label,
      planet,
      price: input.price,
      quantity,
      seller,
      recordedAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
    };

    bucket.entries.push(entry);
    while (bucket.entries.length > maxHistoryPerCommodity) {
      bucket.entries.shift();
    }

    syncBazaarModel();
    const triggered = evaluateAlertsForListing(entry, priorPlanetStats, priorGlobalStats);
    notify();

    return deepFreeze(
      ok({
        listing: {
          id: entry.id,
          commodity: entry.commodity,
          label: entry.label,
          planet: entry.planet,
          price: entry.price,
          quantity: entry.quantity,
          seller: entry.seller,
          recordedAtMs: entry.recordedAtMs,
          expiresAtMs: entry.expiresAtMs,
        },
        triggeredAlerts: triggered.map((t) => ({ ...t })),
      }),
    );
  }

  function addPriceAlert(input) {
    if (!isPlainObject(input) || hasUnsafeOwnKey(input)) {
      return fail('invalid_input', 'Alert must be a plain object without unsafe keys.');
    }

    const commodity = normalizeCommodityKey(input.commodity);
    if (!commodity) {
      return fail('invalid_commodity', 'Commodity key is missing, invalid, or forbidden.');
    }

    const planet = normalizePlanet(input.planet, { allowAll: true, fallback: 'all' });
    if (!planet) {
      return fail('invalid_planet', 'Planet filter is invalid or forbidden.');
    }

    const rule = typeof input.rule === 'string' ? input.rule.trim().toLowerCase() : '';
    if (!VALID_ALERT_RULES.has(rule)) {
      return fail('invalid_rule', `Alert rule must be one of: ${PRICE_ALERT_RULES.join(', ')}.`);
    }

    if (
      typeof input.threshold !== 'number' ||
      !Number.isFinite(input.threshold) ||
      input.threshold <= 0
    ) {
      return fail('invalid_threshold', 'Threshold must be a positive finite number.');
    }

    if (rule === 'pct_drop' && input.threshold > 100) {
      return fail('invalid_threshold', 'pct_drop threshold must be in (0, 100].');
    }

    if (rule !== 'pct_drop' && input.threshold > maxPrice) {
      return fail('invalid_threshold', `Threshold must be <= ${maxPrice}.`);
    }

    let id = null;
    if (input.id !== undefined) {
      id = normalizeAlertId(input.id);
      if (!id) {
        return fail('invalid_id', 'Alert id is invalid or forbidden.');
      }
      if (alerts.has(id)) {
        return fail('duplicate_id', `Alert id "${id}" already exists.`);
      }
    } else {
      id = `alert-${nextAlertSeq}`;
      nextAlertSeq += 1;
    }

    while (alerts.size >= maxAlerts) {
      const oldestId = alerts.keys().next().value;
      alerts.delete(oldestId);
      for (const [k, ownerId] of seenAlertKeys.entries()) {
        if (ownerId === oldestId) seenAlertKeys.delete(k);
      }
    }

    advanceClock();
    const alert = {
      id,
      commodity,
      planet,
      rule,
      threshold: input.threshold,
      createdAtMs: nowMs,
    };
    alerts.set(id, alert);
    notify();

    return deepFreeze(ok({ alert: { ...alert } }));
  }

  function removePriceAlert(alertId) {
    const id = normalizeAlertId(alertId);
    if (!id) {
      return fail('invalid_id', 'Alert id is invalid or forbidden.');
    }
    if (!alerts.delete(id)) {
      return fail('not_found', `Alert "${id}" was not found.`);
    }
    for (const [k, ownerId] of seenAlertKeys.entries()) {
      if (ownerId === id) seenAlertKeys.delete(k);
    }
    notify();
    return ok({ removed: true, alertId: id });
  }

  function setPlanetFilter(planet) {
    const normalized = normalizePlanet(planet, { allowAll: true, fallback: null });
    if (!normalized) {
      return fail('invalid_planet', 'Planet filter is invalid or forbidden.');
    }
    planetFilter = normalized;
    notify();
    return ok({ planetFilter });
  }

  function setCommodityFilter(commodity) {
    const normalized = normalizeCommodityFilter(commodity);
    if (normalized === null) {
      return fail('invalid_commodity', 'Commodity filter is invalid or forbidden.');
    }
    commodityFilter = normalized;
    notify();
    return ok({ commodityFilter });
  }

  function getCommodityStats(commodity, planetOrOpts) {
    const key = normalizeCommodityKey(commodity);
    if (!key) return null;

    let targetPlanet = planetFilter;
    if (typeof planetOrOpts === 'string') {
      const normalized = normalizePlanet(planetOrOpts, { allowAll: true, fallback: null });
      if (!normalized) return null;
      targetPlanet = normalized;
    } else if (isPlainObject(planetOrOpts)) {
      if (hasUnsafeOwnKey(planetOrOpts)) return null;
      if (planetOrOpts.planet !== undefined) {
        const normalized = normalizePlanet(planetOrOpts.planet, { allowAll: true, fallback: null });
        if (!normalized) return null;
        targetPlanet = normalized;
      }
    }

    const bucket = commodities.get(key);
    const label = bucket ? bucket.label : key;
    const entries = getActiveEntries(key, targetPlanet);
    return deepFreeze(computeStatsFromEntries(key, label, targetPlanet, entries, emaAlpha));
  }

  function acknowledgeAlert(triggerId) {
    const id = normalizeAlertId(triggerId);
    if (!id) {
      return fail('invalid_id', 'Triggered alert id is invalid or forbidden.');
    }
    advanceClock();
    for (let i = 0; i < triggeredAlerts.length; i += 1) {
      const item = triggeredAlerts[i];
      if (item.id === id) {
        if (!item.acknowledged) {
          item.acknowledged = true;
          item.acknowledgedAtMs = nowMs;
          notify();
        }
        return deepFreeze(ok({ alert: { ...item } }));
      }
    }
    return fail('not_found', `Triggered alert "${id}" was not found.`);
  }

  function tick(explicitNowMs) {
    const advanced = advanceClock(explicitNowMs);
    const expiredCount = pruneExpired();
    if (advanced || expiredCount > 0) {
      notify();
    }
    let activeListings = 0;
    for (const bucket of commodities.values()) {
      activeListings += bucket.entries.length;
    }
    return ok({ nowMs, expiredCount, activeListings });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= BAZAAR_PRICE_TRACKER_LIMITS.maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError('Maximum subscriber limit reached');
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
    nowMs = initialNowMs;
    nextListingSeq = 1;
    nextAlertSeq = 1;
    nextTriggerSeq = 1;
    planetFilter = 'all';
    commodityFilter = '';
    expiredListingCount = 0;
    dedupedAlertCount = 0;
    commodities.clear();
    alerts.clear();
    triggeredAlerts.length = 0;
    seenAlertKeys.clear();
    bazaarModel.reset();
    notify();
    return ok({ nowMs });
  }

  return Object.freeze({
    recordListing,
    addPriceAlert,
    removePriceAlert,
    setPlanetFilter,
    setCommodityFilter,
    getCommodityStats,
    acknowledgeAlert,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

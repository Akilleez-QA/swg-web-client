// Classic SWG Source Merchant Barker Droid Ad Rotation & Foot-Traffic Conversion Tracker.
// Reuses existing SWG Source parity modules:
//   - lib/parity/economy-messages.js (ECONOMY_MESSAGE_NAMES, AUCTION_RESULT_NAMES, VENDOR_OWNER_RESULT_NAMES, BazaarSurveyModel)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE, sanitizeMacroText)
//   - lib/parity/index.js (PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner)
//
// Pure, browser-safe ES module: zero Node-only imports, zero randomness,
// zero wall-clock fallback, strictly monotonic tick(nowMs), deep-frozen snapshots.

import {
  AUCTION_RESULT_NAMES,
  BazaarSurveyModel,
  ECONOMY_MESSAGE_NAMES,
  VENDOR_OWNER_RESULT_NAMES,
} from './economy-messages.js';
import { SAFE_KEY_RE, sanitizeMacroText } from './ui-mediators.js';
import { PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SCRIPT_STYLE_BLOCK_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HTML_TAG_RE = /<[^>]*>/g;
const DANGEROUS_SCHEME_RE = /\b(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi;
const INLINE_HANDLER_RE = /\bon[a-z]+\s*=/gi;

const VENDOR_OWNER_MSG_NAME = 'IsVendorOwnerResponseMessage';
const AUCTION_HEADERS_MSG_NAME = 'AuctionQueryHeadersResponseMessage';
const VENDOR_OWNER_REGISTERED =
  ECONOMY_MESSAGE_NAMES.includes(VENDOR_OWNER_MSG_NAME) &&
  PARITY_WIRE_MESSAGE_NAMES.includes(VENDOR_OWNER_MSG_NAME);
const AUCTION_HEADERS_REGISTERED =
  ECONOMY_MESSAGE_NAMES.includes(AUCTION_HEADERS_MSG_NAME) &&
  PARITY_WIRE_MESSAGE_NAMES.includes(AUCTION_HEADERS_MSG_NAME);
const VENDOR_OWNER_WIRE_OWNER = getParityWireOwner(VENDOR_OWNER_MSG_NAME);
const AUCTION_HEADERS_WIRE_OWNER = getParityWireOwner(AUCTION_HEADERS_MSG_NAME);

export const MERCHANT_BARKER_TABS = Object.freeze(['rotation', 'funnel', 'log']);

export const MERCHANT_BARKER_TAB_LABELS = Object.freeze({
  rotation: 'Ad Rotation',
  funnel: 'Traffic & Funnel',
  log: 'Broadcast Log',
});

export const MERCHANT_BARKER_PLANETS = Object.freeze([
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

export const MERCHANT_BARKER_IMPRESSION_CHANNELS = Object.freeze([
  'barker_shout',
  'waypoint_click',
  'store_entry',
  'vendor_browse',
]);

const IMPRESSION_CHANNEL_SET = new Set(MERCHANT_BARKER_IMPRESSION_CHANNELS);

export const MERCHANT_BARKER_CONVERSION_TYPES = Object.freeze(['click', 'sale']);
const CONVERSION_TYPE_SET = new Set(MERCHANT_BARKER_CONVERSION_TYPES);

export const BARKER_PROFANITY_TERMS = Object.freeze([
  'banthapoodoo',
  'bastard',
  'crap',
  'damn',
  'hell',
  'karking',
  'scam',
  'sithspit',
]);

export const MERCHANT_BARKER_PARITY_META = Object.freeze({
  brand: 'swg-source',
  vendorOwnerMessageName: VENDOR_OWNER_MSG_NAME,
  vendorOwnerRegistered: VENDOR_OWNER_REGISTERED,
  vendorOwnerWireOwner: VENDOR_OWNER_WIRE_OWNER,
  auctionHeadersMessageName: AUCTION_HEADERS_MSG_NAME,
  auctionHeadersRegistered: AUCTION_HEADERS_REGISTERED,
  auctionHeadersWireOwner: AUCTION_HEADERS_WIRE_OWNER,
  supportedAuctionResults: AUCTION_RESULT_NAMES,
  supportedVendorOwnerResults: VENDOR_OWNER_RESULT_NAMES,
});

export const MERCHANT_BARKER_LIMITS = Object.freeze({
  defaultMaxMessages: 12,
  maxMessagesCap: 64,
  defaultMaxLogEntries: 256,
  maxLogEntriesCap: 1024,
  defaultMaxConversionEvents: 512,
  maxConversionEventsCap: 2048,
  minMessageLength: 16,
  maxMessageLength: 180,
  maxLabelLength: 64,
  maxTagLength: 32,
  maxPlanetLength: 48,
  minIntervalMs: 5_000,
  defaultIntervalMs: 30_000,
  maxIntervalMs: 3_600_000,
  minCoord: -8192,
  maxCoord: 8192,
  maxEventCount: 10_000,
  maxRevenuePerEvent: 1_000_000_000,
  maxBroadcastsPerTick: 100,
  maxSubscribers: 64,
});

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const names = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < names.length; i += 1) {
    if (isForbiddenKey(names[i])) return true;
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

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const floored = Math.trunc(value);
  if (floored < min) return min;
  if (floored > max) return max;
  return floored;
}

function roundTo(value, decimals) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function escapeRegex(term) {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function buildProfanityRegexes(extraTerms) {
  const unique = new Set(BARKER_PROFANITY_TERMS);
  if (Array.isArray(extraTerms)) {
    for (let i = 0; i < extraTerms.length; i += 1) {
      if (!Object.hasOwn(extraTerms, i)) continue;
      const raw = extraTerms[i];
      if (typeof raw !== 'string') continue;
      const cleaned = raw.trim().toLowerCase();
      if (cleaned.length >= 2 && cleaned.length <= 48 && !isForbiddenKey(cleaned)) {
        unique.add(cleaned);
      }
    }
  }
  const regexes = [];
  for (const term of unique) {
    regexes.push(new RegExp(`\\b${escapeRegex(term)}\\b`, 'gi'));
  }
  return regexes;
}

function sanitizeLabelText(input, maxLength = MERCHANT_BARKER_LIMITS.maxLabelLength) {
  if (typeof input !== 'string') return '';
  let text = sanitizeMacroText(input, maxLength * 2);
  if (!text) return '';
  text = text
    .replace(SCRIPT_STYLE_BLOCK_RE, ' ')
    .replace(HTML_TAG_RE, ' ')
    .replace(/[<>]/g, '')
    .replace(DANGEROUS_SCHEME_RE, '')
    .replace(INLINE_HANDLER_RE, '')
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

export function sanitizeBarkerMessage(
  input,
  maxLength = MERCHANT_BARKER_LIMITS.maxMessageLength,
  extraProfanityTerms = undefined,
) {
  const limit = clampInt(
    maxLength,
    MERCHANT_BARKER_LIMITS.maxMessageLength,
    1,
    MERCHANT_BARKER_LIMITS.maxMessageLength,
  );
  if (typeof input !== 'string') {
    return Object.freeze({
      text: '',
      wasSanitized: false,
      wasProfanityRedacted: false,
      wasTruncated: false,
    });
  }

  const normalized = sanitizeMacroText(input, Math.max(limit * 4, 1024));
  let cleaned = normalized
    .replace(SCRIPT_STYLE_BLOCK_RE, ' ')
    .replace(HTML_TAG_RE, ' ')
    .replace(/[<>]/g, '')
    .replace(DANGEROUS_SCHEME_RE, '')
    .replace(INLINE_HANDLER_RE, '')
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const wasSanitized = cleaned !== input.trim();

  const regexes = buildProfanityRegexes(extraProfanityTerms);
  let wasProfanityRedacted = false;
  for (let i = 0; i < regexes.length; i += 1) {
    const next = cleaned.replace(regexes[i], '***');
    if (next !== cleaned) {
      wasProfanityRedacted = true;
      cleaned = next;
    }
  }

  const wasTruncated = cleaned.length > limit;
  if (wasTruncated) {
    cleaned = cleaned.slice(0, limit).trimEnd();
  }

  return Object.freeze({
    text: cleaned,
    wasSanitized,
    wasProfanityRedacted,
    wasTruncated,
  });
}

function normalizePlanet(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = sanitizeLabelText(raw, MERCHANT_BARKER_LIMITS.maxPlanetLength).toLowerCase();
  if (!cleaned || !isValidSafeKey(cleaned)) return null;
  return cleaned;
}

function computeMetrics(entry) {
  const broadcasts = entry.broadcasts;
  const impressions = entry.impressions;
  const clicks = entry.clicks;
  const sales = entry.sales;
  const revenue = roundTo(entry.revenue, 2);

  const clickThroughRate = impressions > 0 ? roundTo(clicks / impressions, 6) : 0;
  const conversionRate = impressions > 0 ? roundTo(sales / impressions, 6) : 0;
  const clickToSaleRate = clicks > 0 ? roundTo(sales / clicks, 6) : 0;
  const revenuePerBroadcast = broadcasts > 0 ? roundTo(revenue / broadcasts, 2) : 0;
  const revenuePerImpression = impressions > 0 ? roundTo(revenue / impressions, 2) : 0;

  return {
    broadcasts,
    impressions,
    clicks,
    sales,
    revenue,
    clickThroughRate,
    conversionRate,
    clickToSaleRate,
    revenuePerBroadcast,
    revenuePerImpression,
  };
}

function compareRankedEntries(a, b) {
  if (b.revenuePerBroadcast !== a.revenuePerBroadcast) {
    return b.revenuePerBroadcast - a.revenuePerBroadcast;
  }
  if (b.conversionRate !== a.conversionRate) {
    return b.conversionRate - a.conversionRate;
  }
  if (b.revenue !== a.revenue) {
    return b.revenue - a.revenue;
  }
  if (b.sales !== a.sales) {
    return b.sales - a.sales;
  }
  if (b.clicks !== a.clicks) {
    return b.clicks - a.clicks;
  }
  if (b.impressions !== a.impressions) {
    return b.impressions - a.impressions;
  }
  return compareText(a.id, b.id);
}

function hasActivity(entry) {
  return (
    entry.broadcasts > 0 ||
    entry.impressions > 0 ||
    entry.clicks > 0 ||
    entry.sales > 0 ||
    entry.revenue > 0
  );
}

function readVendorContext(opts) {
  if (opts && opts.bazaarModel instanceof BazaarSurveyModel) {
    const ownership = opts.bazaarModel.getVendorOwnership();
    if (ownership) {
      return {
        source: 'bazaar_model',
        containerId: ownership.containerId ?? null,
        marketName: sanitizeLabelText(ownership.marketName ?? '', MERCHANT_BARKER_LIMITS.maxLabelLength),
        ownerResultName: VENDOR_OWNER_RESULT_NAMES.includes(ownership.ownerResultName)
          ? ownership.ownerResultName
          : 'vor_UNKNOWN',
      };
    }
  }
  if (opts && typeof opts.vendorOwner === 'string' && VENDOR_OWNER_RESULT_NAMES.includes(opts.vendorOwner)) {
    return {
      source: 'option',
      containerId: null,
      marketName: '',
      ownerResultName: opts.vendorOwner,
    };
  }
  return {
    source: 'none',
    containerId: null,
    marketName: '',
    ownerResultName: 'vor_HasNoOwner',
  };
}

export function createMerchantTentBarkerRuntime(opts = {}) {
  const safeOpts = isPlainObject(opts) ? opts : {};
  const clockFn = typeof safeOpts.clock === 'function' ? safeOpts.clock : null;
  const initialNowMs =
    typeof safeOpts.initialNowMs === 'number' &&
    Number.isFinite(safeOpts.initialNowMs) &&
    safeOpts.initialNowMs >= 0
      ? safeOpts.initialNowMs
      : 0;

  const maxMessages = clampInt(
    safeOpts.maxMessages,
    MERCHANT_BARKER_LIMITS.defaultMaxMessages,
    1,
    MERCHANT_BARKER_LIMITS.maxMessagesCap,
  );
  const maxLogEntries = clampInt(
    safeOpts.maxLogEntries,
    MERCHANT_BARKER_LIMITS.defaultMaxLogEntries,
    1,
    MERCHANT_BARKER_LIMITS.maxLogEntriesCap,
  );
  const maxConversionEvents = clampInt(
    safeOpts.maxConversionEvents,
    MERCHANT_BARKER_LIMITS.defaultMaxConversionEvents,
    1,
    MERCHANT_BARKER_LIMITS.maxConversionEventsCap,
  );
  const maxMessageLength = clampInt(
    safeOpts.maxMessageLength,
    MERCHANT_BARKER_LIMITS.maxMessageLength,
    MERCHANT_BARKER_LIMITS.minMessageLength,
    MERCHANT_BARKER_LIMITS.maxMessageLength,
  );
  const initialIntervalMs = clampInt(
    safeOpts.broadcastIntervalMs,
    MERCHANT_BARKER_LIMITS.defaultIntervalMs,
    MERCHANT_BARKER_LIMITS.minIntervalMs,
    MERCHANT_BARKER_LIMITS.maxIntervalMs,
  );
  const initialEnabled = typeof safeOpts.enabled === 'boolean' ? safeOpts.enabled : true;
  const extraProfanityTerms = Array.isArray(safeOpts.profanityTerms)
    ? safeOpts.profanityTerms.filter((t) => typeof t === 'string')
    : undefined;
  const vendorContext = readVendorContext(safeOpts);

  let currentNowMs = initialNowMs;
  let enabled = initialEnabled;
  let broadcastIntervalMs = initialIntervalMs;
  let nextBroadcastAtMs = null;
  let rotationIndex = 0;
  let waypoint = null;

  const messages = [];
  const messageById = new Map();
  const broadcastLog = [];
  const conversions = [];
  const subscribers = new Set();

  let msgSeq = 0;
  let logSeq = 0;
  let convSeq = 0;

  let totalBroadcasts = 0;
  let totalImpressions = 0;
  let totalClicks = 0;
  let totalSales = 0;
  let totalRevenue = 0;

  function readNow(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs === 'number' && Number.isFinite(explicitNowMs) && explicitNowMs >= 0) {
        return explicitNowMs >= currentNowMs ? explicitNowMs : currentNowMs;
      }
      return currentNowMs;
    }
    if (clockFn) {
      const value = clockFn();
      if (typeof value === 'number' && Number.isFinite(value) && value >= currentNowMs) {
        currentNowMs = value;
      }
    }
    return currentNowMs;
  }

  function advanceClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs !== 'number' || !Number.isFinite(explicitNowMs) || explicitNowMs < 0) {
        return { ok: false, error: 'invalid_now_ms' };
      }
      if (explicitNowMs < currentNowMs) {
        return { ok: false, error: 'non_monotonic_now_ms' };
      }
      currentNowMs = explicitNowMs;
      return { ok: true, nowMs: currentNowMs };
    }
    if (clockFn) {
      const value = clockFn();
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        return { ok: false, error: 'invalid_now_ms' };
      }
      if (value < currentNowMs) {
        return { ok: false, error: 'non_monotonic_now_ms' };
      }
      currentNowMs = value;
    }
    return { ok: true, nowMs: currentNowMs };
  }

  function cloneWaypoint() {
    if (!waypoint) return null;
    return { ...waypoint };
  }

  function buildRankedViews() {
    const views = messages.map((entry) => {
      const metrics = computeMetrics(entry);
      return {
        id: entry.id,
        label: entry.label,
        tag: entry.tag,
        text: entry.text,
        attachWaypoint: entry.attachWaypoint,
        createdAtMs: entry.createdAtMs,
        lastBroadcastAtMs: entry.lastBroadcastAtMs,
        wasSanitized: entry.wasSanitized,
        wasProfanityRedacted: entry.wasProfanityRedacted,
        wasTruncated: entry.wasTruncated,
        ...metrics,
        rank: 0,
        isLeader: false,
      };
    });

    const rankings = [...views].sort(compareRankedEntries);
    const anyActivity = messages.some(hasActivity);
    const rankById = new Map();
    for (let i = 0; i < rankings.length; i += 1) {
      const item = rankings[i];
      item.rank = i + 1;
      item.isLeader = i === 0 && anyActivity;
      rankById.set(item.id, { rank: item.rank, isLeader: item.isLeader });
    }

    for (let i = 0; i < views.length; i += 1) {
      const info = rankById.get(views[i].id);
      views[i].rank = info.rank;
      views[i].isLeader = info.isLeader;
    }

    const leaderMessageId = anyActivity && rankings.length > 0 ? rankings[0].id : null;
    return { views, rankings, leaderMessageId };
  }

  function buildFunnelSummary() {
    const safeRevenue = roundTo(totalRevenue, 2);
    return {
      totalBroadcasts,
      totalImpressions,
      totalClicks,
      totalSales,
      totalRevenue: safeRevenue,
      overallClickThroughRate: totalImpressions > 0 ? roundTo(totalClicks / totalImpressions, 6) : 0,
      overallConversionRate: totalImpressions > 0 ? roundTo(totalSales / totalImpressions, 6) : 0,
      overallClickToSaleRate: totalClicks > 0 ? roundTo(totalSales / totalClicks, 6) : 0,
      overallRevenuePerBroadcast: totalBroadcasts > 0 ? roundTo(safeRevenue / totalBroadcasts, 2) : 0,
      overallRevenuePerImpression: totalImpressions > 0 ? roundTo(safeRevenue / totalImpressions, 2) : 0,
    };
  }

  function buildSnapshot(nowMs) {
    const { views, rankings, leaderMessageId } = buildRankedViews();
    const activeMessageId =
      enabled && messages.length > 0 ? messages[rotationIndex % messages.length].id : null;

    return deepFreeze({
      nowMs,
      enabled,
      broadcastIntervalMs,
      nextBroadcastAtMs,
      rotationIndex,
      activeMessageId,
      waypoint: cloneWaypoint(),
      vendorContext: { ...vendorContext },
      parity: MERCHANT_BARKER_PARITY_META,
      limits: {
        maxMessages,
        maxLogEntries,
        maxConversionEvents,
        maxMessageLength,
        minIntervalMs: MERCHANT_BARKER_LIMITS.minIntervalMs,
        maxIntervalMs: MERCHANT_BARKER_LIMITS.maxIntervalMs,
      },
      counts: {
        messages: messages.length,
        logEntries: broadcastLog.length,
        conversionEvents: conversions.length,
      },
      messages: views,
      rankings,
      leaderMessageId,
      funnel: buildFunnelSummary(),
      broadcastLog: broadcastLog.map((entry) => ({ ...entry })),
      conversions: conversions.map((entry) => ({ ...entry })),
    });
  }

  function notify(nowMs) {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(nowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function projectMessage(entry) {
    const { views } = buildRankedViews();
    for (let i = 0; i < views.length; i += 1) {
      if (views[i].id === entry.id) return views[i];
    }
    return {
      id: entry.id,
      label: entry.label,
      tag: entry.tag,
      text: entry.text,
      attachWaypoint: entry.attachWaypoint,
      createdAtMs: entry.createdAtMs,
      lastBroadcastAtMs: entry.lastBroadcastAtMs,
      wasSanitized: entry.wasSanitized,
      wasProfanityRedacted: entry.wasProfanityRedacted,
      wasTruncated: entry.wasTruncated,
      ...computeMetrics(entry),
      rank: 0,
      isLeader: false,
    };
  }

  function addBarkerMessage(input) {
    if (!isPlainObject(input)) return fail('invalid_message_input');
    if (hasForbiddenOwnKey(input)) return fail('forbidden_key');

    let id;
    if (input.id !== undefined && input.id !== null && input.id !== '') {
      if (!isValidSafeKey(input.id)) return fail('invalid_message_id');
      id = input.id;
    } else {
      msgSeq += 1;
      id = `ad_${msgSeq}`;
      while (messageById.has(id)) {
        msgSeq += 1;
        id = `ad_${msgSeq}`;
      }
    }

    if (messageById.has(id)) return fail('duplicate_message_id');
    if (messages.length >= maxMessages) return fail('queue_limit_reached');

    const sanitized = sanitizeBarkerMessage(input.text, maxMessageLength, extraProfanityTerms);
    if (!sanitized.text) return fail('empty_message');

    const rawLabel = input.label !== undefined && input.label !== null ? input.label : id;
    const label = sanitizeLabelText(String(rawLabel), MERCHANT_BARKER_LIMITS.maxLabelLength) || id;

    let tag = 'A';
    if (input.tag !== undefined && input.tag !== null && input.tag !== '') {
      if (typeof input.tag !== 'string') return fail('invalid_tag');
      const cleanedTag = sanitizeLabelText(input.tag, MERCHANT_BARKER_LIMITS.maxTagLength);
      if (!cleanedTag || isForbiddenKey(cleanedTag)) return fail('invalid_tag');
      tag = cleanedTag;
    }

    const attachWaypoint = input.attachWaypoint !== false;
    const nowMs = readNow();

    const record = {
      id,
      label,
      tag,
      text: sanitized.text,
      attachWaypoint,
      createdAtMs: nowMs,
      lastBroadcastAtMs: null,
      wasSanitized: sanitized.wasSanitized,
      wasProfanityRedacted: sanitized.wasProfanityRedacted,
      wasTruncated: sanitized.wasTruncated,
      broadcasts: 0,
      impressions: 0,
      clicks: 0,
      sales: 0,
      revenue: 0,
    };

    messages.push(record);
    messageById.set(id, record);

    if (enabled && messages.length === 1) {
      nextBroadcastAtMs = nowMs + broadcastIntervalMs;
    }

    notify(nowMs);
    return deepFreeze({
      ok: true,
      message: projectMessage(record),
      wasSanitized: sanitized.wasSanitized,
      wasProfanityRedacted: sanitized.wasProfanityRedacted,
      wasTruncated: sanitized.wasTruncated,
      nextBroadcastAtMs,
    });
  }

  function removeBarkerMessage(messageId) {
    if (!isValidSafeKey(messageId)) return fail('invalid_message_id');
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return fail('message_not_found');

    messages.splice(idx, 1);
    messageById.delete(messageId);

    if (messages.length === 0) {
      rotationIndex = 0;
      nextBroadcastAtMs = null;
    } else if (idx < rotationIndex) {
      rotationIndex = (rotationIndex - 1) % messages.length;
    } else {
      rotationIndex %= messages.length;
    }

    const nowMs = readNow();
    notify(nowMs);
    return deepFreeze({
      ok: true,
      removed: true,
      messageId,
      queueSize: messages.length,
      nextBroadcastAtMs,
    });
  }

  function setBroadcastInterval(intervalMs) {
    if (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs)) {
      return fail('invalid_interval');
    }
    if (
      intervalMs < MERCHANT_BARKER_LIMITS.minIntervalMs ||
      intervalMs > MERCHANT_BARKER_LIMITS.maxIntervalMs
    ) {
      return fail('interval_out_of_range');
    }

    broadcastIntervalMs = Math.trunc(intervalMs);
    const nowMs = readNow();
    if (enabled && messages.length > 0) {
      nextBroadcastAtMs = nowMs + broadcastIntervalMs;
    }
    notify(nowMs);
    return deepFreeze({
      ok: true,
      broadcastIntervalMs,
      nextBroadcastAtMs,
    });
  }

  function setStoreWaypoint(input) {
    if (input === null) {
      waypoint = null;
      const nowMs = readNow();
      notify(nowMs);
      return deepFreeze({ ok: true, waypoint: null });
    }
    if (!isPlainObject(input)) return fail('invalid_waypoint');
    if (hasForbiddenOwnKey(input)) return fail('forbidden_key');

    let id = 'store_wp';
    if (input.id !== undefined && input.id !== null && input.id !== '') {
      if (!isValidSafeKey(input.id)) return fail('invalid_waypoint_id');
      id = input.id;
    }

    const planet = normalizePlanet(input.planet);
    if (!planet) return fail('invalid_planet');

    const x = input.x;
    const z = input.z;
    const y = input.y === undefined ? 0 : input.y;
    if (
      typeof x !== 'number' || !Number.isFinite(x) ||
      typeof y !== 'number' || !Number.isFinite(y) ||
      typeof z !== 'number' || !Number.isFinite(z)
    ) {
      return fail('invalid_coordinates');
    }
    if (
      x < MERCHANT_BARKER_LIMITS.minCoord || x > MERCHANT_BARKER_LIMITS.maxCoord ||
      y < MERCHANT_BARKER_LIMITS.minCoord || y > MERCHANT_BARKER_LIMITS.maxCoord ||
      z < MERCHANT_BARKER_LIMITS.minCoord || z > MERCHANT_BARKER_LIMITS.maxCoord
    ) {
      return fail('coordinates_out_of_range');
    }

    const label = sanitizeLabelText(input.label ?? 'Merchant Tent', MERCHANT_BARKER_LIMITS.maxLabelLength) || 'Merchant Tent';
    waypoint = {
      id,
      planet,
      x: roundTo(x, 1),
      y: roundTo(y, 1),
      z: roundTo(z, 1),
      label,
    };

    const nowMs = readNow();
    notify(nowMs);
    return deepFreeze({ ok: true, waypoint: cloneWaypoint() });
  }

  function toggleBarker(nextEnabled) {
    if (nextEnabled !== undefined && typeof nextEnabled !== 'boolean') {
      return fail('invalid_enabled_flag');
    }
    enabled = nextEnabled === undefined ? !enabled : nextEnabled;
    const nowMs = readNow();
    if (enabled && messages.length > 0) {
      nextBroadcastAtMs = nowMs + broadcastIntervalMs;
    } else {
      nextBroadcastAtMs = null;
    }
    notify(nowMs);
    return deepFreeze({
      ok: true,
      enabled,
      nextBroadcastAtMs,
    });
  }

  function recordImpression(input) {
    if (!isPlainObject(input)) return fail('invalid_impression_input');
    if (hasForbiddenOwnKey(input)) return fail('forbidden_key');

    const messageId = input.messageId;
    if (!isValidSafeKey(messageId)) return fail('invalid_message_id');
    const entry = messageById.get(messageId);
    if (!entry) return fail('message_not_found');

    const count = input.count === undefined ? 1 : input.count;
    if (
      typeof count !== 'number' ||
      !Number.isFinite(count) ||
      !Number.isInteger(count) ||
      count <= 0 ||
      count > MERCHANT_BARKER_LIMITS.maxEventCount
    ) {
      return fail('invalid_count');
    }

    const channel = input.channel === undefined ? 'barker_shout' : input.channel;
    if (typeof channel !== 'string' || !IMPRESSION_CHANNEL_SET.has(channel)) {
      return fail('invalid_channel');
    }

    entry.impressions += count;
    totalImpressions += count;

    const nowMs = readNow();
    notify(nowMs);
    return deepFreeze({
      ok: true,
      messageId,
      channel,
      count,
      metrics: computeMetrics(entry),
    });
  }

  function recordConversion(input) {
    if (!isPlainObject(input)) return fail('invalid_conversion_input');
    if (hasForbiddenOwnKey(input)) return fail('forbidden_key');

    const messageId = input.messageId;
    if (!isValidSafeKey(messageId)) return fail('invalid_message_id');
    const entry = messageById.get(messageId);
    if (!entry) return fail('message_not_found');

    const rawRevenue = input.revenue === undefined ? 0 : input.revenue;
    if (
      typeof rawRevenue !== 'number' ||
      !Number.isFinite(rawRevenue) ||
      rawRevenue < 0 ||
      rawRevenue > MERCHANT_BARKER_LIMITS.maxRevenuePerEvent
    ) {
      return fail('invalid_revenue');
    }

    let type;
    if (input.type === undefined) {
      type = rawRevenue > 0 ? 'sale' : 'click';
    } else if (typeof input.type === 'string' && CONVERSION_TYPE_SET.has(input.type)) {
      type = input.type;
    } else {
      return fail('invalid_conversion_type');
    }

    const count = input.count === undefined ? 1 : input.count;
    if (
      typeof count !== 'number' ||
      !Number.isFinite(count) ||
      !Number.isInteger(count) ||
      count <= 0 ||
      count > MERCHANT_BARKER_LIMITS.maxEventCount
    ) {
      return fail('invalid_count');
    }

    const effectiveRevenue = type === 'sale' ? roundTo(rawRevenue, 2) : 0;
    if (type === 'click') {
      entry.clicks += count;
      totalClicks += count;
    } else {
      entry.sales += count;
      entry.revenue = roundTo(entry.revenue + effectiveRevenue, 2);
      totalSales += count;
      totalRevenue = roundTo(totalRevenue + effectiveRevenue, 2);
    }

    const nowMs = readNow();
    convSeq += 1;
    const event = {
      id: `conv_${convSeq}`,
      seq: convSeq,
      messageId,
      type,
      count,
      revenue: effectiveRevenue,
      recordedAtMs: nowMs,
    };
    conversions.push(event);
    while (conversions.length > maxConversionEvents) {
      conversions.shift();
    }

    notify(nowMs);
    return deepFreeze({
      ok: true,
      event: { ...event },
      metrics: computeMetrics(entry),
    });
  }

  function tick(nowMs) {
    const adv = advanceClock(nowMs);
    if (!adv.ok) return fail(adv.error);

    const effectiveNow = adv.nowMs;
    const emitted = [];

    if (enabled && messages.length > 0 && nextBroadcastAtMs !== null) {
      let count = 0;
      while (
        effectiveNow >= nextBroadcastAtMs &&
        count < MERCHANT_BARKER_LIMITS.maxBroadcastsPerTick
      ) {
        const entry = messages[rotationIndex % messages.length];
        const emittedAtMs = nextBroadcastAtMs;

        entry.broadcasts += 1;
        entry.lastBroadcastAtMs = emittedAtMs;
        totalBroadcasts += 1;
        logSeq += 1;

        const wpAttached = entry.attachWaypoint && waypoint !== null;
        const logEntry = {
          id: `bcast_${logSeq}`,
          seq: logSeq,
          messageId: entry.id,
          label: entry.label,
          tag: entry.tag,
          text: entry.text,
          emittedAtMs,
          waypointAttached: wpAttached,
          waypointLabel: wpAttached ? waypoint.label : null,
          waypointPlanet: wpAttached ? waypoint.planet : null,
          waypointCoords: wpAttached ? `${waypoint.x}, ${waypoint.z}` : null,
        };

        broadcastLog.push(logEntry);
        while (broadcastLog.length > maxLogEntries) {
          broadcastLog.shift();
        }
        emitted.push(logEntry);

        rotationIndex = (rotationIndex + 1) % messages.length;
        nextBroadcastAtMs += broadcastIntervalMs;
        count += 1;
      }

      // Catch-up guard: prevent falling arbitrarily behind after huge clock jumps.
      if (effectiveNow >= nextBroadcastAtMs) {
        nextBroadcastAtMs = effectiveNow + broadcastIntervalMs;
      }
    }

    if (emitted.length > 0) {
      notify(effectiveNow);
    }

    return deepFreeze({
      ok: true,
      nowMs: effectiveNow,
      enabled,
      emitted,
      emittedCount: emitted.length,
      nextBroadcastAtMs,
      queueSize: messages.length,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(readNow(nowMs));
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!subscribers.has(fn) && subscribers.size >= MERCHANT_BARKER_LIMITS.maxSubscribers) {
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
    messages.length = 0;
    messageById.clear();
    broadcastLog.length = 0;
    conversions.length = 0;
    msgSeq = 0;
    logSeq = 0;
    convSeq = 0;
    totalBroadcasts = 0;
    totalImpressions = 0;
    totalClicks = 0;
    totalSales = 0;
    totalRevenue = 0;
    rotationIndex = 0;
    waypoint = null;
    enabled = initialEnabled;
    broadcastIntervalMs = initialIntervalMs;
    nextBroadcastAtMs = null;
    currentNowMs = initialNowMs;
    notify(currentNowMs);
  }

  return Object.freeze({
    addBarkerMessage,
    removeBarkerMessage,
    setBroadcastInterval,
    setStoreWaypoint,
    toggleBarker,
    recordImpression,
    recordConversion,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

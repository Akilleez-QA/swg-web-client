// Live Bazaar, Vendor & Auction Browser runtime wired to SWG parity codecs
// and pure UI mediator state models.
//
// Browser/Node-safe ESM: pure module, zero host paths, zero credentials.

import { LoginError } from '../login.js';
import { parseParityMessage } from './index.js';
import {
  BazaarSurveyModel,
  AUCTION_SEARCH_TYPES,
  AUCTION_FLAGS,
} from './economy-messages.js';
import {
  encodeAuctionQueryHeadersMessage,
  encodeBidAuctionMessage,
  encodeCreateAuctionMessage,
  encodeRetrieveAuctionItemMessage,
} from './client-request-messages.js';
import { AuctionBazaarModel } from './ui-mediators-wave2.js';
import { VendorHarvesterModel } from './ui-mediators-tier6.js';

export const MAX_CREDIT_AMOUNT = 2_147_483_647; // Signed 32-bit wire int32 max
export const MAX_QUERY_OFFSET = 65_535; // Unsigned 16-bit wire u16 max

const DEFAULT_MAX_DETAILS = 512;
const DEFAULT_MAX_VENDORS = 128;
const DEFAULT_MAX_LISTINGS = 500;
const DEFAULT_MAX_RETRIEVED = 100;
const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_AUCTION_LENGTH_SEC = 86_400;
const MIN_AUCTION_LENGTH_SEC = 60;
const MAX_AUCTION_LENGTH_SEC = 30 * 86_400;
const MAX_TEXT_LEN = 128;
const MAX_DESC_LEN = 1_024;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const NUMERIC_ID_RE = /^-?\d{1,20}$/;
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const VALID_SORT_KEYS = new Set(['name', 'price', 'timeLeft', 'seller', 'type']);
const VALID_SORT_DIRS = new Set(['asc', 'desc']);
const RETRIEVABLE_STATUSES = new Set(['available', 'vendorStockroom', 'expired', 'won', 'cancelled']);

const LOCATION_SEARCH_NAME_TO_CODE = Object.freeze({
  galaxy: 0,
  planet: 1,
  region: 2,
  market: 3,
});

export const BAZAAR_VENDOR_TABS = Object.freeze([
  Object.freeze({
    id: 'myAuctions',
    label: 'My Auctions',
    pane: 'mySales',
    bazaarList: 'mySales',
    searchType: AUCTION_SEARCH_TYPES.AST_ByPlayerSales,
  }),
  Object.freeze({
    id: 'bids',
    label: 'Bids',
    pane: 'myBids',
    bazaarList: 'myBids',
    searchType: AUCTION_SEARCH_TYPES.AST_ByPlayerBids,
  }),
  Object.freeze({
    id: 'available',
    label: 'Available',
    pane: 'available',
    bazaarList: 'available',
    searchType: AUCTION_SEARCH_TYPES.AST_ByPlayerStockroom,
  }),
  Object.freeze({
    id: 'vendorStock',
    label: 'Vendor Stock',
    pane: 'vendorSellerSelling',
    bazaarList: 'vendorSelling',
    searchType: AUCTION_SEARCH_TYPES.AST_ByVendorSelling,
  }),
  Object.freeze({
    id: 'location',
    label: 'Location',
    pane: 'location',
    bazaarList: 'location',
    searchType: AUCTION_SEARCH_TYPES.AST_ByVendorSelling,
  }),
]);

const TAB_BY_ID = new Map(BAZAAR_VENDOR_TABS.map((t) => [t.id, t]));

const BAZAAR_LIST_TO_TABS = Object.freeze({
  mySales: ['myAuctions'],
  myBids: ['bids'],
  available: ['available'],
  vendorSelling: ['vendorStock'],
  vendorStockroom: ['vendorStock'],
  vendorOffers: ['vendorStock'],
  location: ['location'],
  all: ['location'],
});

const SEARCH_TYPE_TO_LISTS = Object.freeze({
  [AUCTION_SEARCH_TYPES.AST_ByAll]: ['all', 'location'],
  [AUCTION_SEARCH_TYPES.AST_ByCategory]: ['location'],
  [AUCTION_SEARCH_TYPES.AST_ByLocation]: ['location'],
  [AUCTION_SEARCH_TYPES.AST_ByPlayerSales]: ['mySales'],
  [AUCTION_SEARCH_TYPES.AST_ByPlayerBids]: ['myBids'],
  [AUCTION_SEARCH_TYPES.AST_ByPlayerStockroom]: ['available'],
  [AUCTION_SEARCH_TYPES.AST_ByVendorOffers]: ['vendorOffers'],
  [AUCTION_SEARCH_TYPES.AST_ByVendorSelling]: ['vendorSelling', 'location'],
  [AUCTION_SEARCH_TYPES.AST_ByVendorStockroom]: ['vendorStockroom'],
  [AUCTION_SEARCH_TYPES.AST_ByPlayerOffersToVendor]: ['vendorOffers'],
});

function invalidError(reason, detail) {
  const err = new LoginError('invalid');
  err.reason = reason;
  err.detail = detail;
  return err;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj, key) {
  return isPlainObject(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value);
}

function isSafeStringKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function toUint8Array(input) {
  if (!(input instanceof Uint8Array)) {
    throw new LoginError('protocol');
  }
  const backing = input.buffer;
  if (backing?.detached) {
    throw new LoginError('protocol');
  }
  return new Uint8Array(backing, input.byteOffset, input.byteLength);
}

function asWireUint8(encoded) {
  if (!(encoded instanceof Uint8Array)) {
    throw new LoginError('protocol');
  }
  const out = new Uint8Array(encoded.byteLength);
  out.set(encoded);
  return out;
}

function normalizeId(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (isForbiddenKey(trimmed) || !NUMERIC_ID_RE.test(trimmed)) {
      throw invalidError('invalid_id', 'Item/container ID must be a numeric 64-bit integer.');
    }
    return trimmed;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw invalidError('invalid_id', 'Numeric ID must be a safe integer.');
    }
    return String(value);
  }
  if (typeof value === 'bigint') {
    const s = value.toString();
    if (!NUMERIC_ID_RE.test(s)) {
      throw invalidError('invalid_id', 'BigInt ID out of range.');
    }
    return s;
  }
  throw invalidError('invalid_id', 'Missing or invalid ID.');
}

function trySafeKey(id) {
  const s = typeof id === 'string' || typeof id === 'number' || typeof id === 'bigint'
    ? String(id).trim()
    : '';
  if (isSafeStringKey(s)) return s;
  return null;
}

function validateStrictPositiveCredits(value, maxCredits, label = 'amount') {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw invalidError('invalid_amount', `${label} must be a strict integer number of credits.`);
  }
  if (!Number.isSafeInteger(value)) {
    throw invalidError('credit_overflow', `${label} exceeds safe integer bounds.`);
  }
  if (value <= 0) {
    throw invalidError('invalid_amount', `${label} must be greater than zero.`);
  }
  if (value > maxCredits) {
    throw invalidError('credit_cap_exceeded', `${label} exceeds maximum credit cap (${maxCredits}).`);
  }
  return value;
}

function sanitizeFilterText(value, maxLen = MAX_TEXT_LEN) {
  if (typeof value !== 'string') return '';
  if (!value.isWellFormed()) return '';
  const cleaned = value.trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function extractPlanet(location) {
  if (typeof location !== 'string' || !location) return null;
  const part = location.split('.')[0].trim().toLowerCase();
  return part || null;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function setBounded(map, key, value, maxSize) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function defaultFilter(pageSize) {
  return {
    query: '',
    category: null,
    planet: null,
    minPrice: 0,
    maxPrice: MAX_CREDIT_AMOUNT,
    instantOnly: false,
    sortKey: 'price',
    sortDir: 'asc',
    page: 1,
    pageSize,
    locationSearchType: 1,
    myVendorsOnly: false,
    queryOffset: 0,
    itemType: 0,
    itemTypeExactMatch: false,
    itemTemplateId: 0,
    priceFilterIncludesFee: false,
    container: '0',
  };
}

function makeEmptyPagination() {
  return {
    queryOffset: 0,
    hasMorePages: false,
    nextPageOffset: null,
    pageSize: 0,
    requestId: null,
    typeFlag: null,
    valid: false,
  };
}

function makeEmptyTabMaps() {
  return new Map(BAZAAR_VENDOR_TABS.map((t) => [t.id, new Map()]));
}

function makeEmptyPaginationMap() {
  return new Map(BAZAAR_VENDOR_TABS.map((t) => [t.id, makeEmptyPagination()]));
}

function resolveLocationSearchType(input, fallback = 1) {
  if (typeof input === 'number' && Number.isInteger(input) && input >= 0 && input <= 3) {
    return input;
  }
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    if (hasOwn(LOCATION_SEARCH_NAME_TO_CODE, key)) {
      return LOCATION_SEARCH_NAME_TO_CODE[key];
    }
  }
  return fallback;
}

function isInstantHeader(header) {
  const flags = Number.isFinite(header.flags) ? header.flags : 0;
  const vendorTransfer = Boolean(header.isVendorTransfer) || (flags & AUCTION_FLAGS.VENDOR_TRANSFER) !== 0;
  if (vendorTransfer) return true;
  return header.buyNowPrice > 0 && header.highBid >= header.buyNowPrice;
}

function makeSafeNumericHeaderField(value, maxCredits) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const n = Math.trunc(value);
  if (n < 0) return 0;
  return Math.min(n, maxCredits);
}

export function createBazaarVendorRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxDetails = clampInt(options.maxDetails, DEFAULT_MAX_DETAILS, 1, 4096);
  const maxVendors = clampInt(options.maxVendors, DEFAULT_MAX_VENDORS, 1, 1024);
  const maxListings = clampInt(options.maxListings, DEFAULT_MAX_LISTINGS, 1, 2000);
  const maxRetrievedQueue = clampInt(options.maxRetrievedQueue, DEFAULT_MAX_RETRIEVED, 1, 500);
  const pageSize = clampInt(options.pageSize, DEFAULT_PAGE_SIZE, 1, 100);
  const maxCredits = clampInt(options.maxCredits, MAX_CREDIT_AMOUNT, 1, MAX_CREDIT_AMOUNT);
  const initialTab = typeof options.initialTab === 'string' && TAB_BY_ID.has(options.initialTab)
    ? options.initialTab
    : 'myAuctions';
  const playerId = options.playerId !== undefined && options.playerId !== null
    ? trySafeKey(options.playerId)
    : null;
  const clock = typeof options.clock === 'function' ? options.clock : undefined;

  let bazaar = new BazaarSurveyModel({ maxDetails, maxVendors });
  let auctions = new AuctionBazaarModel({ maxListings, maxRetrievedQueue, pageSize, clock });
  let vendorHarvester = new VendorHarvesterModel();

  let activeTab = initialTab;
  let filter = defaultFilter(pageSize);
  let selectedListingId = null;
  let tabListings = makeEmptyTabMaps();
  let tabPagination = makeEmptyPaginationMap();
  let itemMetaById = new Map();
  let listingStatusById = new Map();
  let vendorStockKeys = new Set();
  let nextRequestId = 1;
  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    unknownPackets: 0,
    vendorSetPriceCount: 0,
  };

  const subscribers = new Set();

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function rebuildAuctionModelForTab(tabId) {
    const tab = TAB_BY_ID.get(tabId);
    if (!tab) return;
    const prevRetrieved = auctions.getRetrievedQueue();
    const model = new AuctionBazaarModel({
      maxListings,
      maxRetrievedQueue,
      pageSize: filter.pageSize,
      clock,
    });
    model.setPane(tab.pane);
    model.setFilter({
      query: filter.query,
      category: filter.category,
      planet: filter.planet,
      minPrice: filter.minPrice,
      maxPrice: filter.maxPrice,
      instantOnly: filter.instantOnly,
    });
    model.setSort(filter.sortKey, filter.sortDir);
    model.setPage(filter.page);
    for (const item of prevRetrieved) {
      model.enqueueRetrieved(item);
    }
    const items = tabListings.get(tabId);
    if (items) {
      for (const entry of items.values()) {
        model.upsertListing(entry);
      }
    }
    auctions = model;
  }

  function buildListingRecord(header, pane, statusOverride) {
    const itemId = String(header.itemId);
    const key = trySafeKey(itemId);
    if (!key) return null;

    const highBid = makeSafeNumericHeaderField(header.highBid, maxCredits);
    const buyNowPrice = makeSafeNumericHeaderField(header.buyNowPrice, maxCredits);
    const instant = isInstantHeader(header);
    const price = instant
      ? (buyNowPrice > 0 ? buyNowPrice : highBid)
      : (highBid > 0 ? highBid : buyNowPrice);
    const timer = typeof header.timer === 'number' && Number.isFinite(header.timer)
      ? Math.max(0, Math.trunc(header.timer))
      : 0;
    const ownerId = header.ownerId !== undefined && header.ownerId !== null
      ? String(header.ownerId)
      : '0';
    const highBidderId = header.highBidderId !== undefined && header.highBidderId !== null
      ? String(header.highBidderId)
      : '0';
    const myBid = makeSafeNumericHeaderField(header.myBid, maxCredits);
    const maxProxyBid = makeSafeNumericHeaderField(header.maxProxyBid, maxCredits);
    const entranceCharge = makeSafeNumericHeaderField(header.entranceCharge, maxCredits);
    const flags = typeof header.flags === 'number' && Number.isFinite(header.flags) ? header.flags : 0;
    const location = typeof header.location === 'string' ? header.location : '';
    const planet = extractPlanet(location);
    const isVendor = Boolean(header.isVendorTransfer) || (flags & AUCTION_FLAGS.VENDOR_TRANSFER) !== 0;

    const status = statusOverride ?? listingStatusById.get(itemId) ?? (
      pane === 'available'
        ? 'available'
        : pane === 'vendorSellerStockroom'
          ? 'vendorStockroom'
          : 'active'
    );

    const meta = {
      itemId,
      itemName: typeof header.itemName === 'string' && header.itemName ? header.itemName : `Item ${itemId}`,
      ownerId,
      ownerName: typeof header.ownerName === 'string' && header.ownerName ? header.ownerName : 'Unknown',
      highBidderId,
      highBidderName: typeof header.highBidderName === 'string' ? header.highBidderName : '',
      highBid,
      buyNowPrice,
      price,
      instant,
      myBid,
      maxProxyBid,
      timer,
      itemType: typeof header.itemType === 'number' && Number.isFinite(header.itemType) ? Math.trunc(header.itemType) : 0,
      resourceContainerClassCrc: typeof header.resourceContainerClassCrc === 'number' && Number.isFinite(header.resourceContainerClassCrc)
        ? Math.trunc(header.resourceContainerClassCrc)
        : 0,
      flags,
      entranceCharge,
      location,
      planet,
      isPremium: Boolean(header.isPremium) || (flags & AUCTION_FLAGS.PREMIUM_AUCTION) !== 0,
      isActive: header.isActive !== undefined ? Boolean(header.isActive) : (flags & AUCTION_FLAGS.ACTIVE) !== 0,
      isVendor,
      isMagicItem: Boolean(header.isMagicItem) || (flags & AUCTION_FLAGS.MAGIC_ITEM) !== 0,
      isOfferedItem: Boolean(header.isOfferedItem) || (flags & AUCTION_FLAGS.OFFERED_ITEM) !== 0,
      status,
    };
    setBounded(itemMetaById, itemId, meta, maxListings);
    setBounded(listingStatusById, itemId, status, maxListings);

    return {
      key,
      name: meta.itemName,
      seller: meta.ownerName,
      sellerKey: trySafeKey(ownerId),
      category: String(meta.itemType),
      planet,
      type: isVendor ? 'vendor' : 'auction',
      pane,
      price,
      highBid,
      buyoutPrice: buyNowPrice > 0 ? buyNowPrice : null,
      instant,
    };
  }

  function removeItemFromTabs(tabIds, itemId) {
    const key = trySafeKey(itemId);
    for (const tabId of tabIds) {
      const map = tabListings.get(tabId);
      if (map && key) map.delete(key);
    }
    if (key && tabIds.includes(activeTab)) {
      auctions.removeListing(key);
    }
  }

  function applyQueryHeadersResponse(msg) {
    if (!Array.isArray(msg.auctionData)) throw new LoginError('protocol');
    for (let i = 0; i < msg.auctionData.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(msg.auctionData, i) || !isPlainObject(msg.auctionData[i])) {
        throw new LoginError('protocol');
      }
    }
    bazaar.apply(msg);

    const listNames = hasOwn(SEARCH_TYPE_TO_LISTS, msg.typeFlag)
      ? SEARCH_TYPE_TO_LISTS[msg.typeFlag]
      : ['location'];

    const targetTabs = new Set();
    for (const listName of listNames) {
      const tabs = hasOwn(BAZAAR_LIST_TO_TABS, listName) ? BAZAAR_LIST_TO_TABS[listName] : [];
      for (const tabId of tabs) targetTabs.add(tabId);
    }

    const queryOffset = typeof msg.queryOffset === 'number' && Number.isFinite(msg.queryOffset)
      ? Math.max(0, Math.min(MAX_QUERY_OFFSET, Math.trunc(msg.queryOffset)))
      : 0;
    const hasMorePages = Boolean(msg.hasMorePages);
    const pageLen = msg.auctionData.length;
    const nextPageOffset = hasMorePages && pageLen > 0 && queryOffset + pageLen <= MAX_QUERY_OFFSET
      ? queryOffset + pageLen
      : null;

    for (const tabId of targetTabs) {
      const tab = TAB_BY_ID.get(tabId);
      if (!tab) continue;
      const nextMap = new Map();
      const statusHint = listNames.includes('available')
        ? 'available'
        : listNames.includes('vendorStockroom')
          ? 'vendorStockroom'
          : 'active';

      for (let i = 0; i < msg.auctionData.length; i += 1) {
        const header = msg.auctionData[i];
        if (header.itemId === undefined || header.itemId === null) continue;
        const entry = buildListingRecord(header, tab.pane, statusHint);
        if (!entry) continue;
        setBounded(nextMap, entry.key, entry, maxListings);

        if (
          listNames.includes('vendorSelling') ||
          listNames.includes('vendorStockroom') ||
          listNames.includes('vendorOffers')
        ) {
          vendorHarvester.upsertVendorItem({
            key: entry.key,
            name: entry.name,
            price: entry.buyoutPrice && entry.buyoutPrice > 0 ? entry.buyoutPrice : entry.price,
            stock: 1,
            forSale: Boolean(header.isActive) && !listNames.includes('vendorStockroom'),
          });
          vendorStockKeys.add(entry.key);
          while (vendorStockKeys.size > maxListings) {
            const oldestKey = vendorStockKeys.values().next().value;
            vendorStockKeys.delete(oldestKey);
          }
        }
      }

      tabListings.set(tabId, nextMap);
      tabPagination.set(tabId, {
        queryOffset,
        hasMorePages,
        nextPageOffset,
        pageSize: hasMorePages ? pageLen : (tabPagination.get(tabId)?.pageSize || pageLen),
        requestId: typeof msg.requestId === 'number' && Number.isFinite(msg.requestId)
          ? Math.trunc(msg.requestId)
          : null,
        typeFlag: typeof msg.typeFlag === 'number' && Number.isFinite(msg.typeFlag)
          ? Math.trunc(msg.typeFlag)
          : null,
        valid: true,
      });
    }

    if (targetTabs.has(activeTab)) {
      rebuildAuctionModelForTab(activeTab);
    }
  }

  function applySingleMessage(msg) {
    if (!isPlainObject(msg) || typeof msg.type !== 'string') return false;

    switch (msg.type) {
      case 'AuctionQueryHeadersResponseMessage':
        applyQueryHeadersResponse(msg);
        return true;

      case 'GetAuctionDetailsResponse':
      case 'CommoditiesItemTypeListResponse':
      case 'CommoditiesResourceTypeListResponse':
      case 'CreateAuctionResponseMessage':
      case 'BidAuctionResponseMessage':
        bazaar.apply(msg);
        return true;

      case 'AcceptAuctionResponseMessage': {
        bazaar.apply(msg);
        const itemId = msg.itemId !== undefined && msg.itemId !== null ? String(msg.itemId) : '';
        if (msg.result === 0 && itemId) {
          setBounded(listingStatusById, itemId, 'accepted', maxListings);
          vendorStockKeys.delete(itemId);
          const meta = itemMetaById.get(itemId);
          if (meta) setBounded(itemMetaById, itemId, { ...meta, status: 'accepted', isActive: false }, maxListings);
          removeItemFromTabs(['myAuctions', 'vendorStock', 'location'], itemId);
        }
        return true;
      }

      case 'CancelLiveAuctionResponseMessage': {
        bazaar.apply(msg);
        const itemId = msg.itemId !== undefined && msg.itemId !== null ? String(msg.itemId) : '';
        if (msg.result === 0 && itemId) {
          setBounded(listingStatusById, itemId, 'cancelled', maxListings);
          vendorStockKeys.delete(itemId);
          const meta = itemMetaById.get(itemId);
          if (meta) setBounded(itemMetaById, itemId, { ...meta, status: 'cancelled', isActive: false }, maxListings);
          removeItemFromTabs(['myAuctions', 'vendorStock', 'location'], itemId);
        }
        return true;
      }

      case 'RetrieveAuctionItemResponseMessage': {
        bazaar.apply(msg);
        const itemId = msg.itemId !== undefined && msg.itemId !== null ? String(msg.itemId) : '';
        if (msg.result === 0 && itemId) {
          const prevMeta = itemMetaById.get(itemId);
          setBounded(listingStatusById, itemId, 'retrieved', maxListings);
          vendorStockKeys.delete(itemId);
          if (prevMeta) {
            setBounded(itemMetaById, itemId, { ...prevMeta, status: 'retrieved', isActive: false }, maxListings);
          }
          removeItemFromTabs(['available', 'vendorStock'], itemId);
          const key = trySafeKey(itemId);
          if (key) {
            auctions.enqueueRetrieved({
              key,
              name: prevMeta?.itemName ?? `Item ${itemId}`,
              location: prevMeta?.location || 'bazaar',
            });
          }
        }
        return true;
      }

      case 'IsVendorOwnerResponseMessage': {
        bazaar.apply(msg);
        const isOwner = msg.result === 0 && msg.ownerResult === 0;
        vendorHarvester.setVendorOwner(isOwner);
        return true;
      }

      default:
        return false;
    }
  }

  function applyMessage(msg) {
    const handled = applySingleMessage(msg);
    if (handled) {
      stats = { ...stats, messagesApplied: stats.messagesApplied + 1 };
      notify();
    }
    return handled;
  }

  function applyPacket(bytes) {
    const view = toUint8Array(bytes);
    if (view.byteLength < 6) throw new LoginError('protocol');
    const parsed = parseParityMessage(view);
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

  function setTab(tab) {
    if (typeof tab !== 'string' || isForbiddenKey(tab) || !TAB_BY_ID.has(tab)) {
      return false;
    }
    activeTab = tab;
    filter = { ...filter, page: 1 };
    rebuildAuctionModelForTab(activeTab);
    notify();
    return true;
  }

  function setSearchFilter(nextFilter) {
    if (!isPlainObject(nextFilter)) return false;
    const updated = { ...filter };

    if (hasOwn(nextFilter, 'query')) {
      updated.query = sanitizeFilterText(nextFilter.query, MAX_TEXT_LEN).toLowerCase();
    }
    if (hasOwn(nextFilter, 'category')) {
      const cat = sanitizeFilterText(nextFilter.category, 48).toLowerCase();
      updated.category = cat || null;
    }
    if (hasOwn(nextFilter, 'planet')) {
      const planet = sanitizeFilterText(nextFilter.planet, 32).toLowerCase();
      updated.planet = planet || null;
    }
    if (hasOwn(nextFilter, 'minPrice')) {
      const v = nextFilter.minPrice;
      updated.minPrice = typeof v === 'number' && Number.isFinite(v)
        ? Math.max(0, Math.min(maxCredits, Math.trunc(v)))
        : 0;
    }
    if (hasOwn(nextFilter, 'maxPrice')) {
      const v = nextFilter.maxPrice;
      updated.maxPrice = typeof v === 'number' && Number.isFinite(v)
        ? Math.max(0, Math.min(maxCredits, Math.trunc(v)))
        : maxCredits;
    }
    if (updated.minPrice > updated.maxPrice) {
      const swap = updated.minPrice;
      updated.minPrice = updated.maxPrice;
      updated.maxPrice = swap;
    }
    if (hasOwn(nextFilter, 'instantOnly')) {
      updated.instantOnly = Boolean(nextFilter.instantOnly);
    }
    if (hasOwn(nextFilter, 'sortKey') && typeof nextFilter.sortKey === 'string' && VALID_SORT_KEYS.has(nextFilter.sortKey)) {
      updated.sortKey = nextFilter.sortKey;
    }
    if (hasOwn(nextFilter, 'sortDir') && typeof nextFilter.sortDir === 'string' && VALID_SORT_DIRS.has(nextFilter.sortDir)) {
      updated.sortDir = nextFilter.sortDir;
    }
    if (hasOwn(nextFilter, 'pageSize')) {
      updated.pageSize = clampInt(nextFilter.pageSize, updated.pageSize, 1, 100);
    }
    if (hasOwn(nextFilter, 'locationSearchType')) {
      updated.locationSearchType = resolveLocationSearchType(nextFilter.locationSearchType, updated.locationSearchType);
    }
    if (hasOwn(nextFilter, 'myVendorsOnly')) {
      updated.myVendorsOnly = Boolean(nextFilter.myVendorsOnly);
    }
    if (hasOwn(nextFilter, 'queryOffset')) {
      updated.queryOffset = clampInt(nextFilter.queryOffset, 0, 0, MAX_QUERY_OFFSET);
    }
    if (hasOwn(nextFilter, 'itemType')) {
      updated.itemType = clampInt(nextFilter.itemType, 0, -0x80000000, 0x7fffffff);
    }
    if (hasOwn(nextFilter, 'itemTypeExactMatch')) {
      updated.itemTypeExactMatch = Boolean(nextFilter.itemTypeExactMatch);
    }
    if (hasOwn(nextFilter, 'itemTemplateId')) {
      updated.itemTemplateId = clampInt(nextFilter.itemTemplateId, 0, -0x80000000, 0x7fffffff);
    }
    if (hasOwn(nextFilter, 'priceFilterIncludesFee')) {
      updated.priceFilterIncludesFee = Boolean(nextFilter.priceFilterIncludesFee);
    }
    if (hasOwn(nextFilter, 'container')) {
      try {
        updated.container = normalizeId(nextFilter.container);
      } catch {
        // Keep previous container id if invalid input supplied to filter update
      }
    }

    const resetPage = !hasOwn(nextFilter, 'page');
    updated.page = resetPage
      ? 1
      : clampInt(nextFilter.page, 1, 1, 10_000);

    filter = updated;
    auctions.setPageSize(filter.pageSize);
    auctions.setFilter({
      query: filter.query,
      category: filter.category,
      planet: filter.planet,
      minPrice: filter.minPrice,
      maxPrice: filter.maxPrice,
      instantOnly: filter.instantOnly,
    });
    auctions.setSort(filter.sortKey, filter.sortDir);
    auctions.setPage(filter.page);
    notify();
    return true;
  }

  function selectListing(id) {
    if (id === null || id === undefined || id === '') {
      selectedListingId = null;
      notify();
      return null;
    }
    let normalized;
    try {
      normalized = normalizeId(id);
    } catch {
      return null;
    }
    if (!itemMetaById.has(normalized) && !bazaar.getListing(normalized) && !bazaar.getDetails(normalized)) {
      return null;
    }
    selectedListingId = normalized;
    notify();
    return buildSelectedListingView(selectedListingId);
  }

  function buildQueryHeaders(overrideFilter) {
    const o = isPlainObject(overrideFilter) ? overrideFilter : {};
    const tab = TAB_BY_ID.get(activeTab) ?? BAZAAR_VENDOR_TABS[0];

    const searchType = hasOwn(o, 'searchType') && Number.isInteger(o.searchType) && o.searchType >= 0 && o.searchType <= 9
      ? o.searchType
      : tab.searchType;
    const locationSearchType = hasOwn(o, 'locationSearchType')
      ? resolveLocationSearchType(o.locationSearchType, filter.locationSearchType)
      : filter.locationSearchType;
    const requestId = hasOwn(o, 'requestId') && Number.isInteger(o.requestId)
      ? o.requestId
      : nextRequestId++;

    const rawMin = hasOwn(o, 'minPrice') ? o.minPrice : (hasOwn(o, 'priceFilterMin') ? o.priceFilterMin : filter.minPrice);
    const rawMax = hasOwn(o, 'maxPrice') ? o.maxPrice : (hasOwn(o, 'priceFilterMax') ? o.priceFilterMax : filter.maxPrice);
    const priceFilterMin = typeof rawMin === 'number' && Number.isFinite(rawMin)
      ? Math.max(0, Math.min(maxCredits, Math.trunc(rawMin)))
      : 0;
    const priceFilterMax = typeof rawMax === 'number' && Number.isFinite(rawMax)
      ? Math.max(0, Math.min(maxCredits, Math.trunc(rawMax)))
      : maxCredits;
    const finalMin = Math.min(priceFilterMin, priceFilterMax);
    const finalMax = Math.max(priceFilterMin, priceFilterMax);

    const queryOffset = hasOwn(o, 'queryOffset')
      ? clampInt(o.queryOffset, 0, 0, MAX_QUERY_OFFSET)
      : filter.queryOffset;
    const itemType = hasOwn(o, 'itemType')
      ? clampInt(o.itemType, 0, -0x80000000, 0x7fffffff)
      : filter.itemType;
    const itemTemplateId = hasOwn(o, 'itemTemplateId')
      ? clampInt(o.itemTemplateId, 0, -0x80000000, 0x7fffffff)
      : filter.itemTemplateId;
    const textFilterAll = hasOwn(o, 'textFilterAll')
      ? sanitizeFilterText(o.textFilterAll, MAX_TEXT_LEN)
      : (hasOwn(o, 'query') ? sanitizeFilterText(o.query, MAX_TEXT_LEN) : filter.query);
    const textFilterAny = hasOwn(o, 'textFilterAny')
      ? sanitizeFilterText(o.textFilterAny, MAX_TEXT_LEN)
      : '';
    const container = hasOwn(o, 'container') ? normalizeId(o.container) : filter.container;
    const myVendorsOnly = hasOwn(o, 'myVendorsOnly') ? Boolean(o.myVendorsOnly) : filter.myVendorsOnly;

    return asWireUint8(encodeAuctionQueryHeadersMessage({
      locationSearchType,
      requestId,
      searchType,
      itemType,
      itemTypeExactMatch: hasOwn(o, 'itemTypeExactMatch') ? Boolean(o.itemTypeExactMatch) : filter.itemTypeExactMatch,
      itemTemplateId,
      textFilterAll,
      textFilterAny,
      priceFilterMin: finalMin,
      priceFilterMax: finalMax,
      priceFilterIncludesFee: hasOwn(o, 'priceFilterIncludesFee')
        ? Boolean(o.priceFilterIncludesFee)
        : filter.priceFilterIncludesFee,
      advancedSearch: hasOwn(o, 'advancedSearch') && Array.isArray(o.advancedSearch) ? o.advancedSearch : [],
      advancedSearchMatchAllAny: hasOwn(o, 'advancedSearchMatchAllAny')
        ? clampInt(o.advancedSearchMatchAllAny, 0, 0, 3)
        : 0,
      container,
      myVendorsOnly,
      queryOffset,
    }));
  }

  function buildBid(id, amount, bidOpts) {
    const itemId = normalizeId(id);
    const bidAmount = validateStrictPositiveCredits(amount, maxCredits, 'Bid amount');
    const o = isPlainObject(bidOpts) ? bidOpts : {};

    let maxProxyBid = bidAmount;
    if (hasOwn(o, 'maxProxyBid') && o.maxProxyBid !== undefined && o.maxProxyBid !== null) {
      maxProxyBid = validateStrictPositiveCredits(o.maxProxyBid, maxCredits, 'Max proxy bid');
      if (maxProxyBid < bidAmount) {
        throw invalidError('invalid_proxy_bid', 'Max proxy bid must be >= bid amount.');
      }
    }

    let availableCredits;
    if (hasOwn(o, 'availableCredits') && o.availableCredits !== undefined && o.availableCredits !== null) {
      if (typeof o.availableCredits !== 'number' || !Number.isSafeInteger(o.availableCredits) || o.availableCredits < 0) {
        throw invalidError('invalid_credits', 'Available credits must be a non-negative integer.');
      }
      availableCredits = o.availableCredits;
      if (maxProxyBid > availableCredits) {
        throw invalidError('insufficient_credits', 'Insufficient credits for bid.');
      }
    }

    const status = listingStatusById.get(itemId);
    if (status === 'cancelled' || status === 'accepted' || status === 'retrieved') {
      throw invalidError('auction_closed', `Cannot bid on listing in state "${status}".`);
    }

    const meta = itemMetaById.get(itemId);
    const key = trySafeKey(itemId);

    if (meta && key) {
      // Ensure the active model knows about this listing when validating cross-tab bids
      const tempModel = new AuctionBazaarModel({ maxListings, maxRetrievedQueue, pageSize, clock });
      tempModel.upsertListing({
        key,
        name: meta.itemName,
        seller: meta.ownerName,
        sellerKey: trySafeKey(meta.ownerId),
        category: String(meta.itemType),
        planet: meta.planet,
        type: meta.isVendor ? 'vendor' : 'auction',
        pane: 'all',
        price: meta.price,
        highBid: meta.highBid,
        buyoutPrice: meta.buyNowPrice > 0 ? meta.buyNowPrice : null,
        instant: meta.instant,
      });

      const bidderKey = hasOwn(o, 'bidderId') ? trySafeKey(o.bidderId) : playerId;
      if (o.instantBuy === true || meta.instant) {
        const res = tempModel.validateBuyout(key, {
          availableCredits,
          buyerKey: bidderKey,
        });
        if (!res.ok) throw invalidError(res.code, res.error);
        const buyoutPrice = res.action.amount;
        if (buyoutPrice > maxCredits) {
          throw invalidError('credit_cap_exceeded', `Buyout exceeds maximum credit cap (${maxCredits}).`);
        }
        if (bidAmount !== buyoutPrice) {
          throw invalidError(
            'instant_buy_price_mismatch',
            `Instant purchase requires exact buyout amount (${buyoutPrice}).`,
          );
        }
        return asWireUint8(encodeBidAuctionMessage({
          itemId,
          bid: buyoutPrice,
          maxProxyBid: buyoutPrice,
        }));
      }

      const res = tempModel.validateBid(key, bidAmount, {
        proxyAmount: maxProxyBid,
        availableCredits,
        bidderKey,
      });
      if (!res.ok) throw invalidError(res.code, res.error);
    }

    return asWireUint8(encodeBidAuctionMessage({
      itemId,
      bid: bidAmount,
      maxProxyBid,
    }));
  }

  function buildCreateAuction(draft) {
    if (!isPlainObject(draft)) {
      throw invalidError('invalid_draft', 'Auction draft must be an object.');
    }
    const itemId = normalizeId(draft.itemId);
    const containerId = hasOwn(draft, 'containerId') ? normalizeId(draft.containerId) : '0';
    const rawName = hasOwn(draft, 'itemLocalizedName') ? draft.itemLocalizedName : draft.name;
    const itemLocalizedName = sanitizeFilterText(rawName, MAX_TEXT_LEN);
    if (!itemLocalizedName) {
      throw invalidError('invalid_name', 'Auction item name is required.');
    }
    const rawPrice = hasOwn(draft, 'minimumBid') ? draft.minimumBid : draft.price;
    const minimumBid = validateStrictPositiveCredits(rawPrice, maxCredits, 'Minimum bid');

    const rawLen = hasOwn(draft, 'auctionLength') ? draft.auctionLength : DEFAULT_AUCTION_LENGTH_SEC;
    if (typeof rawLen !== 'number' || !Number.isInteger(rawLen) || rawLen < MIN_AUCTION_LENGTH_SEC || rawLen > MAX_AUCTION_LENGTH_SEC) {
      throw invalidError(
        'invalid_length',
        `Auction length must be an integer between ${MIN_AUCTION_LENGTH_SEC} and ${MAX_AUCTION_LENGTH_SEC} seconds.`,
      );
    }

    const rawDesc = hasOwn(draft, 'userDescription') ? draft.userDescription : (draft.description ?? '');
    if (typeof rawDesc !== 'string' || !rawDesc.isWellFormed() || rawDesc.length > MAX_DESC_LEN) {
      throw invalidError('invalid_description', `Description must be a string up to ${MAX_DESC_LEN} characters.`);
    }

    return asWireUint8(encodeCreateAuctionMessage({
      itemId,
      itemLocalizedName,
      containerId,
      minimumBid,
      auctionLength: rawLen,
      userDescription: rawDesc,
      premium: Boolean(draft.premium),
    }));
  }

  function buildRetrieve(id, retrieveOpts) {
    const itemId = normalizeId(id);
    const o = isPlainObject(retrieveOpts) ? retrieveOpts : {};
    const status = listingStatusById.get(itemId);
    if (status === 'retrieved') {
      throw invalidError('already_retrieved', 'Item has already been retrieved.');
    }
    if (status && !RETRIEVABLE_STATUSES.has(status)) {
      throw invalidError('not_retrievable', `Cannot retrieve item in state "${status}".`);
    }
    const ownership = bazaar.getVendorOwnership();
    const fallbackContainer = ownership?.containerId ?? '0';
    const containerId = hasOwn(o, 'containerId') ? normalizeId(o.containerId) : fallbackContainer;

    return asWireUint8(encodeRetrieveAuctionItemMessage({
      itemId,
      containerId,
    }));
  }

  function buildVendorSetPrice(id, price) {
    const itemId = normalizeId(id);
    const key = trySafeKey(itemId);
    if (!key) throw invalidError('invalid_id', 'Invalid vendor item ID.');
    const nextPrice = validateStrictPositiveCredits(price, maxCredits, 'Vendor item price');

    const ownership = bazaar.getVendorOwnership();
    const res = vendorHarvester.setVendorItemPrice(key, nextPrice);
    if (!res.ok) {
      throw invalidError(res.code, res.error);
    }

    const prevMeta = itemMetaById.get(itemId);
    const previousPrice = prevMeta ? prevMeta.price : null;
    if (prevMeta) {
      const updatedMeta = {
        ...prevMeta,
        price: nextPrice,
        buyNowPrice: nextPrice,
      };
      setBounded(itemMetaById, itemId, updatedMeta, maxListings);
    }

    const vendorMap = tabListings.get('vendorStock');
    if (vendorMap && vendorMap.has(key)) {
      const existing = vendorMap.get(key);
      vendorMap.set(key, {
        ...existing,
        price: nextPrice,
        buyoutPrice: nextPrice,
      });
    }
    const locationMap = tabListings.get('location');
    if (locationMap && locationMap.has(key)) {
      const existing = locationMap.get(key);
      locationMap.set(key, {
        ...existing,
        price: nextPrice,
        buyoutPrice: nextPrice,
      });
    }
    if (activeTab === 'vendorStock' || activeTab === 'location') {
      rebuildAuctionModelForTab(activeTab);
    }

    stats = { ...stats, vendorSetPriceCount: stats.vendorSetPriceCount + 1 };
    notify();

    return Object.freeze({
      ok: true,
      type: 'VendorSetPrice',
      itemId,
      price: nextPrice,
      previousPrice,
      containerId: ownership?.containerId ?? '0',
    });
  }

  function enrichListing(entry) {
    const meta = itemMetaById.get(entry.key) ?? null;
    const details = bazaar.getDetails(entry.key) ?? null;
    const status = listingStatusById.get(entry.key) ?? 'active';
    return {
      ...entry,
      itemId: entry.key,
      location: meta?.location ?? '',
      ownerId: meta?.ownerId ?? '0',
      ownerName: meta?.ownerName ?? entry.seller,
      highBidderId: meta?.highBidderId ?? '0',
      highBidderName: meta?.highBidderName ?? '',
      myBid: meta?.myBid ?? 0,
      maxProxyBid: meta?.maxProxyBid ?? 0,
      timer: meta?.timer ?? 0,
      flags: meta?.flags ?? 0,
      entranceCharge: meta?.entranceCharge ?? 0,
      isPremium: Boolean(meta?.isPremium),
      isActive: meta ? Boolean(meta.isActive) : true,
      isVendor: Boolean(meta?.isVendor),
      isMagicItem: Boolean(meta?.isMagicItem),
      isOfferedItem: Boolean(meta?.isOfferedItem),
      status,
      hasDetails: Boolean(details),
      details,
    };
  }

  function buildSelectedListingView(id) {
    if (!id) return null;
    const key = trySafeKey(id);
    const meta = itemMetaById.get(id);
    const details = bazaar.getDetails(id) ?? null;
    const listEntry = key ? tabListings.get(activeTab)?.get(key) : null;
    if (!meta && !listEntry && !details) return null;

    const status = listingStatusById.get(id) ?? 'active';
    return {
      itemId: id,
      name: meta?.itemName ?? listEntry?.name ?? `Item ${id}`,
      seller: meta?.ownerName ?? listEntry?.seller ?? 'Unknown',
      ownerId: meta?.ownerId ?? '0',
      highBidderName: meta?.highBidderName ?? '',
      highBid: meta?.highBid ?? listEntry?.highBid ?? 0,
      price: meta?.price ?? listEntry?.price ?? 0,
      buyoutPrice: meta?.buyNowPrice > 0 ? meta.buyNowPrice : (listEntry?.buyoutPrice ?? null),
      instant: meta?.instant ?? Boolean(listEntry?.instant),
      myBid: meta?.myBid ?? 0,
      maxProxyBid: meta?.maxProxyBid ?? 0,
      timer: meta?.timer ?? 0,
      location: meta?.location ?? '',
      planet: meta?.planet ?? listEntry?.planet ?? null,
      category: meta ? String(meta.itemType) : (listEntry?.category ?? '0'),
      isVendor: Boolean(meta?.isVendor),
      isActive: meta ? Boolean(meta.isActive) : true,
      isPremium: Boolean(meta?.isPremium),
      isMagicItem: Boolean(meta?.isMagicItem),
      isOfferedItem: Boolean(meta?.isOfferedItem),
      status,
      canRetrieve: RETRIEVABLE_STATUSES.has(status),
      hasDetails: Boolean(details),
      details,
    };
  }

  function getSnapshot() {
    const tab = TAB_BY_ID.get(activeTab) ?? BAZAAR_VENDOR_TABS[0];
    const bazaarSnap = bazaar.snapshot();
    const rawPage = auctions.getPageView();
    const serverPage = tabPagination.get(activeTab) ?? makeEmptyPagination();
    const ownership = bazaarSnap.vendorOwnership;
    const harvesterSnap = vendorHarvester.getHarvesterSnapshot();

    const vendorStock = [];
    for (const key of vendorStockKeys) {
      const meta = itemMetaById.get(key);
      if (meta) {
        const status = listingStatusById.get(key) ?? meta.status;
        if (status === 'cancelled' || status === 'accepted' || status === 'retrieved') {
          vendorStockKeys.delete(key);
          continue;
        }
        vendorStock.push({
          itemId: meta.itemId,
          name: meta.itemName,
          price: meta.price,
          buyoutPrice: meta.buyNowPrice > 0 ? meta.buyNowPrice : null,
          isActive: meta.isActive,
          status,
          location: meta.location,
        });
      }
    }

    return deepFreeze({
      activeTab: tab.id,
      activeTabLabel: tab.label,
      activePane: tab.pane,
      tabs: BAZAAR_VENDOR_TABS.map((t) => ({ id: t.id, label: t.label })),
      filter: { ...filter },
      pageView: {
        pane: rawPage.pane,
        page: rawPage.page,
        pageSize: rawPage.pageSize,
        totalItems: rawPage.totalItems,
        totalPages: rawPage.totalPages,
        sortKey: rawPage.sortKey,
        sortDir: rawPage.sortDir,
        queryOffset: serverPage.queryOffset,
        hasMorePages: serverPage.hasMorePages,
        nextPageOffset: serverPage.nextPageOffset,
        items: rawPage.items.map(enrichListing),
      },
      selectedListingId,
      selectedListing: buildSelectedListingView(selectedListingId),
      vendor: {
        ownership: ownership ? { ...ownership } : null,
        isOwner: Boolean(ownership?.isOwner),
        containerId: ownership?.containerId ?? null,
        marketName: ownership?.marketName ?? '',
        maxPageSize: ownership?.maxPageSize ?? 0,
        stockCount: harvesterSnap.stockCount,
        stock: vendorStock,
      },
      retrievedQueue: [...auctions.getRetrievedQueue()],
      lastResponses: {
        create: bazaar.getLastResponse('create') ?? null,
        bid: bazaar.getLastResponse('bid') ?? null,
        accept: bazaar.getLastResponse('accept') ?? null,
        cancel: bazaar.getLastResponse('cancel') ?? null,
        retrieve: bazaar.getLastResponse('retrieve') ?? null,
      },
      catalogs: {
        itemTypeListVersion: bazaarSnap.itemTypeListVersion,
        resourceTypeListVersion: bazaarSnap.resourceTypeListVersion,
      },
      stats: {
        ...stats,
        listingsCount: itemMetaById.size,
        detailsCount: bazaarSnap.detailsCount,
      },
      limits: {
        maxCredits,
        maxListings,
        maxDetails,
        maxVendors,
        pageSize,
      },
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
    auctions = new AuctionBazaarModel({ maxListings, maxRetrievedQueue, pageSize, clock });
    vendorHarvester = new VendorHarvesterModel();
    activeTab = initialTab;
    filter = defaultFilter(pageSize);
    selectedListingId = null;
    tabListings = makeEmptyTabMaps();
    tabPagination = makeEmptyPaginationMap();
    itemMetaById = new Map();
    listingStatusById = new Map();
    vendorStockKeys = new Set();
    nextRequestId = 1;
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      unknownPackets: 0,
      vendorSetPriceCount: 0,
    };
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    setTab,
    setSearchFilter,
    selectListing,
    buildQueryHeaders,
    buildBid,
    buildCreateAuction,
    buildRetrieve,
    buildVendorSetPrice,
    getSnapshot,
    subscribe,
    reset,
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode, LoginError } from '../lib/login.js';
import {
  AUCTION_FLAGS,
  AUCTION_SEARCH_TYPES,
  parseEconomyMessage,
} from '../lib/parity/economy-messages.js';
import {
  parseAuctionQueryHeadersMessage,
  parseBidAuctionMessage,
  parseCreateAuctionMessage,
  parseRetrieveAuctionItemMessage,
} from '../lib/parity/client-request-messages.js';
import {
  BAZAAR_VENDOR_TABS,
  MAX_CREDIT_AMOUNT,
  createBazaarVendorRuntime,
} from '../lib/parity/live-bazaar-vendor.js';
import { mountBazaarVendorPanel } from '../public/parity-bazaar-vendor.js';

// --- Binary wire helpers (test-only) ---
function writeWire(name, memberCount, parts = []) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(memberCount, 0);
  header.writeUInt32LE(opcode(name), 2);
  return Buffer.concat([header, ...parts]);
}

function u8(v) {
  return Buffer.from([v & 0xff]);
}

function u16(v) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v & 0xffff, 0);
  return b;
}

function u32(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0, 0);
  return b;
}

function i32(v) {
  const b = Buffer.alloc(4);
  b.writeInt32LE(v, 0);
  return b;
}

function id64(v) {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(v), 0);
  return b;
}

function text(s) {
  const raw = Buffer.from(s, 'utf8');
  return Buffer.concat([u16(raw.length), raw]);
}

function wide(s) {
  const raw = Buffer.from(s, 'utf16le');
  return Buffer.concat([u32(s.length), raw]);
}

function encodeQueryHeadersResponse({
  requestId = 1,
  typeFlag = AUCTION_SEARCH_TYPES.AST_ByVendorSelling,
  items = [],
  queryOffset = 0,
  hasMorePages = false,
}) {
  const strings = [];
  const wides = [];
  const strIdx = (s) => {
    let i = strings.indexOf(s);
    if (i < 0) {
      i = strings.length;
      strings.push(s);
    }
    return i;
  };
  const wideIdx = (s) => {
    let i = wides.indexOf(s);
    if (i < 0) {
      i = wides.length;
      wides.push(s);
    }
    return i;
  };

  const rows = items.map((item) => Buffer.concat([
    id64(item.itemId),
    u8(wideIdx(item.itemName ?? 'Item')),
    i32(item.highBid ?? 0),
    i32(item.timer ?? 3600),
    i32(item.buyNowPrice ?? 0),
    u16(strIdx(item.location ?? 'tatooine.mos_eisley')),
    id64(item.ownerId ?? '100'),
    u16(strIdx(item.ownerName ?? 'SellerOne')),
    id64(item.highBidderId ?? '0'),
    u16(strIdx(item.highBidderName ?? '')),
    i32(item.maxProxyBid ?? 0),
    i32(item.myBid ?? 0),
    i32(item.itemType ?? 1001),
    i32(item.resourceContainerClassCrc ?? 0),
    i32(item.flags ?? AUCTION_FLAGS.ACTIVE),
    i32(item.entranceCharge ?? 0),
  ]));

  return writeWire('AuctionQueryHeadersResponseMessage', 8, [
    i32(requestId),
    i32(typeFlag),
    u32(strings.length),
    ...strings.map(text),
    u32(wides.length),
    ...wides.map(wide),
    u32(rows.length),
    ...rows,
    u16(queryOffset),
    u8(hasMorePages ? 1 : 0),
  ]);
}

function encodeAuctionDetailsResponse({
  itemId,
  userDescription = '',
  propertyList = [],
  templateName = 'object/tangible/item.iff',
  appearanceString = 'appearance/item.apt',
}) {
  return writeWire('GetAuctionDetailsResponse', 2, [
    id64(itemId),
    wide(userDescription),
    u32(propertyList.length),
    ...propertyList.map((p) => Buffer.concat([text(p.name), wide(p.value)])),
    text(templateName),
    text(appearanceString),
  ]);
}

function encodeIsVendorOwnerResponse({
  ownerResult = 0,
  result = 0,
  containerId = '9001',
  marketName = 'Mos Eisley Emporium',
  maxPageSize = 20,
}) {
  return writeWire('IsVendorOwnerResponseMessage', 6, [
    i32(ownerResult),
    i32(result),
    id64(containerId),
    text(marketName),
    u16(maxPageSize),
  ]);
}

function encodeRetrieveResponse(itemId, result = 0) {
  return writeWire('RetrieveAuctionItemResponseMessage', 3, [id64(itemId), i32(result)]);
}

function encodeCancelResponse(itemId, result = 0, vendorRefusal = false) {
  return writeWire('CancelLiveAuctionResponseMessage', 4, [id64(itemId), i32(result), u8(vendorRefusal ? 1 : 0)]);
}

function encodeAcceptResponse(itemId, result = 0) {
  return writeWire('AcceptAuctionResponseMessage', 3, [id64(itemId), i32(result)]);
}

// --- Strict XSS-forbidding mock DOM ---
function makeMockDocument() {
  const forbid = (name) => () => {
    throw new Error(`Forbidden DOM sink accessed: ${name}`);
  };
  function makeNode(tag) {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      checked: false,
      disabled: false,
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      get firstChild() {
        return this.children[0] ?? null;
      },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const i = this.children.indexOf(child);
        if (i >= 0) {
          this.children.splice(i, 1);
          child.parentNode = null;
        }
        return child;
      },
      replaceChildren(...next) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        for (const c of next) this.appendChild(c);
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(type) {
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn({ type, target: this, preventDefault() {} });
        }
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      findAll(predicate, out = []) {
        if (predicate(this)) out.push(this);
        for (const c of this.children) c.findAll(predicate, out);
        return out;
      },
    };
    Object.defineProperty(node, 'innerHTML', { get: forbid('innerHTML'), set: forbid('innerHTML') });
    Object.defineProperty(node, 'outerHTML', { get: forbid('outerHTML'), set: forbid('outerHTML') });
    Object.defineProperty(node, 'insertAdjacentHTML', { get: forbid('insertAdjacentHTML') });
    return node;
  }
  return {
    createElement: (tag) => makeNode(tag),
  };
}

test('createBazaarVendorRuntime returns frozen API and deep-frozen immutable snapshots', () => {
  const rt = createBazaarVendorRuntime();
  assert.equal(Object.isFrozen(rt), true);
  for (const key of [
    'applyPacket',
    'applyMessage',
    'setTab',
    'setSearchFilter',
    'selectListing',
    'buildQueryHeaders',
    'buildBid',
    'buildCreateAuction',
    'buildRetrieve',
    'buildVendorSetPrice',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[key], 'function', `Missing method ${key}`);
  }
  assert.equal(BAZAAR_VENDOR_TABS.length, 5);

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.pageView), true);
  assert.equal(Object.isFrozen(snap.pageView.items), true);
  assert.equal(Object.isFrozen(snap.filter), true);
  assert.equal(Object.isFrozen(snap.vendor), true);
  assert.throws(() => { snap.activeTab = 'bids'; }, TypeError);
  assert.throws(() => { snap.filter.query = 'tamper'; }, TypeError);
});

test('economy-messages codec round-trip feeds headers, details, pagination, filters, and vendor tabs', () => {
  const rt = createBazaarVendorRuntime({ pageSize: 2, playerId: '999' });

  const vendorPkt = encodeQueryHeadersResponse({
    requestId: 42,
    typeFlag: AUCTION_SEARCH_TYPES.AST_ByVendorSelling,
    queryOffset: 0,
    hasMorePages: true,
    items: [
      {
        itemId: '1001',
        itemName: 'T21 Rifle',
        highBid: 5000,
        buyNowPrice: 12000,
        location: 'tatooine.mos_eisley',
        ownerId: '200',
        ownerName: 'ArmsDealer',
        itemType: 10,
        flags: AUCTION_FLAGS.ACTIVE | AUCTION_FLAGS.VENDOR_TRANSFER,
        timer: 7200,
      },
      {
        itemId: '1002',
        itemName: 'Composite Helmet',
        highBid: 3000,
        buyNowPrice: 0,
        location: 'naboo.theed',
        ownerId: '201',
        ownerName: 'ArmorSmith',
        itemType: 20,
        flags: AUCTION_FLAGS.ACTIVE,
        timer: 1800,
      },
      {
        itemId: '1003',
        itemName: 'Bacta Stim',
        highBid: 800,
        buyNowPrice: 900,
        location: 'tatooine.bestine',
        ownerId: '202',
        ownerName: 'MedicPro',
        itemType: 30,
        flags: AUCTION_FLAGS.ACTIVE,
        timer: 600,
      },
    ],
  });

  // Verify real economy-messages parser agrees with runtime.applyPacket
  const parsed = parseEconomyMessage(vendorPkt);
  assert.equal(parsed.type, 'AuctionQueryHeadersResponseMessage');
  assert.equal(parsed.auctionData.length, 3);

  const applied = rt.applyPacket(vendorPkt);
  assert.equal(applied.type, 'AuctionQueryHeadersResponseMessage');

  // Same vendor selling response populates both Vendor Stock and Location tabs
  assert.equal(rt.setTab('vendorStock'), true);
  let snap = rt.getSnapshot();
  assert.equal(snap.pageView.totalItems, 3);
  assert.equal(snap.pageView.items.length, 2);
  assert.equal(snap.pageView.totalPages, 2);
  assert.equal(snap.pageView.hasMorePages, true);
  assert.equal(snap.pageView.nextPageOffset, 3);

  // Page 2
  assert.equal(rt.setSearchFilter({ page: 2 }), true);
  snap = rt.getSnapshot();
  assert.equal(snap.pageView.items.length, 1);
  assert.equal(snap.pageView.items[0].itemId, '1001');

  // Planet + sort filter on Location tab
  assert.equal(rt.setTab('location'), true);
  assert.equal(rt.setSearchFilter({ planet: 'tatooine', sortKey: 'name', sortDir: 'desc' }), true);
  snap = rt.getSnapshot();
  assert.equal(snap.pageView.totalItems, 2);
  assert.deepEqual(snap.pageView.items.map((i) => i.name), ['T21 Rifle', 'Bacta Stim']);

  // Category & price range filters
  assert.equal(rt.setSearchFilter({ planet: '', category: '30', minPrice: 100, maxPrice: 1000 }), true);
  snap = rt.getSnapshot();
  assert.equal(snap.pageView.totalItems, 1);
  assert.equal(snap.pageView.items[0].itemId, '1003');

  // Auction details attach to selected listing
  rt.applyPacket(encodeAuctionDetailsResponse({
    itemId: '1001',
    userDescription: 'Master crafted T21',
    propertyList: [{ name: 'damage', value: '450-620' }],
  }));
  const selected = rt.selectListing('1001');
  assert.equal(selected.itemId, '1001');
  assert.equal(selected.details.userDescription, 'Master crafted T21');
  assert.deepEqual(selected.details.propertyList, [{ name: 'damage', value: '450-620' }]);

  // buildQueryHeaders round-trips cleanly via client-request-messages codec
  const qBytes = rt.buildQueryHeaders({ query: 'rifle', queryOffset: 25, locationSearchType: 'planet' });
  assert.equal(qBytes instanceof Uint8Array, true);
  const qParsed = parseAuctionQueryHeadersMessage(qBytes);
  assert.equal(qParsed.textFilterAll, 'rifle');
  assert.equal(qParsed.queryOffset, 25);
  assert.equal(qParsed.locationSearchType, 1);
  assert.equal(qParsed.searchType, AUCTION_SEARCH_TYPES.AST_ByVendorSelling);
});

test('bid, instant-buy, create auction, retrieve, cancel, and accept validation & state transitions', () => {
  const rt = createBazaarVendorRuntime({ playerId: '500', maxCredits: 100_000 });

  // Populate live auction, instant vendor item, and self-owned auction
  rt.applyPacket(encodeQueryHeadersResponse({
    requestId: 2,
    typeFlag: AUCTION_SEARCH_TYPES.AST_ByAll,
    items: [
      {
        itemId: '2001',
        itemName: 'Rare Holocron',
        highBid: 1000,
        buyNowPrice: 5000,
        ownerId: '600',
        ownerName: 'JediSeller',
        flags: AUCTION_FLAGS.ACTIVE,
      },
      {
        itemId: '2002',
        itemName: 'Speeder Bike',
        highBid: 4000,
        buyNowPrice: 4000,
        ownerId: '601',
        ownerName: 'GarageOwner',
        flags: AUCTION_FLAGS.ACTIVE | AUCTION_FLAGS.VENDOR_TRANSFER,
      },
      {
        itemId: '2003',
        itemName: 'My Own Hat',
        highBid: 50,
        buyNowPrice: 100,
        ownerId: '500',
        ownerName: 'Me',
        flags: AUCTION_FLAGS.ACTIVE,
      },
    ],
  }));

  // Valid auction bid encodes cleanly
  const bidPkt = rt.buildBid('2001', 1500, { maxProxyBid: 2500, availableCredits: 10_000 });
  const bidParsed = parseBidAuctionMessage(bidPkt);
  assert.equal(bidParsed.itemId, '2001');
  assert.equal(bidParsed.bid, 1500);
  assert.equal(bidParsed.maxProxyBid, 2500);

  // Instant-buy requires exact buyout price
  assert.throws(() => rt.buildBid('2002', 3999), LoginError);
  const buyPkt = rt.buildBid('2002', 4000);
  assert.equal(parseBidAuctionMessage(buyPkt).bid, 4000);

  // Reject non-integer, zero, negative, NaN, Infinity, cap overflow, too-low, self-bid, insufficient credits
  for (const badAmount of [0, -100, 1200.5, NaN, Infinity, -Infinity, 100_001, MAX_CREDIT_AMOUNT + 1, '1500']) {
    assert.throws(() => rt.buildBid('2001', badAmount), LoginError);
  }
  assert.throws(() => rt.buildBid('2001', 1000), LoginError); // must exceed highBid 1000
  assert.throws(() => rt.buildBid('2003', 200), LoginError); // self-bid
  assert.throws(() => rt.buildBid('2001', 5000, { availableCredits: 4999 }), LoginError);

  // CreateAuction encodes and rejects bad drafts
  const createPkt = rt.buildCreateAuction({
    itemId: '3001',
    name: 'Crafted Vibroblade',
    containerId: '900',
    minimumBid: 2500,
    auctionLength: 86400,
    description: 'High slice damage',
    premium: true,
  });
  const createParsed = parseCreateAuctionMessage(createPkt);
  assert.equal(createParsed.itemId, '3001');
  assert.equal(createParsed.minimumBid, 2500);
  assert.equal(createParsed.premium, true);
  assert.throws(() => rt.buildCreateAuction({ itemId: '3001', name: '', minimumBid: 100 }), LoginError);
  assert.throws(() => rt.buildCreateAuction({ itemId: '3001', name: 'X', minimumBid: 0 }), LoginError);
  assert.throws(() => rt.buildCreateAuction({ itemId: '3001', name: 'X', minimumBid: 100, auctionLength: 5 }), LoginError);

  // Cancel & Accept remove items from active lists and block subsequent bids
  rt.applyPacket(encodeCancelResponse('2001', 0));
  assert.throws(() => rt.buildBid('2001', 2000), LoginError);
  rt.applyPacket(encodeAcceptResponse('2002', 0));
  assert.throws(() => rt.buildBid('2002', 4000), LoginError);

  // Retrieve flow via available tab
  rt.applyPacket(encodeQueryHeadersResponse({
    requestId: 3,
    typeFlag: AUCTION_SEARCH_TYPES.AST_ByPlayerStockroom,
    items: [{ itemId: '4001', itemName: 'Claimed Crate', highBid: 0, buyNowPrice: 0, ownerId: '500' }],
  }));
  const retPkt = rt.buildRetrieve('4001', { containerId: '777' });
  const retParsed = parseRetrieveAuctionItemMessage(retPkt);
  assert.equal(retParsed.itemId, '4001');
  assert.equal(retParsed.containerId, '777');

  rt.applyPacket(encodeRetrieveResponse('4001', 0));
  const snap = rt.getSnapshot();
  assert.equal(snap.retrievedQueue.length, 1);
  assert.equal(snap.retrievedQueue[0].key, '4001');
  assert.throws(() => rt.buildRetrieve('4001'), LoginError); // already retrieved
});

test('vendor ownership & set-price management, prototype-key & non-finite guards', () => {
  const rt = createBazaarVendorRuntime();

  rt.applyPacket(encodeQueryHeadersResponse({
    requestId: 10,
    typeFlag: AUCTION_SEARCH_TYPES.AST_ByVendorSelling,
    items: [{
      itemId: '5001',
      itemName: 'Power Bit',
      highBid: 1000,
      buyNowPrice: 1000,
      ownerId: '700',
      flags: AUCTION_FLAGS.ACTIVE | AUCTION_FLAGS.VENDOR_TRANSFER,
    }],
  }));

  // Non-owner cannot change vendor price
  rt.applyPacket(encodeIsVendorOwnerResponse({ ownerResult: 1, result: 0, containerId: '888', marketName: 'Cantina Shop' }));
  assert.throws(() => rt.buildVendorSetPrice('5001', 2500), LoginError);

  // Owner can update price; invalid prices rejected
  rt.applyPacket(encodeIsVendorOwnerResponse({ ownerResult: 0, result: 0, containerId: '888', marketName: 'Cantina Shop' }));
  assert.throws(() => rt.buildVendorSetPrice('5001', 0), LoginError);
  assert.throws(() => rt.buildVendorSetPrice('5001', NaN), LoginError);
  assert.throws(() => rt.buildVendorSetPrice('5001', 999.5), LoginError);
  const res = rt.buildVendorSetPrice('5001', 2500);
  assert.equal(res.ok, true);
  assert.equal(res.price, 2500);
  assert.equal(res.previousPrice, 1000);
  assert.equal(res.containerId, '888');
  assert.equal(rt.getSnapshot().vendor.stock[0].price, 2500);

  // Prototype-key & malformed guards
  assert.equal(rt.setTab('__proto__'), false);
  assert.equal(rt.setTab('constructor'), false);
  assert.equal(rt.setTab('prototype'), false);
  assert.equal(rt.setTab('unknown_tab'), false);
  assert.equal(rt.selectListing('__proto__'), null);
  assert.equal(rt.selectListing('constructor'), null);
  assert.throws(() => rt.buildBid('__proto__', 100), LoginError);
  assert.throws(() => rt.buildRetrieve('constructor'), LoginError);
  assert.equal(rt.setSearchFilter({ minPrice: NaN, maxPrice: Infinity, page: NaN }), true);
  assert.equal(rt.getSnapshot().filter.minPrice, 0);
  assert.equal(rt.getSnapshot().filter.maxPrice, MAX_CREDIT_AMOUNT);
  assert.equal(rt.getSnapshot().filter.page, 1);

  // Reset restores clean baseline
  rt.reset();
  const after = rt.getSnapshot();
  assert.equal(after.activeTab, 'myAuctions');
  assert.equal(after.vendor.isOwner, false);
  assert.equal(after.stats.listingsCount, 0);
});

test('mountBazaarVendorPanel renders tabbed UI, handles XSS safely via textContent, interactions, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const sent = [];
  const rt = createBazaarVendorRuntime({ playerId: '10' });

  const xssName = '<img src=x onerror=alert(1)>Saber';
  const xssDesc = '<script>window.__xss=1</script>Clean desc';
  rt.applyPacket(encodeQueryHeadersResponse({
    requestId: 1,
    typeFlag: AUCTION_SEARCH_TYPES.AST_ByPlayerSales,
    items: [{
      itemId: '7001',
      itemName: xssName,
      highBid: 500,
      buyNowPrice: 1200,
      ownerId: '20',
      ownerName: '<b>Vendor</b>',
      location: 'tatooine.mos_eisley',
      flags: AUCTION_FLAGS.ACTIVE,
    }],
  }));
  rt.applyPacket(encodeAuctionDetailsResponse({
    itemId: '7001',
    userDescription: xssDesc,
    propertyList: [{ name: 'color', value: '<svg onload=alert(2)>blue' }],
  }));

  const panel = mountBazaarVendorPanel(container, rt, {
    document: doc,
    onSendPacket: (pkt) => sent.push(pkt),
  });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'bazaar-vendor');
  assert.equal(container.children.length, 1);

  // Verify all 5 tabs exist with exact labels
  const tabs = panel.el.findAll((n) => n.dataset.role === 'tab-button');
  assert.deepEqual(tabs.map((t) => t.textContent), [
    'My Auctions',
    'Bids',
    'Available',
    'Vendor Stock',
    'Location',
  ]);

  // XSS payloads remain literal textContent
  const rows = panel.el.findAll((n) => n.dataset.role === 'listing-row');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].children[0].textContent, xssName);

  // Select row and inspect details
  rows[0].dispatchEvent('click');
  const titleNode = panel.el.findAll((n) => n.dataset.role === 'detail-title')[0];
  const descNode = panel.el.findAll((n) => n.dataset.role === 'detail-desc')[0];
  const propNodes = panel.el.findAll((n) => n.tagName === 'LI');
  assert.equal(titleNode.textContent, xssName);
  assert.equal(descNode.textContent, xssDesc);
  assert.equal(propNodes[0].textContent, 'color: <svg onload=alert(2)>blue');

  // Place bid via UI form
  const bidInput = panel.el.findAll((n) => n.dataset.role === 'bid-input')[0];
  const bidBtn = panel.el.findAll((n) => n.dataset.role === 'bid-button')[0];
  bidInput.value = '600';
  bidBtn.dispatchEvent('click');
  assert.equal(sent.length, 1);
  assert.equal(parseBidAuctionMessage(sent[0]).bid, 600);

  // Destroy is idempotent and detaches node + listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(tabs[0].listenerCount('click'), 0);
  panel.update(rt.getSnapshot()); // safe no-op after destroy
});

test('static audit: zero unsafe DOM sinks in public/parity-bazaar-vendor.js and zero Node-only deps in both modules', () => {
  const libSrc = readFileSync(
    fileURLToPath(new URL('../lib/parity/live-bazaar-vendor.js', import.meta.url)),
    'utf8',
  );
  const pubSrc = readFileSync(
    fileURLToPath(new URL('../public/parity-bazaar-vendor.js', import.meta.url)),
    'utf8',
  );

  for (const [label, src] of [['lib', libSrc], ['public', pubSrc]]) {
    assert.equal(/\bnode:/.test(src), false, `${label} must not import node:* modules`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${label} must not call require()`);
    assert.equal(/\bprocess\.env\b/.test(src), false, `${label} must not read process.env`);
  }

  for (const sink of [
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
    'document.write',
    'eval(',
    'new Function',
  ]) {
    assert.equal(pubSrc.includes(sink), false, `public/parity-bazaar-vendor.js contains forbidden sink: ${sink}`);
  }
});

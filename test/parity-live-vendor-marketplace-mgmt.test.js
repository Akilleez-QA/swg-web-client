import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  VENDOR_MARKETPLACE_LIMITS,
  VENDOR_STATUS_LEVELS,
  VENDOR_TAB_IDS,
  createVendorMarketplaceMgmtRuntime,
} from '../lib/parity/live-vendor-marketplace-mgmt.js';
import { mountVendorMarketplaceMgmtPanel } from '../public/parity-vendor-marketplace-mgmt.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const HOUR_MS = 3_600_000;

function buildIsVendorOwnerResponsePacket({
  ownerResult = 0,
  result = 0,
  containerId = '10001',
  marketName = 'Mos Eisley Arms',
  maxPageSize = 50,
} = {}) {
  const nameBytes = new TextEncoder().encode(marketName);
  const out = new Uint8Array(6 + 4 + 4 + 8 + 2 + nameBytes.byteLength + 2);
  const dv = new DataView(out.buffer);
  let pos = 0;
  dv.setUint16(pos, 6, true); pos += 2;
  dv.setUint32(pos, opcode('IsVendorOwnerResponseMessage'), true); pos += 4;
  dv.setInt32(pos, ownerResult, true); pos += 4;
  dv.setInt32(pos, result, true); pos += 4;
  dv.setBigInt64(pos, BigInt(containerId), true); pos += 8;
  dv.setUint16(pos, nameBytes.byteLength, true); pos += 2;
  out.set(nameBytes, pos); pos += nameBytes.byteLength;
  dv.setUint16(pos, maxPageSize, true);
  return out;
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.disabled = false;
      this.hidden = false;
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        fn({ type, target: this, currentTarget: this, ...ev });
      }
    }
    listenerCount() {
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      return total;
    }
  }

  const document = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  function findAll(root, predicate, acc = []) {
    if (predicate(root)) acc.push(root);
    for (const child of root.children) {
      findAll(child, predicate, acc);
    }
    return acc;
  }

  function findByRole(root, role) {
    return findAll(root, (n) => n.dataset?.role === role);
  }

  function collectText(root) {
    let text = root.textContent || '';
    for (const child of root.children) {
      text += ` ${collectText(child)}`;
    }
    return text;
  }

  function countListeners(root) {
    let total = root.listenerCount();
    for (const child of root.children) total += countListeners(child);
    return total;
  }

  return { document, MockElement, findAll, findByRole, collectText, countListeners };
}

test('IsVendorOwnerResponseMessage wire packets drive multi-vendor ownership and selection', () => {
  let now = 1_000_000;
  const rt = createVendorMarketplaceMgmtRuntime({ nowMs: () => now });

  const pktOwned = buildIsVendorOwnerResponsePacket({
    ownerResult: 0,
    result: 0,
    containerId: '5001',
    marketName: 'Coronet Weapons',
    maxPageSize: 75,
  });
  const r1 = rt.applyPacket(pktOwned);
  assert.equal(r1.ok, true);
  assert.equal(r1.vendorId, '5001');
  assert.equal(r1.isOwner, true);
  assert.equal(r1.ownerResultName, 'vor_IsOwner');

  const pktOther = buildIsVendorOwnerResponsePacket({
    ownerResult: 1,
    result: 0,
    containerId: '5002',
    marketName: 'Theed Armor',
    maxPageSize: 40,
  });
  const r2 = rt.applyPacket(pktOther);
  assert.equal(r2.ok, true);
  assert.equal(r2.isOwner, false);
  assert.equal(r2.ownerResultName, 'vor_IsNotOwner');

  // Direct malformed packet is rejected cleanly
  const badRes = rt.applyPacket(new Uint8Array([1, 2, 3]));
  assert.equal(badRes.ok, false);
  assert.equal(badRes.code, 'invalid_packet_size');

  const snap = rt.getSnapshot();
  assert.equal(snap.vendorCount, 2);
  assert.equal(snap.selectedVendorId, '5001');
  assert.equal(snap.analytics.ownedVendorCount, 1);

  // Non-owner cannot list or edit prices
  const listBlocked = rt.listItem('5002', { id: 'chest_1', name: 'Composite Chest', price: 15000, stock: 2 });
  assert.equal(listBlocked.ok, false);
  assert.equal(listBlocked.code, 'not_owner');

  // Owner can list
  const listOk = rt.listItem('5001', { id: 'carbine_1', name: 'E11 Carbine', price: 25000, stock: 5, category: 'weapons' });
  assert.equal(listOk.ok, true);

  // Deep freeze check
  assert.throws(() => {
    snap.vendors[0].name = 'Mutated';
  }, TypeError);
  assert.throws(() => {
    snap.analytics.topCategories.push({ category: 'hack' });
  }, TypeError);
});

test('maintenance runway, warning/critical thresholds, depletion, and deposit reactivate deterministically', () => {
  let now = 0;
  const rt = createVendorMarketplaceMgmtRuntime({
    nowMs: () => now,
    warningRunwayMs: 24 * HOUR_MS,
    criticalRunwayMs: 6 * HOUR_MS,
  });

  rt.registerVendor({
    id: 'v1',
    name: 'Anchorhead Bazaar',
    planet: 'tatooine',
    maintenanceBalance: 10_000,
    maintenanceRatePerHour: 250, // 40h runway
  });

  let snap = rt.getSnapshot();
  assert.equal(snap.vendors[0].maintenanceStatus, 'healthy');
  assert.equal(snap.vendors[0].runwayHours, 40);
  assert.equal(snap.vendors[0].maintenanceWarning, false);

  // Projecting snapshot 20h forward does NOT mutate internal state
  const proj = rt.getSnapshot(20 * HOUR_MS);
  assert.equal(proj.vendors[0].maintenanceStatus, 'warning');
  assert.equal(proj.vendors[0].runwayHours, 20);
  assert.equal(rt.getSnapshot().vendors[0].maintenanceBalance, 10_000);

  // Tick forward 20h -> 5,000 remaining (20h runway = warning)
  now = 20 * HOUR_MS;
  snap = rt.tick(now);
  assert.equal(snap.vendors[0].maintenanceBalance, 5000);
  assert.equal(snap.vendors[0].maintenanceStatus, 'warning');
  assert.equal(snap.analytics.warningVendorCount, 1);

  // Tick forward to 36h -> 1,000 remaining (4h runway = critical)
  now = 36 * HOUR_MS;
  snap = rt.tick(now);
  assert.equal(snap.vendors[0].maintenanceBalance, 1000);
  assert.equal(snap.vendors[0].maintenanceStatus, 'critical');
  assert.equal(snap.analytics.criticalVendorCount, 1);

  // Backward clock tick never refunds credits
  snap = rt.tick(10 * HOUR_MS);
  assert.equal(snap.vendors[0].maintenanceBalance, 1000);

  // Tick forward to 45h -> depleted and deactivated
  now = 45 * HOUR_MS;
  snap = rt.tick(now);
  assert.equal(snap.vendors[0].maintenanceBalance, 0);
  assert.equal(snap.vendors[0].maintenanceStatus, 'empty');
  assert.equal(snap.vendors[0].active, false);
  assert.equal(snap.vendors[0].deactivatedReason, 'maintenance_depleted');

  // Deposit reactivates vendor
  const dep = rt.depositMaintenance('v1', 12_000);
  assert.equal(dep.ok, true);
  assert.equal(dep.maintenanceBalance, 12_000);
  snap = rt.getSnapshot();
  assert.equal(snap.vendors[0].active, true);
  assert.equal(snap.vendors[0].maintenanceStatus, 'healthy');
  assert.equal(snap.vendors[0].runwayHours, 48);

  // Reject invalid deposits
  assert.equal(rt.depositMaintenance('v1', 0).ok, false);
  assert.equal(rt.depositMaintenance('v1', -500).ok, false);
  assert.equal(rt.depositMaintenance('v1', NaN).ok, false);
  assert.equal(rt.depositMaintenance('v1', Infinity).ok, false);
  assert.equal(rt.depositMaintenance('v1', 12.5).ok, false);
});

test('sales/revenue analytics, top categories, listing caps, and price validation work end-to-end', () => {
  let now = 5_000;
  const rt = createVendorMarketplaceMgmtRuntime({
    nowMs: () => now,
    defaultListingCap: 2,
    maxSalesHistory: 3,
  });

  rt.registerVendor({ id: 'v1', name: 'Corellia Outpost', planet: 'corellia', maintenanceBalance: 50_000 });
  assert.equal(rt.listItem('v1', { id: 'i1', name: 'T21 Rifle', category: 'Weapons', price: 10_000, stock: 5 }).ok, true);
  assert.equal(rt.listItem('v1', { id: 'i2', name: 'Buff Food', category: 'Food', price: 500, stock: 10 }).ok, true);

  // Third distinct item exceeds listing cap of 2
  const capRes = rt.listItem('v1', { id: 'i3', name: 'Extra Pack', category: 'Gear', price: 1000, stock: 1 });
  assert.equal(capRes.ok, false);
  assert.equal(capRes.code, 'listing_cap_reached');

  // Price validation guards
  assert.equal(rt.setPrice('v1', 'i1', 0).code, 'invalid_price');
  assert.equal(rt.setPrice('v1', 'i1', -10).code, 'invalid_price');
  assert.equal(rt.setPrice('v1', 'i1', NaN).code, 'invalid_price');
  assert.equal(rt.setPrice('v1', 'i1', Infinity).code, 'invalid_price');
  assert.equal(rt.setPrice('v1', 'i1', 100.5).code, 'invalid_price');
  assert.equal(rt.setPrice('v1', 'i1', VENDOR_MARKETPLACE_LIMITS.maxPrice + 1).code, 'invalid_price');

  const reprice = rt.setPrice('v1', 'i1', 12_000);
  assert.equal(reprice.ok, true);
  assert.equal(reprice.previousPrice, 10_000);
  assert.equal(reprice.price, 12_000);

  // Record sales and verify bounded history (maxSalesHistory = 3)
  now += 1000;
  assert.equal(rt.recordSale('v1', 'i1', 2).totalPrice, 24_000);
  now += 1000;
  assert.equal(rt.recordSale('v1', 'i2', 4).totalPrice, 2_000);
  now += 1000;
  assert.equal(rt.recordSale('v1', 'i2', 2).totalPrice, 1_000);
  now += 1000;
  assert.equal(rt.recordSale('v1', 'i1', 1).totalPrice, 12_000);

  // Insufficient stock rejected
  const overSell = rt.recordSale('v1', 'i1', 99);
  assert.equal(overSell.ok, false);
  assert.equal(overSell.code, 'insufficient_stock');

  const snap = rt.getSnapshot();
  assert.equal(snap.analytics.totalRevenue, 39_000);
  assert.equal(snap.analytics.totalUnitsSold, 9);
  assert.equal(snap.analytics.totalSalesCount, 4);
  assert.equal(snap.analytics.recentSales.length, 3);
  assert.equal(snap.analytics.recentSales[0].itemId, 'i1');
  assert.equal(snap.analytics.topCategories[0].category, 'weapons');
  assert.equal(snap.analytics.topCategories[0].revenue, 36_000);
  assert.equal(snap.analytics.topCategories[1].category, 'food');
  assert.equal(snap.analytics.topCategories[1].revenue, 3_000);

  // Filter & sort check
  assert.equal(rt.setFilter({ category: 'food', sortBy: 'price', sortDir: 'desc' }).ok, true);
  assert.equal(rt.getSnapshot().filteredListings.length, 1);
  assert.equal(rt.getSnapshot().filteredListings[0].id, 'i2');

  // Remove listing updates count
  assert.equal(rt.removeListing('v1', 'i2').ok, true);
  assert.equal(rt.getSnapshot().vendors[0].listingsCount, 1);

  assert.ok(VENDOR_STATUS_LEVELS.includes('warning'));
  assert.ok(VENDOR_TAB_IDS.includes('analytics'));
});

test('prototype-key, non-finite, and max-vendor guards reject hostile inputs', () => {
  const rt = createVendorMarketplaceMgmtRuntime({ nowMs: () => 0, maxVendors: 2 });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.registerVendor({ id: badKey, name: 'Bad' }).ok, false);
    assert.equal(rt.applyMessage({
      type: 'IsVendorOwnerResponseMessage',
      containerId: badKey,
      ownerResult: 0,
      result: 0,
      marketName: 'X',
    }).ok, false);
    const polluted = JSON.parse(`{"${badKey}": {"evil": 1}}`);
    assert.equal(rt.setFilter(polluted).code, 'forbidden_key');
  }

  assert.equal(rt.registerVendor({ id: 'v1', maintenanceBalance: NaN }).code, 'invalid_maintenance');
  assert.equal(rt.registerVendor({ id: 'v1', maintenanceRatePerHour: Infinity }).code, 'invalid_maintenance_rate');
  assert.equal(rt.registerVendor({ id: 'v1', listingCap: -5 }).code, 'invalid_listing_cap');
  assert.equal(rt.tick(NaN).code, 'invalid_timestamp');
  assert.equal(rt.tick(Infinity).code, 'invalid_timestamp');

  assert.equal(rt.registerVendor({ id: 'v1', name: 'One' }).ok, true);
  assert.equal(rt.registerVendor({ id: 'v2', name: 'Two' }).ok, true);
  assert.equal(rt.registerVendor({ id: 'v3', name: 'Three' }).code, 'max_vendors_reached');

  // Reset clears state cleanly
  rt.reset();
  assert.equal(rt.getSnapshot().vendorCount, 0);
});

test('panel mounts pure DOM, supports tabs/deposit/repricing, neutralizes XSS, and destroys idempotently', () => {
  let now = 0;
  const rt = createVendorMarketplaceMgmtRuntime({ nowMs: () => now });
  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.registerVendor({
    id: 'v1',
    name: xssPayload,
    planet: 'naboo',
    location: 'Theed',
    maintenanceBalance: 2_000,
    maintenanceRatePerHour: 250,
  });
  rt.listItem('v1', { id: 'blade_1', name: '<script>evil()</script>', price: 5000, stock: 3, category: 'weapons' });
  rt.recordSale('v1', 'blade_1', 1);

  const dom = createMockDom();
  const container = dom.document.createElement('div');
  const panel = mountVendorMarketplaceMgmtPanel(container, rt, { document: dom.document });

  assert.equal(panel.el.dataset.parityFeature, 'vendor-marketplace-mgmt');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'vendor-marketplace-mgmt');
  assert.equal(container.children.length, 1);

  // XSS strings are rendered strictly as textContent (no element tag created)
  const imgNodes = dom.findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT');
  assert.equal(imgNodes.length, 0);
  const fullText = dom.collectText(panel.el);
  assert.ok(fullText.includes(xssPayload));
  assert.ok(fullText.includes('<script>evil()</script>'));

  // Low maintenance warning surfaced
  const warn = dom.findByRole(panel.el, 'maintenance-summary')[0];
  assert.ok(warn.textContent.includes('1 Vendor Low Maintenance'));

  // Deposit via UI control
  const depInput = dom.findByRole(panel.el, 'input-deposit')[0];
  const depBtn = dom.findByRole(panel.el, 'btn-deposit')[0];
  depInput.value = '15000';
  depBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().vendors[0].maintenanceBalance, 17_000);

  // Switch to Inventory tab and update price
  const tabs = dom.findByRole(panel.el, 'tab');
  const invTab = tabs.find((b) => b.dataset.tab === 'inventory');
  invTab.dispatchEvent('click');
  assert.equal(rt.getSnapshot().filter.tab, 'inventory');

  const priceInput = dom.findByRole(panel.el, 'input-price')[0];
  const setPriceBtn = dom.findByRole(panel.el, 'btn-set-price')[0];
  priceInput.value = '7500';
  setPriceBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().vendors[0].listings[0].price, 7500);

  // Switch to Analytics tab and confirm KPI text
  const anaTab = tabs.find((b) => b.dataset.tab === 'analytics');
  anaTab.dispatchEvent('click');
  const kpiRev = dom.findByRole(panel.el, 'kpi-revenue')[0];
  assert.ok(dom.collectText(kpiRev).includes('5,000 cr'));

  // Idempotent destroy removes node and listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(dom.countListeners(panel.el), 0);
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, and no forbidden brand text', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-vendor-marketplace-mgmt.js');
  const uiPath = join(REPO_ROOT, 'public/parity-vendor-marketplace-mgmt.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-vendor-marketplace-mgmt.test.js');

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const nodeImportRe = new RegExp(`from\\s+['"]${'node'}:`, 'i');
  const bufferRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const unsafeSinkRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document\\.' + 'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'}\\s*\\()`,
  );
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const brandBanRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');

  assert.equal(nodeImportRe.test(libSrc), false, 'lib must not import node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public must not import node:*');
  assert.equal(bufferRe.test(libSrc), false, 'lib must not reference global Buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'public must not reference global Buffer');
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public must not contain unsafe DOM sinks');
  assert.equal(hostPathRe.test(libSrc), false, 'lib must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'public must not contain host paths');
  assert.equal(hostPathRe.test(testSrc), false, 'test must not contain host paths');
  assert.equal(brandBanRe.test(libSrc), false, 'lib must not contain banned brand text');
  assert.equal(brandBanRe.test(uiSrc), false, 'public must not contain banned brand text');
  assert.equal(brandBanRe.test(testSrc), false, 'test must not contain banned brand text');
});

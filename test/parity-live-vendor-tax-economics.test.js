import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MS_PER_HOUR,
  MS_PER_DAY,
  VENDOR_ECONOMICS_LIMITS,
  VENDOR_TIERS,
  VENDOR_TIER_IDS,
  VENDOR_ECONOMICS_TABS,
  SLOT_ALERT_LEVELS,
  STOCK_ALERT_LEVELS,
  DEFAULT_CITY_TAX_PRESETS,
  createVendorTaxEconomicsRuntime,
} from '../lib/parity/live-vendor-tax-economics.js';
import { mountVendorTaxEconomicsPanel } from '../public/parity-vendor-tax-economics.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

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

test('parity wiring, exported constants, and default clock start at 0 without wall clock', () => {
  const rt = createVendorTaxEconomicsRuntime();
  const snap = rt.getSnapshot();

  assert.equal(snap.nowMs, 0);
  assert.equal(snap.parityWiring.economyWireOwner, 'economy-messages');
  assert.equal(snap.parityWiring.hasVendorOwnerMessage, true);
  assert.ok(snap.parityWiring.economyMessageCount >= 10);
  assert.ok(snap.parityWiring.coverageSummary.wireMessages > 0);
  assert.ok(snap.parityWiring.coverageSummary.uiMediatorModels > 0);
  assert.deepEqual(VENDOR_TIER_IDS, ['standard', 'register', 'structure', 'mall']);
  assert.deepEqual(VENDOR_ECONOMICS_TABS, ['fleet', 'margins', 'compare']);
  assert.ok(SLOT_ALERT_LEVELS.includes('full'));
  assert.ok(STOCK_ALERT_LEVELS.includes('out_of_stock'));
  assert.ok(DEFAULT_CITY_TAX_PRESETS.length >= 4);

  for (const id of VENDOR_TIER_IDS) {
    assert.equal(VENDOR_TIERS[id].maintenancePerDay, VENDOR_TIERS[id].maintenancePerHour * 24);
  }

  // Frozen runtime API surface check
  assert.equal(Object.isFrozen(rt), true);
  for (const key of [
    'addVendorProfile',
    'removeVendorProfile',
    'setCitySalesTax',
    'addSkuMargin',
    'removeSkuMargin',
    'compareVendors',
    'recordSale',
    'tick',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[key], 'function');
  }
});

test('vendor tier maintenance accrual is exact, monotonic, and handles fractional hour ticks', () => {
  const rt = createVendorTaxEconomicsRuntime({ initialNowMs: 0 });
  const added = rt.addVendorProfile({
    id: 'v_std',
    name: 'Anchorhead Stall',
    tier: 'standard',
    maintenanceBalance: 1000,
  });
  assert.equal(added.ok, true);
  assert.equal(added.maintenancePerHour, 15);
  assert.equal(added.maintenancePerDay, 360);
  assert.equal(added.listingFee, 20);
  assert.equal(added.maxSlots, 100);

  // Advance in 10-minute steps (6 steps = 1 hour -> exactly 15 credits drained)
  for (let i = 1; i <= 6; i += 1) {
    rt.tick(i * 10 * 60_000);
  }
  let snap = rt.getSnapshot();
  assert.equal(snap.vendors[0].maintenanceBalance, 985);
  assert.equal(snap.vendors[0].maintenanceAccrued, 15);

  // Backward tick does not rewind clock or refund credits
  snap = rt.tick(MS_PER_HOUR / 2);
  assert.equal(snap.nowMs, MS_PER_HOUR);
  assert.equal(snap.vendors[0].maintenanceBalance, 985);

  // Full 24h day from 1h -> 360 more credits drained
  snap = rt.tick(MS_PER_HOUR + MS_PER_DAY);
  assert.equal(snap.vendors[0].maintenanceBalance, 625);
  assert.equal(snap.vendors[0].maintenanceAccrued, 375);

  // Huge forward tick floors balance at 0 and emits depletion alert
  snap = rt.tick(MS_PER_HOUR + MS_PER_DAY * 10);
  assert.equal(snap.vendors[0].maintenanceBalance, 0);
  assert.equal(snap.vendors[0].maintenanceDepleted, true);
  assert.ok(snap.alerts.some((a) => a.type === 'maintenance_depleted'));
});

test('exact integer credit net profit, tax modes, and break-even unit math per SKU', () => {
  const rt = createVendorTaxEconomicsRuntime({ initialNowMs: 0 });
  assert.equal(rt.setCitySalesTax('coronet', { label: 'Coronet', planet: 'corellia', taxPercent: 10 }).ok, true);
  assert.equal(rt.setCitySalesTax('mos_eisley', 0).ok, true);

  rt.addVendorProfile({
    id: 'v_core',
    name: 'Coronet Gear',
    tier: 'standard', // 360/day maintenance, 20cr listing fee
    city: 'coronet',
    taxMode: 'seller_absorbs',
  });

  // 1000 price, 10% tax = 100, seller proceeds = 900, cost = 700, fee = 20 => net = 180
  // breakEven = ceil(360 / 180) = 2
  const s1 = rt.addSkuMargin({
    id: 'sku_even',
    vendorId: 'v_core',
    name: 'Composite Bracer',
    unitPrice: 1000,
    unitCost: 700,
    stock: 10,
    expectedDailySales: 5,
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.sku.taxCredits, 100);
  assert.equal(s1.sku.buyerTotal, 1000);
  assert.equal(s1.sku.sellerProceeds, 900);
  assert.equal(s1.sku.unitNetProfit, 180);
  assert.equal(s1.sku.marginBps, 1800);
  assert.equal(s1.sku.breakEvenUnitsPerDay, 2);
  assert.equal(s1.sku.breakEvenRevenue, 2000);
  assert.equal(s1.sku.dailyProfitAtExpectedSales, 5 * 180 - 360);

  // Off-by-one cost forces ceiling: net = 179, ceil(360 / 179) = 3
  const s2 = rt.addSkuMargin({
    id: 'sku_ceil',
    vendorId: 'v_core',
    name: 'Precision Rifle',
    unitPrice: 1000,
    unitCost: 701,
    stock: 10,
  });
  assert.equal(s2.sku.unitNetProfit, 179);
  assert.equal(s2.sku.breakEvenUnitsPerDay, 3);

  // Integer truncation check: 99 * 5% (500 bps) = 4 credits (never 4.95)
  assert.equal(rt.setCitySalesTax('odd_city', 5).ok, true);
  rt.addVendorProfile({ id: 'v_odd', name: 'Odd Shop', tier: 'standard', city: 'odd_city' });
  const s3 = rt.addSkuMargin({
    id: 'sku_trunc',
    vendorId: 'v_odd',
    name: 'Small Stim',
    unitPrice: 99,
    unitCost: 10,
  });
  assert.equal(s3.sku.taxCredits, 4);
  assert.equal(s3.sku.sellerProceeds, 95);
  assert.equal(s3.sku.unitNetProfit, 65);

  // Unprofitable SKU reports breakEvenUnitsPerDay = null
  const sLoss = rt.addSkuMargin({
    id: 'sku_loss',
    vendorId: 'v_core',
    name: 'Loss Leader',
    unitPrice: 100,
    unitCost: 95,
  });
  assert.equal(sLoss.sku.profitable, false);
  assert.equal(sLoss.sku.breakEvenReachable, false);
  assert.equal(sLoss.sku.breakEvenUnitsPerDay, null);

  // buyer_pays mode preserves full list price for seller
  const sBuyer = rt.addSkuMargin({
    id: 'sku_bp',
    vendorId: 'v_core',
    name: 'Buyer Pays Test',
    unitPrice: 1000,
    unitCost: 700,
    taxMode: 'buyer_pays',
  });
  assert.equal(sBuyer.sku.taxCredits, 100);
  assert.equal(sBuyer.sku.buyerTotal, 1100);
  assert.equal(sBuyer.sku.sellerProceeds, 1000);
  assert.equal(sBuyer.sku.unitNetProfit, 280);
});

test('multi-city vendor tax comparison ranks cities and vendors accurately', () => {
  const rt = createVendorTaxEconomicsRuntime({ seedDefaultCities: true });

  rt.addVendorProfile({ id: 'v_best', name: 'Bestine Mall', tier: 'mall', city: 'bestine' });
  rt.addVendorProfile({ id: 'v_mos', name: 'Mos Eisley Stall', tier: 'standard', city: 'mos_eisley' });
  rt.addVendorProfile({ id: 'v_theed', name: 'Theed Reg', tier: 'register', city: 'theed' });

  const cmp = rt.compareVendors({
    unitPrice: 10_000,
    unitCost: 4_000,
    expectedDailySales: 10,
    taxMode: 'seller_absorbs',
  });
  assert.equal(cmp.ok, true);
  assert.equal(cmp.bestCityId, 'mos_eisley');
  assert.equal(cmp.bestVendorId, 'v_mos');
  assert.equal(cmp.vendors[0].unitNetProfit, 10_000 - 4_000 - 20);
  assert.equal(cmp.vendors[1].vendorId, 'v_theed');
  assert.equal(cmp.vendors[1].taxCredits, 1_000);
  assert.equal(cmp.vendors[1].unitNetProfit, 10_000 - 1_000 - 4_000 - 15);
  assert.equal(cmp.vendors[2].vendorId, 'v_best');
  assert.equal(cmp.vendors[2].taxCredits, 1_500);
  assert.equal(cmp.vendors[2].unitNetProfit, 10_000 - 1_500 - 4_000 - 5);
  assert.equal(cmp.cities.length, DEFAULT_CITY_TAX_PRESETS.length);
  assert.equal(cmp.cities[0].taxBps, 0);
  assert.equal(cmp.cities[cmp.cities.length - 1].taxBps, 1500);

  // Removing a vendor removes its SKUs cleanly
  rt.addSkuMargin({ id: 's_mos', vendorId: 'v_mos', unitPrice: 5000, unitCost: 2000 });
  const rm = rt.removeVendorProfile('v_mos');
  assert.equal(rm.ok, true);
  assert.equal(rm.removedSkus, 1);
  assert.equal(rt.getSnapshot().totals.skuCount, 0);
});

test('slot utilization alerts, restock alerts, bounded sales ledger, and deep-frozen snapshots', () => {
  const rt = createVendorTaxEconomicsRuntime({
    initialNowMs: 0,
    maxLedgerEntries: 2,
  });

  rt.setCitySalesTax('coronet', 5);
  rt.addVendorProfile({ id: 'v_warn', name: 'Warn Shop', tier: 'standard', city: 'coronet', usedSlots: 86, maxSlots: 100 });
  rt.addVendorProfile({ id: 'v_crit', name: 'Crit Shop', tier: 'standard', city: 'coronet', usedSlots: 96, maxSlots: 100 });
  rt.addVendorProfile({ id: 'v_full', name: 'Full Shop', tier: 'standard', city: 'coronet', usedSlots: 100, maxSlots: 100 });

  rt.addSkuMargin({
    id: 'sku_stock',
    vendorId: 'v_warn',
    name: 'T21 Barrel',
    unitPrice: 2000,
    unitCost: 800,
    stock: 4,
    restockThreshold: 2,
  });

  let snap = rt.getSnapshot();
  assert.equal(snap.totals.slotAlertCount, 3);
  assert.equal(snap.vendors.find((v) => v.id === 'v_warn').slotAlertLevel, 'warning');
  assert.equal(snap.vendors.find((v) => v.id === 'v_crit').slotAlertLevel, 'critical');
  assert.equal(snap.vendors.find((v) => v.id === 'v_full').slotAlertLevel, 'full');
  assert.equal(snap.totals.restockAlertCount, 0);

  // Record 3 sales into maxLedgerEntries=2 ledger
  assert.equal(rt.recordSale({ vendorId: 'v_warn', skuId: 'sku_stock', quantity: 1, buyerName: 'A', atMs: 1000 }).ok, true);
  assert.equal(rt.recordSale({ vendorId: 'v_warn', skuId: 'sku_stock', quantity: 2, buyerName: 'B', atMs: 2000 }).ok, true);
  assert.equal(rt.recordSale({ vendorId: 'v_warn', skuId: 'sku_stock', quantity: 1, buyerName: 'C', atMs: 3000 }).ok, true);

  // Selling when stock is 0 fails
  assert.equal(rt.recordSale({ vendorId: 'v_warn', skuId: 'sku_stock', quantity: 1 }).code, 'insufficient_stock');

  snap = rt.getSnapshot();
  assert.equal(snap.ledger.length, 2);
  assert.equal(snap.ledger[0].buyerName, 'C');
  assert.equal(snap.ledger[1].buyerName, 'B');
  assert.equal(snap.totals.lifetimeSalesCount, 3);
  assert.equal(snap.totals.lifetimeUnitsSold, 4);
  assert.equal(snap.totals.lifetimeGrossRevenue, 8000);
  assert.equal(snap.totals.lifetimeTaxCredits, 400);
  assert.equal(snap.totals.lifetimeListingFees, 80);
  assert.equal(snap.totals.lifetimeCost, 3200);
  assert.equal(snap.totals.lifetimeNetProfit, 8000 - 400 - 80 - 3200);
  assert.equal(snap.totals.restockAlertCount, 1);
  assert.equal(snap.skus[0].stockStatus, 'out_of_stock');

  // Deep freeze assertions
  assert.throws(() => { snap.vendors[0].name = 'x'; }, TypeError);
  assert.throws(() => { snap.skus[0].unitPrice = 1; }, TypeError);
  assert.throws(() => { snap.ledger.push({}); }, TypeError);
  assert.throws(() => { snap.alerts[0].message = 'x'; }, TypeError);
  assert.throws(() => { snap.parityWiring.coverageSummary.wireMessages = 0; }, TypeError);
});

test('prototype-key, non-finite, and bounded cap guards reject hostile inputs', () => {
  const rt = createVendorTaxEconomicsRuntime({
    maxVendors: 2,
    maxSkus: 2,
    maxCities: 2,
  });

  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.addVendorProfile({ id: bad, name: 'Bad' }).ok, false);
    assert.equal(rt.setCitySalesTax(bad, 5).ok, false);
    const polluted = JSON.parse(`{"${bad}": {"evil": 1}}`);
    assert.equal(rt.addVendorProfile(polluted).code, 'forbidden_key');
    assert.equal(rt.setCitySalesTax('safe_city', polluted).code, 'forbidden_key');
    assert.equal(rt.addSkuMargin(polluted).code, 'forbidden_key');
    assert.equal(rt.compareVendors(polluted).code, 'forbidden_key');
    assert.equal(rt.recordSale(polluted).code, 'forbidden_key');
  }

  assert.equal(rt.setCitySalesTax('c1', NaN).code, 'invalid_tax_rate');
  assert.equal(rt.setCitySalesTax('c1', Infinity).code, 'invalid_tax_rate');
  assert.equal(rt.setCitySalesTax('c1', -1).code, 'invalid_tax_rate');
  assert.equal(rt.setCitySalesTax('c1', VENDOR_ECONOMICS_LIMITS.maxTaxPercent + 1).code, 'invalid_tax_rate');

  assert.equal(rt.tick(NaN).code, 'invalid_timestamp');
  assert.equal(rt.tick(Infinity).code, 'invalid_timestamp');
  assert.equal(rt.tick(-5).code, 'invalid_timestamp');

  assert.equal(rt.setCitySalesTax('c1', 5).ok, true);
  assert.equal(rt.setCitySalesTax('c2', 10).ok, true);
  assert.equal(rt.setCitySalesTax('c3', 15).code, 'max_cities_reached');

  assert.equal(rt.addVendorProfile({ id: 'v1', name: 'One', city: 'c1' }).ok, true);
  assert.equal(rt.addVendorProfile({ id: 'v2', name: 'Two', city: 'c2' }).ok, true);
  assert.equal(rt.addVendorProfile({ id: 'v3', name: 'Three', city: 'c1' }).code, 'max_vendors_reached');

  assert.equal(rt.addVendorProfile({ id: 'v1', unitPrice: 1, maintenancePerHour: Infinity }).code, 'invalid_maintenance_rate');
  assert.equal(rt.addSkuMargin({ id: 's1', vendorId: 'v1', unitPrice: NaN, unitCost: 10 }).code, 'invalid_price');
  assert.equal(rt.addSkuMargin({ id: 's1', vendorId: 'v1', unitPrice: 100, unitCost: -1 }).code, 'invalid_cost');
  assert.equal(rt.addSkuMargin({ id: 's1', vendorId: 'v1', unitPrice: 100, unitCost: 10 }).ok, true);
  assert.equal(rt.addSkuMargin({ id: 's2', vendorId: 'v1', unitPrice: 200, unitCost: 20 }).ok, true);
  assert.equal(rt.addSkuMargin({ id: 's3', vendorId: 'v1', unitPrice: 300, unitCost: 30 }).code, 'max_skus_reached');

  assert.equal(rt.recordSale({ vendorId: 'v1', skuId: 's1', quantity: 0 }).code, 'invalid_quantity');
  assert.equal(rt.recordSale({ vendorId: 'v1', skuId: 's1', quantity: 1.5 }).code, 'invalid_quantity');
  assert.equal(rt.recordSale({ vendorId: 'v2', skuId: 's1', quantity: 1 }).code, 'vendor_sku_mismatch');

  rt.reset();
  assert.equal(rt.getSnapshot().totals.vendorCount, 0);
  assert.equal(rt.getSnapshot().totals.skuCount, 0);
  assert.equal(rt.getSnapshot().totals.cityCount, 0);
});

test('panel mounts pure DOM, supports 3 tabs, neutralizes XSS, and destroys idempotently', () => {
  const rt = createVendorTaxEconomicsRuntime({ seedDefaultCities: true });
  const xssVendor = '<img src=x onerror=alert(1)>';
  const xssSku = '<script>evil()</script>';

  rt.addVendorProfile({
    id: 'v1',
    name: xssVendor,
    tier: 'structure',
    city: 'coronet',
    usedSlots: 225,
    maxSlots: 250,
    maintenanceBalance: 5000,
  });
  rt.addSkuMargin({
    id: 's1',
    vendorId: 'v1',
    name: xssSku,
    unitPrice: 10_000,
    unitCost: 4_000,
    stock: 2,
    restockThreshold: 3,
  });
  rt.recordSale({ vendorId: 'v1', skuId: 's1', quantity: 1, buyerName: '<b>Buyer</b>' });

  const dom = createMockDom();
  const container = dom.document.createElement('div');
  const panel = mountVendorTaxEconomicsPanel(container, rt, { document: dom.document });

  assert.equal(panel.el.dataset.parityFeature, 'vendor-tax-economics');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'vendor-tax-economics');
  assert.equal(container.children.length, 1);

  // Strict textContent rendering (no injected elements)
  assert.equal(dom.findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT' || n.tagName === 'B').length, 0);
  const fullText = dom.collectText(panel.el);
  assert.ok(fullText.includes(xssVendor));
  assert.ok(fullText.includes(xssSku));
  assert.ok(fullText.includes('<b>Buyer</b>'));

  // Exact 3 tabs
  const tabs = dom.findByRole(panel.el, 'tab');
  assert.deepEqual(tabs.map((b) => b.textContent), ['Vendor Fleet', 'SKU Margins', 'Tax Compare']);

  // Alert badge reflects slot + restock alerts
  const badge = dom.findByRole(panel.el, 'alert-summary')[0];
  assert.ok(badge.textContent.includes('2 Alerts'));

  // Switch tabs
  tabs[1].dispatchEvent('click');
  assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  tabs[2].dispatchEvent('click');
  assert.equal(tabs[2].getAttribute('aria-selected'), 'true');

  // Run comparison via UI controls
  dom.findByRole(panel.el, 'compare-price-input')[0].value = '12000';
  dom.findByRole(panel.el, 'compare-cost-input')[0].value = '5000';
  dom.findByRole(panel.el, 'compare-daily-input')[0].value = '4';
  dom.findByRole(panel.el, 'btn-run-compare')[0].dispatchEvent('click');
  assert.ok(dom.findByRole(panel.el, 'compare-city-row').length >= 5);
  assert.ok(dom.findByRole(panel.el, 'compare-vendor-row').length === 1);

  // Remove SKU via button in margins tab
  tabs[1].dispatchEvent('click');
  dom.findByRole(panel.el, 'btn-remove-sku')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().totals.skuCount, 0);

  // Idempotent destroy removes element and all listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(dom.countListeners(panel.el), 0);
});

test('static purity: zero node:* imports, zero Node binary global, zero Math.random, zero wall-clock fallback, zero unsafe sinks, and clean branding', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-vendor-tax-economics.js');
  const uiPath = join(REPO_ROOT, 'public/parity-vendor-tax-economics.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-vendor-tax-economics.test.js');

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const nodeImportRe = new RegExp(`from\\s+['"]${'node'}:`, 'i');
  const bufferRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const randRe = new RegExp(`Math\\.${'ran' + 'dom'}`);
  const dateNowRe = new RegExp(`Date\\.${'n' + 'ow'}`);
  const unsafeSinkRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document\\.' + 'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'}\\s*\\()`,
  );
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const brandBanRe = new RegExp(`\\b(?:${'leg' + 'ends'}|${'led' + 'gend'})\\b`, 'i');

  assert.equal(nodeImportRe.test(libSrc), false, 'lib must not import node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public must not import node:*');
  assert.equal(bufferRe.test(libSrc), false, 'lib must not mention Node binary global');
  assert.equal(bufferRe.test(uiSrc), false, 'public must not mention Node binary global');
  assert.equal(randRe.test(libSrc), false, 'lib must not use PRNG');
  assert.equal(randRe.test(uiSrc), false, 'public must not use PRNG');
  assert.equal(dateNowRe.test(libSrc), false, 'lib must not use wall clock');
  assert.equal(dateNowRe.test(uiSrc), false, 'public must not use wall clock');
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public must not contain unsafe DOM sinks');
  assert.equal(hostPathRe.test(libSrc), false, 'lib must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'public must not contain host paths');
  assert.equal(hostPathRe.test(testSrc), false, 'test must not contain host paths');
  assert.equal(brandBanRe.test(libSrc), false, 'lib must not contain banned brand text');
  assert.equal(brandBanRe.test(uiSrc), false, 'public must not contain banned brand text');
  assert.equal(brandBanRe.test(testSrc), false, 'test must not contain banned brand text');
});

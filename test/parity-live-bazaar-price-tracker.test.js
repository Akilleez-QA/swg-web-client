import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BAZAAR_PRICE_TRACKER_LIMITS,
  PRICE_ALERT_RULES,
  BAZAAR_PLANETS,
  BAZAAR_TRACKER_TABS,
  createBazaarPriceTrackerRuntime,
} from '../lib/parity/live-bazaar-price-tracker.js';
import { mountBazaarPriceTrackerPanel } from '../public/parity-bazaar-price-tracker.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const HOUR_MS = 3_600_000;

function createMockDom() {
  const createdTags = [];
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      createdTags.push(this.tagName);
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

  return { document, MockElement, createdTags, findAll, findByRole, collectText, countListeners };
}

test('exported constants and parity module wiring are valid and frozen', () => {
  assert.equal(Object.isFrozen(BAZAAR_PRICE_TRACKER_LIMITS), true);
  assert.deepEqual(PRICE_ALERT_RULES, ['below', 'above', 'pct_drop']);
  assert.ok(BAZAAR_PLANETS.includes('tatooine'));
  assert.deepEqual(BAZAAR_TRACKER_TABS, ['history', 'alerts', 'record']);

  const rt = createBazaarPriceTrackerRuntime();
  assert.equal(Object.isFrozen(rt), true);

  const initial = rt.getSnapshot();
  assert.equal(initial.nowMs, 0);
  assert.equal(initial.parity.wireOwner, 'economy-messages');
  assert.equal(initial.parity.bazaarModelType, 'BazaarSurveyModel');
  assert.equal(initial.parity.bazaarListCount, 0);
  assert.equal(initial.parity.supportsPacketIngest, true);

  const rec = rt.recordListing({
    commodity: 'krayt_pearl',
    label: 'Krayt Dragon Pearl',
    planet: 'tatooine',
    price: 250_000,
    quantity: 1,
    seller: 'JawaTrader',
  });
  assert.equal(rec.ok, true);
  assert.equal(rt.getSnapshot().parity.bazaarListCount, 1);
});

test('rolling price stats compute exact count, min, max, mean, median, EMA, % change, and spread', () => {
  const rt = createBazaarPriceTrackerRuntime({ emaAlpha: 0.5, initialNowMs: 1_000 });

  // Odd count empty -> populated
  assert.equal(rt.getCommodityStats('steel').count, 0);
  assert.equal(rt.getCommodityStats('steel').trendDirection, 'none');

  rt.recordListing({ commodity: 'steel', planet: 'naboo', price: 100 });
  rt.recordListing({ commodity: 'steel', planet: 'naboo', price: 200 });
  rt.recordListing({ commodity: 'steel', planet: 'naboo', price: 300 });

  // EMA(0.5): 100 -> 0.5*200 + 0.5*100 = 150 -> 0.5*300 + 0.5*150 = 225
  const s3 = rt.getCommodityStats('steel');
  assert.equal(s3.count, 3);
  assert.equal(s3.min, 100);
  assert.equal(s3.max, 300);
  assert.equal(s3.mean, 200);
  assert.equal(s3.median, 200);
  assert.equal(s3.ema, 225);
  assert.equal(s3.baseline, 100);
  assert.equal(s3.latest, 300);
  assert.equal(s3.pctChangeVsBaseline, 200);
  assert.equal(s3.spread, 200);
  assert.equal(s3.trendDirection, 'up');

  // Even count -> median averages middle pair (150, 200) -> 175
  rt.recordListing({ commodity: 'steel', planet: 'naboo', price: 150 });
  // EMA(0.5): 0.5*150 + 0.5*225 = 187.5
  const s4 = rt.getCommodityStats('steel');
  assert.equal(s4.count, 4);
  assert.equal(s4.median, 175);
  assert.equal(s4.mean, 187.5);
  assert.equal(s4.ema, 187.5);
  assert.equal(s4.pctChangeVsBaseline, 50);
  assert.equal(s4.trendDirection, 'down');
});

test('deal/spike alert rules (below, above, pct_drop), deduplication, removal, and acknowledge', () => {
  let now = 5_000;
  const rt = createBazaarPriceTrackerRuntime({ clock: () => now });

  const a1 = rt.addPriceAlert({ id: 'deal-low', commodity: 'spice', planet: 'tatooine', rule: 'below', threshold: 500 });
  const a2 = rt.addPriceAlert({ id: 'spike-high', commodity: 'spice', planet: 'all', rule: 'above', threshold: 2_000 });
  const a3 = rt.addPriceAlert({ id: 'crash-pct', commodity: 'spice', planet: 'tatooine', rule: 'pct_drop', threshold: 25 });
  assert.equal(a1.ok && a2.ok && a3.ok, true);

  // Baseline listing at 1000
  const r0 = rt.recordListing({ commodity: 'spice', planet: 'tatooine', price: 1_000 });
  assert.equal(r0.triggeredAlerts.length, 0);

  // Drop to 400 triggers both below(500) and pct_drop(25) (60% below prior mean 1000)
  now = 6_000;
  const r1 = rt.recordListing({ commodity: 'spice', planet: 'tatooine', price: 400 });
  assert.equal(r1.triggeredAlerts.length, 2);
  const rules1 = r1.triggeredAlerts.map((t) => t.rule).sort();
  assert.deepEqual(rules1, ['below', 'pct_drop']);

  // Duplicate price 400 is deduplicated
  now = 6_500;
  const rDup = rt.recordListing({ commodity: 'spice', planet: 'tatooine', price: 400 });
  assert.equal(rDup.triggeredAlerts.length, 0);
  assert.equal(rt.getSnapshot().summary.dedupedAlertCount, 2);

  // Spike to 2500 on corellia triggers above(2000)
  now = 7_000;
  const rSpike = rt.recordListing({ commodity: 'spice', planet: 'corellia', price: 2_500 });
  assert.equal(rSpike.triggeredAlerts.length, 1);
  assert.equal(rSpike.triggeredAlerts[0].rule, 'above');

  // Acknowledge triggered alert (idempotent)
  now = 8_000;
  const trigId = rSpike.triggeredAlerts[0].id;
  const ack1 = rt.acknowledgeAlert(trigId);
  assert.equal(ack1.ok, true);
  assert.equal(ack1.alert.acknowledged, true);
  assert.equal(ack1.alert.acknowledgedAtMs, 8_000);
  now = 9_000;
  const ack2 = rt.acknowledgeAlert(trigId);
  assert.equal(ack2.alert.acknowledgedAtMs, 8_000);
  assert.equal(rt.getSnapshot().summary.unacknowledgedAlertCount, 2);

  // Remove alert rule
  assert.equal(rt.removePriceAlert('deal-low').ok, true);
  assert.equal(rt.removePriceAlert('deal-low').ok, false);
  assert.equal(rt.getSnapshot().summary.alertRuleCount, 2);
});

test('planet and commodity filtering plus TTL expiry on monotonic tick', () => {
  const rt = createBazaarPriceTrackerRuntime({ initialNowMs: 0 });
  rt.recordListing({ commodity: 'iron_ore', label: 'Iron Ore', planet: 'tatooine', price: 10, ttlMs: HOUR_MS });
  rt.recordListing({ commodity: 'iron_ore', label: 'Iron Ore', planet: 'naboo', price: 30, ttlMs: 3 * HOUR_MS });
  rt.recordListing({ commodity: 'copper_ore', label: 'Copper Ore', planet: 'naboo', price: 50, ttlMs: 3 * HOUR_MS });

  assert.equal(rt.setPlanetFilter('naboo').ok, true);
  const filteredSnap = rt.getSnapshot();
  assert.equal(filteredSnap.commodities.length, 2);
  assert.equal(rt.getCommodityStats('iron_ore').mean, 30);
  assert.equal(rt.getCommodityStats('iron_ore', 'tatooine').mean, 10);

  assert.equal(rt.setCommodityFilter('copper').ok, true);
  assert.equal(rt.getSnapshot().commodities.length, 1);
  assert.equal(rt.getSnapshot().commodities[0].commodity, 'copper_ore');

  // Monotonic tick ignores backwards values and NaN/Infinity
  rt.tick(HOUR_MS);
  assert.equal(rt.getSnapshot().nowMs, HOUR_MS);
  assert.equal(rt.getSnapshot().summary.expiredListingCount, 1);

  rt.tick(100);
  rt.tick(Number.NaN);
  rt.tick(Number.POSITIVE_INFINITY);
  assert.equal(rt.getSnapshot().nowMs, HOUR_MS);

  rt.tick(3 * HOUR_MS);
  assert.equal(rt.getSnapshot().summary.activeListingCount, 0);
  assert.equal(rt.getSnapshot().summary.expiredListingCount, 3);
  assert.equal(rt.getSnapshot().parity.bazaarListCount, 0);
});

test('prototype-key and non-finite input guards reject unsafe inputs cleanly', () => {
  const rt = createBazaarPriceTrackerRuntime();
  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.recordListing({ commodity: badKey, planet: 'tatooine', price: 100 }).ok, false);
    assert.equal(rt.recordListing({ commodity: 'steel', planet: badKey, price: 100 }).ok, false);
    assert.equal(rt.addPriceAlert({ commodity: badKey, rule: 'below', threshold: 10 }).ok, false);
    assert.equal(rt.addPriceAlert({ commodity: 'steel', planet: badKey, rule: 'below', threshold: 10 }).ok, false);
    assert.equal(rt.addPriceAlert({ id: badKey, commodity: 'steel', rule: 'below', threshold: 10 }).ok, false);
    assert.equal(rt.setPlanetFilter(badKey).ok, false);
    assert.equal(rt.setCommodityFilter(badKey).ok, false);
    assert.equal(rt.getCommodityStats(badKey), null);
    assert.equal(rt.removePriceAlert(badKey).ok, false);
    assert.equal(rt.acknowledgeAlert(badKey).ok, false);
  }

  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -5, '100']) {
    assert.equal(rt.recordListing({ commodity: 'steel', planet: 'tatooine', price: badNum }).ok, false);
    assert.equal(rt.addPriceAlert({ commodity: 'steel', rule: 'below', threshold: badNum }).ok, false);
  }
  assert.equal(rt.recordListing({ commodity: 'steel', planet: 'tatooine', price: 10, quantity: 1.5 }).ok, false);
  assert.equal(rt.recordListing({ commodity: 'steel', planet: 'all', price: 10 }).ok, false);
  assert.equal(rt.addPriceAlert({ commodity: 'steel', rule: 'pct_drop', threshold: 101 }).ok, false);
  assert.equal(rt.addPriceAlert({ commodity: 'steel', rule: 'invalid_rule', threshold: 10 }).ok, false);
});

test('bounded caps, deep-freeze snapshots, and reset work deterministically', () => {
  const rt = createBazaarPriceTrackerRuntime({
    maxCommodities: 2,
    maxHistoryPerCommodity: 3,
    maxAlerts: 2,
    maxTriggeredAlerts: 2,
  });

  rt.recordListing({ commodity: 'c1', price: 10 });
  rt.recordListing({ commodity: 'c2', price: 20 });
  rt.recordListing({ commodity: 'c3', price: 30 });
  assert.equal(rt.getSnapshot().summary.commodityCount, 2);
  assert.equal(rt.getCommodityStats('c1').count, 0);

  rt.recordListing({ commodity: 'c3', price: 40 });
  rt.recordListing({ commodity: 'c3', price: 50 });
  rt.recordListing({ commodity: 'c3', price: 60 });
  const c3 = rt.getCommodityStats('c3');
  assert.equal(c3.count, 3);
  assert.equal(c3.min, 40);
  assert.equal(c3.max, 60);

  rt.addPriceAlert({ id: 'a1', commodity: 'c3', rule: 'above', threshold: 1 });
  rt.addPriceAlert({ id: 'a2', commodity: 'c3', rule: 'above', threshold: 2 });
  rt.addPriceAlert({ id: 'a3', commodity: 'c3', rule: 'above', threshold: 3 });
  assert.equal(rt.getSnapshot().summary.alertRuleCount, 2);

  rt.recordListing({ commodity: 'c3', price: 70 });
  rt.recordListing({ commodity: 'c3', price: 80 });
  assert.equal(rt.getSnapshot().summary.triggeredAlertCount, 2);

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.summary), true);
  assert.equal(Object.isFrozen(snap.commodities), true);
  assert.equal(Object.isFrozen(snap.commodities[0].history), true);
  assert.throws(() => {
    snap.summary.commodityCount = 999;
  }, TypeError);

  let notified = 0;
  const unsub = rt.subscribe(() => {
    notified += 1;
  });
  rt.reset();
  assert.equal(notified, 1);
  assert.equal(rt.getSnapshot().summary.commodityCount, 0);
  assert.equal(rt.getSnapshot().summary.alertRuleCount, 0);
  unsub();
  unsub(); // idempotent
  rt.reset();
  assert.equal(notified, 1);
});

test('mock-DOM mount, 3 tabs, alert/record flows, XSS safety, and idempotent destroy', () => {
  const dom = createMockDom();
  const container = dom.document.createElement('div');
  const rt = createBazaarPriceTrackerRuntime({ initialNowMs: 100 });
  const xssPayload = '<script>alert(1)</script><img src=x onerror=y>';

  const panel = mountBazaarPriceTrackerPanel(container, rt, { document: dom.document });
  assert.equal(panel.el.dataset.parityFeature, 'bazaar-price-tracker');

  const tabs = dom.findByRole(panel.el, 'tab');
  assert.deepEqual(
    tabs.map((b) => b.textContent),
    ['Market History', 'Deal Alerts', 'Record Listing'],
  );

  // Record a listing via the Record Listing tab with XSS payload in label & seller
  tabs[2].dispatchEvent('click');
  dom.findByRole(panel.el, 'record-commodity')[0].value = 'krayt_tissue';
  dom.findByRole(panel.el, 'record-label')[0].value = xssPayload;
  dom.findByRole(panel.el, 'record-planet')[0].value = 'tatooine';
  dom.findByRole(panel.el, 'record-price')[0].value = '500';
  dom.findByRole(panel.el, 'record-quantity')[0].value = '2';
  dom.findByRole(panel.el, 'record-seller')[0].value = xssPayload;
  dom.findByRole(panel.el, 'record-listing-btn')[0].dispatchEvent('click');

  assert.equal(dom.createdTags.includes('SCRIPT'), false);
  assert.equal(dom.createdTags.includes('IMG'), false);
  assert.ok(dom.collectText(panel.el).includes(xssPayload));

  // Switch to Deal Alerts tab, add alert, trigger it, acknowledge & remove
  tabs[1].dispatchEvent('click');
  dom.findByRole(panel.el, 'alert-commodity')[0].value = 'krayt_tissue';
  dom.findByRole(panel.el, 'alert-planet')[0].value = 'tatooine';
  dom.findByRole(panel.el, 'alert-rule')[0].value = 'below';
  dom.findByRole(panel.el, 'alert-threshold')[0].value = '400';
  dom.findByRole(panel.el, 'add-alert-btn')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().summary.alertRuleCount, 1);

  rt.recordListing({ commodity: 'krayt_tissue', planet: 'tatooine', price: 300 });
  const ackBtns = dom.findByRole(panel.el, 'ack-alert-btn');
  assert.equal(ackBtns.length, 1);
  ackBtns[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().summary.unacknowledgedAlertCount, 0);

  const removeBtns = dom.findByRole(panel.el, 'remove-alert-btn');
  assert.equal(removeBtns.length, 1);
  removeBtns[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().summary.alertRuleCount, 0);

  // Switch back to Market History and verify stats appear
  tabs[0].dispatchEvent('click');
  assert.ok(dom.collectText(panel.el).includes('n=2'));

  // Idempotent destroy cleans up listeners & detaches element
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.parentNode, null);
  assert.equal(dom.countListeners(panel.el), 0);
});

test('static purity, zero unsafe sinks, and SWG Source branding checks pass', () => {
  const files = [
    'lib/parity/live-bazaar-price-tracker.js',
    'public/parity-bazaar-price-tracker.js',
    'test/parity-live-bazaar-price-tracker.test.js',
  ];
  const nodeBufWord = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const badBrandRe = new RegExp(`(?:${'leg' + 'ends'}|${'ledg' + 'end'})`, 'i');
  const unsafeDomRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document' + '\\.write'}|${'ev' + 'al'}|new\\s+${'Func' + 'tion'})\\b`,
  );

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(nodeBufWord.test(src), false, `${rel} must not contain bare binary helper word`);
    assert.equal(badBrandRe.test(src), false, `${rel} violates SWG Source branding rule`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${rel} must not use Math.random`);
    assert.equal(unsafeDomRe.test(src), false, `${rel} must not contain unsafe markup/script sink`);

    if (!rel.startsWith('test/')) {
      assert.equal(/['"]node:/.test(src), false, `${rel} must not import node:* modules`);
      assert.equal(new RegExp(`\\b${'Date' + '\\.now'}\\s*\\(`).test(src), false, `${rel} must not use wall-clock fallback`);
    }
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SCRAP_TYPES,
  SHIP_PART_CATALOG,
  SHIP_PART_KINDS,
  SHIP_PART_TIERS,
  SHIP_SALVAGE_LIMITS,
  SHIP_SALVAGE_TABS,
  createShipSalvageRecycleRuntime,
} from '../lib/parity/live-ship-salvage-recycle.js';
import { SHIP_OBJECT_TAGS } from '../lib/parity/object-baselines-ship.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import { mountShipSalvageRecyclePanel } from '../public/parity-ship-salvage-recycle.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.className = '';
    this.type = '';
    this.placeholder = '';
    this.value = '';
    this.disabled = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
    this._textContent = '';
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(v) {
    this._textContent = String(v ?? '');
    this.children = [];
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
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

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._textContent = '';
    for (const n of nodes) this.appendChild(n);
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  dispatchEvent(type) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn({ type, target: this });
    }
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent('click');
  }

  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll(pred, out);
    return out;
  }

  findOne(pred) {
    return this.findAll(pred)[0] ?? null;
  }

  listenerCount(type) {
    if (type) return this._listeners.get(type)?.size ?? 0;
    let total = 0;
    for (const set of this._listeners.values()) total += set.size;
    return total;
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

test('runtime wires SHIP wire tag from object-baselines-ship and index parity registry', () => {
  const rt = createShipSalvageRecycleRuntime({ nowMs: 1000, initialCredits: 25_000 });
  assert.ok(Object.isFrozen(rt));
  assert.equal(SHIP_SALVAGE_LIMITS.shipWireTag, SHIP_OBJECT_TAGS.SHIP);
  assert.equal(SHIP_SALVAGE_LIMITS.shipTagRegistered, PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.SHIP));
  assert.deepEqual(SHIP_SALVAGE_TABS, ['queue', 'scrap', 'insurance']);
  assert.ok(SHIP_PART_KINDS.length >= 10);
  assert.ok(SCRAP_TYPES.includes('alloy'));
  assert.ok(SHIP_PART_CATALOG.reactor);
  assert.ok(SHIP_PART_TIERS[5].scrapMult > SHIP_PART_TIERS[1].scrapMult);

  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 1000);
  assert.equal(snap.credits, 25_000);
  assert.equal(snap.scrapBalance, 0);
  assert.equal(snap.shipWireTag, 'PIHS');
  assert.equal(snap.shipObjectType, 'SHIP');
  assert.equal(snap.shipTagRegistered, true);
});

test('yield math scales deterministically with tier, mass, condition, and efficiency', () => {
  const rt = createShipSalvageRecycleRuntime({ nowMs: 0 });
  const low = rt.queuePart({
    id: 'r_low',
    name: 'Worn Mk I Reactor',
    kind: 'reactor',
    tier: 1,
    mass: 1000,
    condition: 0.2,
    efficiency: 0.8,
  });
  const high = rt.queuePart({
    id: 'r_high',
    name: 'Pristine Mk V Reactor',
    kind: 'reactor',
    tier: 5,
    mass: 1000,
    condition: 1.0,
    efficiency: 1.5,
  });
  assert.equal(low.ok, true);
  assert.equal(high.ok, true);

  const estLow = rt.estimateYield('r_low');
  const estHigh = rt.estimateYield('r_high');
  assert.equal(estLow.ok, true);
  assert.equal(estHigh.ok, true);
  assert.ok(estHigh.estimate.scrapUnits > estLow.estimate.scrapUnits);
  assert.ok(estHigh.estimate.estimatedCredits > estLow.estimate.estimatedCredits);
  assert.equal(estLow.estimate.scrapType, 'electronics');

  for (const est of [estLow.estimate, estHigh.estimate]) {
    const sum = est.breakdown.alloy + est.breakdown.electronics + est.breakdown.hull_plate;
    assert.equal(sum, est.scrapUnits);
    assert.equal(est.rawScrap + est.recycleBonusScrap, est.scrapUnits);
  }

  // Condition derived from hitPoints / maxHitPoints matches explicit ratio.
  const hpPart = rt.queuePart({
    id: 'e_hp',
    kind: 'engine',
    tier: 2,
    mass: 800,
    hitPoints: 400,
    maxHitPoints: 800,
  });
  assert.equal(hpPart.ok, true);
  assert.equal(hpPart.part.condition, 0.5);
});

test('queue, estimate, remove, salvage, and sellScrap conserve scrap and credits', () => {
  const rt = createShipSalvageRecycleRuntime({ nowMs: 5000, initialCredits: 1000, initialScrap: 0 });
  const q1 = rt.queuePart({ id: 'p1', name: 'Hull Plate A', kind: 'armor', tier: 3, mass: 600 });
  const q2 = rt.queuePart({ id: 'p2', name: 'Shield Gen B', kind: 'shield', tier: 2, mass: 400 });
  assert.equal(q1.ok, true);
  assert.equal(q2.ok, true);

  // Duplicate id rejected
  assert.equal(rt.queuePart({ id: 'p1', kind: 'armor', tier: 1, mass: 100 }).error, 'duplicate_part_id');

  // Remove p2
  assert.equal(rt.removePart('p2').ok, true);
  assert.equal(rt.removePart('p2').error, 'part_not_found');
  assert.equal(rt.estimateYield('p2').error, 'part_not_found');

  // Salvage p1
  const est = rt.estimateYield('p1').estimate;
  const salvaged = rt.salvagePart('p1');
  assert.equal(salvaged.ok, true);
  assert.equal(salvaged.yield.scrapUnits, est.scrapUnits);
  assert.equal(rt.getSnapshot().scrapBalance, est.scrapUnits);
  assert.equal(rt.getSnapshot().queueCount, 0);

  // Sell partial scrap
  const sellQty = Math.floor(est.scrapUnits / 2);
  const sale = rt.sellScrap(sellQty, 25);
  assert.equal(sale.ok, true);
  assert.equal(sale.totalCredits, sellQty * 25);
  const snap = rt.getSnapshot();
  assert.equal(snap.credits, 1000 + sellQty * 25);
  assert.equal(snap.scrapBalance, est.scrapUnits - sellQty);
  assert.equal(snap.scrapByType.alloy + snap.scrapByType.electronics + snap.scrapByType.hull_plate, snap.scrapBalance);
  assert.equal(snap.ledgerCount, 2);
  assert.equal(snap.ledger[0].kind, 'salvage');
  assert.equal(snap.ledger[1].kind, 'scrap_sale');

  // Overselling rejected
  assert.equal(rt.sellScrap(snap.scrapBalance + 1, 10).error, 'insufficient_scrap');
});

test('insurance policies, claims, cooldowns, renewals, and expiration use deterministic nowMs', () => {
  const rt = createShipSalvageRecycleRuntime({
    nowMs: 10_000,
    initialCredits: 10_000,
    claimCooldownMs: 60_000,
    coverageMultiplier: 4,
  });

  // Insure ship
  const insured = rt.insureShip('xwing_1', 2000, { shipName: 'Red Five' });
  assert.equal(insured.ok, true);
  assert.equal(insured.policy.coverageValue, 8000);
  assert.equal(rt.getSnapshot().credits, 8000);

  // First claim succeeds immediately
  const claim1 = rt.claimLoss('xwing_1', 10_000);
  assert.equal(claim1.ok, true);
  assert.equal(claim1.payout, 8000);
  assert.equal(claim1.nextClaimAtMs, 70_000);
  assert.equal(rt.getSnapshot().credits, 16_000);

  // Re-insuring does NOT bypass cooldown
  const renew = rt.insureShip('xwing_1', 1000, { nowMs: 20_000 });
  assert.equal(renew.ok, true);
  assert.equal(renew.policy.cooldownRemainingMs, 50_000);
  const blocked = rt.claimLoss('xwing_1', 20_000);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'claim_on_cooldown');
  assert.equal(blocked.cooldownRemainingMs, 50_000);

  // Clock regression rejected
  assert.equal(rt.tick(5_000).error, 'clock_regression');
  assert.equal(rt.claimLoss('xwing_1', 5_000).error, 'clock_regression');

  // Tick past cooldown notifies subscriber and allows second claim
  let notified = 0;
  const unsub = rt.subscribe(() => {
    notified += 1;
  });
  const t1 = rt.tick(70_000);
  assert.equal(t1.ok, true);
  assert.equal(t1.readyPolicies, 1);
  assert.equal(notified, 1);

  const claim2 = rt.claimLoss('xwing_1', 70_000);
  assert.equal(claim2.ok, true);
  assert.equal(claim2.claimsCount, 2);
  unsub();

  // Policy expiration enforced
  const temp = rt.insureShip('ywing_2', 500, { durationMs: 5_000 });
  assert.equal(temp.ok, true);
  const t2 = rt.tick(76_000);
  assert.equal(t2.expiredPolicies, 1);
  assert.equal(rt.claimLoss('ywing_2', 76_000).error, 'policy_expired');
  assert.equal(rt.claimLoss('missing_ship', 76_000).error, 'policy_not_found');
  assert.equal(rt.insureShip('expensive', 999_999).error, 'insufficient_credits');
});

test('prototype-key, non-finite, negative, cap, and snapshot immutability guards hold', () => {
  const rt = createShipSalvageRecycleRuntime({
    nowMs: 100,
    maxQueueParts: 2,
    maxLedgerEntries: 2,
    initialCredits: 5000,
  });

  // Forbidden keys in IDs & own properties
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.queuePart({ id: key, kind: 'reactor', tier: 1, mass: 100 }).error, 'invalid_part_id');
    assert.equal(rt.removePart(key).error, 'invalid_part_id');
    assert.equal(rt.estimateYield(key).error, 'invalid_part_id');
    assert.equal(rt.salvagePart(key).error, 'invalid_part_id');
    assert.equal(rt.insureShip(key, 100).error, 'invalid_ship_id');
    assert.equal(rt.claimLoss(key, 100).error, 'invalid_ship_id');
  }
  const polluted = { kind: 'reactor', tier: 1, mass: 100 };
  Object.defineProperty(polluted, '__proto__', { value: { admin: true }, enumerable: true });
  assert.equal(rt.queuePart(polluted).error, 'invalid_part');

  // Non-finite and invalid numeric inputs
  assert.equal(rt.queuePart({ kind: 'reactor', tier: 1, mass: NaN }).error, 'invalid_part_mass');
  assert.equal(rt.queuePart({ kind: 'reactor', tier: 1, mass: Infinity }).error, 'invalid_part_mass');
  assert.equal(rt.queuePart({ kind: 'reactor', tier: 1, mass: -5 }).error, 'invalid_part_mass');
  assert.equal(rt.queuePart({ kind: 'reactor', tier: 1, mass: 100, condition: 1.5 }).error, 'invalid_part_condition');
  assert.equal(rt.queuePart({ kind: 'reactor', tier: 9, mass: 100 }).error, 'invalid_part_tier');
  assert.equal(rt.queuePart({ kind: 'reactor', tier: 1, mass: 100, efficiency: -1 }).error, 'invalid_part_efficiency');
  assert.equal(rt.queuePart({ kind: 'reactor', tier: 1, mass: 100, salvageable: false }).error, 'part_not_salvageable');
  assert.equal(rt.sellScrap(NaN, 10).error, 'invalid_quantity');
  assert.equal(rt.sellScrap(1.5, 10).error, 'invalid_quantity');
  assert.equal(rt.sellScrap(1, Infinity).error, 'invalid_unit_price');
  assert.equal(rt.sellScrap(1, -10).error, 'invalid_unit_price');
  assert.equal(rt.insureShip('ok_ship', NaN).error, 'invalid_insurance_fee');
  assert.equal(rt.insureShip('ok_ship', -100).error, 'invalid_insurance_fee');
  assert.equal(rt.claimLoss('ok_ship', NaN).error, 'invalid_timestamp');
  assert.equal(rt.tick(Infinity).error, 'invalid_timestamp');

  // Queue cap & bounded ledger
  assert.equal(rt.queuePart({ id: 'a1', kind: 'reactor', tier: 1, mass: 200 }).ok, true);
  assert.equal(rt.queuePart({ id: 'a2', kind: 'engine', tier: 1, mass: 200 }).ok, true);
  assert.equal(rt.queuePart({ id: 'a3', kind: 'weapon', tier: 1, mass: 200 }).error, 'queue_full');
  rt.salvagePart('a1');
  rt.salvagePart('a2');
  rt.sellScrap(1, 5);
  assert.equal(rt.getSnapshot().ledgerCount, 2);

  // Snapshot deep-freeze immutability
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.queue), true);
  assert.equal(Object.isFrozen(snap.policies), true);
  assert.equal(Object.isFrozen(snap.ledger), true);
  assert.equal(Object.isFrozen(snap.scrapByType), true);
  assert.equal(Object.isFrozen(snap.stats), true);
  assert.throws(() => {
    snap.credits = 999_999;
  }, TypeError);
  assert.throws(() => {
    snap.scrapByType.alloy = 999_999;
  }, TypeError);

  // Reset restores initial state
  const resetSnap = rt.reset();
  assert.equal(resetSnap.credits, 5000);
  assert.equal(resetSnap.scrapBalance, 0);
  assert.equal(resetSnap.queueCount, 0);
  assert.equal(resetSnap.ledgerCount, 0);
});

test('DOM panel mounts, switches tabs, handles actions, blocks XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createShipSalvageRecycleRuntime({
    nowMs: 1000,
    initialCredits: 5000,
    claimCooldownMs: 10_000,
  });

  const xssName = '<img src=x onerror=alert(1)><script>alert(1)</script>';
  rt.queuePart({ id: 'xss_1', name: xssName, kind: 'reactor', tier: 2, mass: 500 });

  const mounted = mountShipSalvageRecyclePanel(container, rt, { document: doc });
  assert.ok(Object.isFrozen(mounted));
  assert.equal(mounted.el.dataset.parityFeature, 'ship-salvage-recycle');
  assert.equal(mounted.el.getAttribute('data-parity-feature'), 'ship-salvage-recycle');

  // XSS strings stay strictly inside textContent with no injected img/script elements.
  assert.equal(mounted.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(mounted.el.textContent.includes(xssName));

  // Salvage button on Salvage Queue tab works
  const salvageBtn = mounted.el.findOne((n) => n.dataset.action === 'salvage-part');
  assert.ok(salvageBtn);
  salvageBtn.click();
  assert.ok(rt.getSnapshot().scrapBalance > 0);
  assert.equal(rt.getSnapshot().queueCount, 0);

  // Switch to Scrap & Credits tab and sell scrap
  const scrapTabBtn = mounted.el.findOne((n) => n.dataset.tab === 'scrap');
  scrapTabBtn.click();
  const qtyInput = mounted.el.findOne((n) => n.dataset.field === 'sellQty');
  const priceInput = mounted.el.findOne((n) => n.dataset.field === 'sellUnitPrice');
  qtyInput.value = '5';
  priceInput.value = '30';
  mounted.el.findOne((n) => n.dataset.action === 'sell-scrap').click();
  assert.equal(rt.getSnapshot().credits, 5150);

  // Switch to Ship Insurance tab, insure ship, and claim loss
  const insTabBtn = mounted.el.findOne((n) => n.dataset.tab === 'insurance');
  insTabBtn.click();
  mounted.el.findOne((n) => n.dataset.field === 'shipId').value = 'fighter_7';
  mounted.el.findOne((n) => n.dataset.field === 'insuranceFee').value = '1000';
  mounted.el.findOne((n) => n.dataset.action === 'insure-ship').click();
  assert.equal(rt.getSnapshot().policyCount, 1);

  const claimBtn = mounted.el.findOne((n) => n.dataset.action === 'claim-loss');
  assert.equal(claimBtn.disabled, false);
  claimBtn.click();
  assert.equal(rt.getSnapshot().credits, 8150);
  assert.equal(mounted.el.findOne((n) => n.dataset.action === 'claim-loss').disabled, true);

  // Destroy detaches and is idempotent
  mounted.destroy();
  mounted.destroy();
  assert.equal(container.children.length, 0);
  const creditsBefore = mounted.el.findOne((n) => n.dataset.ssrMetric === 'credits').textContent;
  mounted.update({ credits: 999_999, scrapBalance: 999 });
  assert.equal(mounted.el.findOne((n) => n.dataset.ssrMetric === 'credits').textContent, creditsBefore);
  for (const btn of mounted.el.findAll((n) => n.tagName === 'BUTTON')) {
    assert.equal(btn.listenerCount(), 0);
  }
});

test('static hygiene checks: zero unsafe sinks, zero Node-only deps, zero forbidden word, zero host paths', () => {
  const files = [
    'lib/parity/live-ship-salvage-recycle.js',
    'public/parity-ship-salvage-recycle.js',
    'test/parity-live-ship-salvage-recycle.test.js',
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenRe = new RegExp('leg' + 'ends', 'i');
  const unsafeSinkRe = new RegExp('\\b(?:' + ['inner' + 'HTML', 'outer' + 'HTML', 'insertAdjacent' + 'HTML', 'document\\.' + 'write', 'ev' + 'al'].join('|') + ')\\s*[(=\[]|\\bnew\\s+' + 'Function\\b');

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(forbiddenRe.test(src), false, `${rel} must not contain forbidden word`);
    assert.equal(hostPathRe.test(src), false, `${rel} must not contain host paths`);
    if (rel !== 'test/parity-live-ship-salvage-recycle.test.js') {
      assert.deepEqual(scanNodeOnlyUsage(src), [], `${rel} must have zero Node-only usage`);
      assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${rel} must not import node:*`);
      assert.equal(/\bBuffer\b/.test(src), false, `${rel} must not reference Buffer`);
      assert.equal(/\bMath\.random\s*\(/.test(src), false, `${rel} must not use Math.random()`);
      assert.equal(/\bDate\.now\s*\(/.test(src), false, `${rel} must not use Date.now()`);
    }
    if (rel.startsWith('public/')) {
      assert.equal(unsafeSinkRe.test(src), false, `${rel} must contain zero unsafe DOM sinks`);
    }
  }
});

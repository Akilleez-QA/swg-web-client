import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import {
  CATEGORY_LABELS,
  DEFAULT_PERK_CATALOG,
  DUTY_STATUSES,
  IMPERIAL_PERK_RANKS,
  PERK_CATEGORIES,
  PERK_VENDOR_LIMITS,
  PVP_FACTIONS,
  REBEL_PERK_RANKS,
  SAFE_KEY_RE,
  computePerkRank,
  createGcwPerkVendorRuntime,
} from '../lib/parity/live-gcw-perk-vendor.js';
import { mountGcwPerkVendorPanel } from '../public/parity-gcw-perk-vendor.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const BASE_TIME_MS = 1_700_000_000_000;

// --- Deterministic minimal DOM mock ---
class MockNode {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this._textContent = '';
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.dataset = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this._listeners = new Map();
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this._textContent = String(val ?? '');
    this.children = [];
  }

  get firstChild() {
    return this.children[0] ?? null;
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

  contains(target) {
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }

  setAttribute(name, value) {
    this.attrs.set(String(name), String(value));
  }

  getAttribute(name) {
    return this.attrs.get(String(name)) ?? null;
  }

  addEventListener(type, handler) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(handler);
  }

  removeEventListener(type, handler) {
    const arr = this._listeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(handler);
    if (idx >= 0) arr.splice(idx, 1);
  }

  dispatch(type) {
    const arr = [...(this._listeners.get(type) ?? [])];
    for (const fn of arr) fn({ type, target: this });
  }

  listenerCount() {
    let total = 0;
    for (const arr of this._listeners.values()) total += arr.length;
    return total;
  }

  queryAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const c of this.children) c.queryAll(predicate, out);
    return out;
  }

  allText() {
    return this.textContent;
  }
}

function createMockDom() {
  const doc = {
    createElement(tag) {
      return new MockNode(tag, doc);
    },
  };
  const container = doc.createElement('div');
  return { doc, container };
}

function createDeterministicClock(startMs = BASE_TIME_MS) {
  let current = startMs;
  return {
    now: () => {
      const value = current;
      current += 1_000;
      return value;
    },
  };
}

test('Catalog covers classic Imperial and Rebel perks across all 7 categories with reused parity exports', () => {
  assert.equal(PVP_FACTIONS.Imperial, 3679112276);
  assert.equal(PVP_FACTIONS.Rebel, 370444368);
  assert.equal(PVP_FACTIONS.Neutral, 0);
  assert.equal(SAFE_KEY_RE.test('imp_uniform_trooper'), true);
  assert.equal(SAFE_KEY_RE.test('../evil'), false);

  assert.equal(PERK_CATEGORIES.length, 7);
  assert.equal(DUTY_STATUSES.length, 3);
  assert.equal(IMPERIAL_PERK_RANKS.length, 12);
  assert.equal(REBEL_PERK_RANKS.length, 12);
  assert.equal(CATEGORY_LABELS.contraband, 'Contraband');

  const rt = createGcwPerkVendorRuntime();
  const catalog = rt.getCatalog();
  assert.equal(catalog.length, DEFAULT_PERK_CATALOG.length);

  for (const faction of ['imperial', 'rebel']) {
    const factionItems = catalog.filter((item) => item.faction === faction);
    assert.ok(factionItems.length >= 14, `Expected full ${faction} catalog`);
    for (const cat of PERK_CATEGORIES) {
      const matching = factionItems.filter((item) => item.category === cat);
      assert.ok(matching.length >= 1, `Expected ${faction} items in category ${cat}`);
    }
    const contra = factionItems.filter((item) => item.contraband);
    assert.ok(contra.length >= 2, `Expected ${faction} contraband items`);
  }

  assert.equal(computePerkRank('imperial', 0).rank, 0);
  assert.equal(computePerkRank('imperial', 5_000).title, 'Master Sergeant');
  assert.equal(computePerkRank('rebel', 21_500).title, 'Commander');
  assert.equal(computePerkRank('neutral', 10_000).rank, 0);

  const snap = rt.getSnapshot();
  assert.ok(snap.parityMeta.wireMessages >= 250);
  assert.ok(snap.parityMeta.controllerCodecs >= 174);
  assert.ok(snap.parityMeta.objectTagCount >= 17);
});

test('Faction alignment, rank gating, and special-forces eligibility enforce SWG Source rules', () => {
  const clock = createDeterministicClock();
  const rt = createGcwPerkVendorRuntime({ clock: clock.now });

  // Neutral cannot buy anything
  const neutralRes = rt.purchasePerk('imp_uniform_trooper');
  assert.equal(neutralRes.ok, false);
  assert.equal(neutralRes.reason, 'neutral_faction');

  // Imperial CRC input supported; on_leave rank 0 can buy dress uniform but not active-duty armor or rebel perks
  const setImp = rt.setFactionProfile({
    faction: PVP_FACTIONS.Imperial,
    standing: 1_000,
    dutyStatus: 'on_leave',
    characterName: 'Vader Scout',
  });
  assert.equal(setImp.ok, true);
  assert.equal(setImp.profile.faction, 'imperial');
  assert.equal(setImp.profile.rank, 2); // Lance Corporal

  // Opposite faction blocked
  assert.equal(rt.purchasePerk('reb_uniform_fatigue').reason, 'wrong_faction');

  // On-leave allowed for uniform
  const uniformBuy = rt.purchasePerk('imp_uniform_trooper');
  assert.equal(uniformBuy.ok, true);
  assert.equal(uniformBuy.standingAfter, 850);

  // On-leave blocked for stormtrooper armor
  assert.equal(rt.purchasePerk('imp_armor_stormtrooper').reason, 'on_leave_restricted');

  // Combatant allowed for stormtrooper armor, blocked for Special Forces items
  rt.setFactionProfile({ dutyStatus: 'combatant', standing: 10_000 });
  const armorBuy = rt.purchasePerk('imp_armor_stormtrooper');
  assert.equal(armorBuy.ok, true);
  assert.equal(rt.purchasePerk('imp_armor_shock').reason, 'requires_special_forces');
  assert.equal(rt.purchasePerk('imp_contra_spice_crate').reason, 'requires_special_forces');

  // Special Forces enabled via boolean flag, still rank-gated for high-rank contraband cipher (rank 8)
  rt.setFactionProfile({ specialForces: true, standing: 10_000 }); // rank 6
  assert.equal(rt.getSnapshot().profile.specialForces, true);
  assert.equal(rt.purchasePerk('imp_contra_cipher').reason, 'insufficient_rank');

  // Rank 6 Special Forces CAN buy contraband spice crate (rank 5) and AT-ST (rank 6)
  const spiceBuy = rt.purchasePerk('imp_contra_spice_crate');
  assert.equal(spiceBuy.ok, true);
  assert.equal(spiceBuy.purchase.contraband, true);
  assert.equal(rt.purchasePerk('imp_pet_atst').ok, true);

  // Explicit rank override works independently of standing
  rt.setFactionProfile({ rank: 9, standing: 5_000, dutyStatus: 'special_forces' });
  assert.equal(rt.getSnapshot().profile.rank, 9);
  assert.equal(rt.getSnapshot().profile.rankIsOverride, true);
  assert.equal(rt.purchasePerk('imp_contra_cipher').ok, true);
});

test('Standing cost deduction, minimum reserve, refunds, and bounded ledger cap work deterministically', () => {
  const clock = createDeterministicClock();
  const rt = createGcwPerkVendorRuntime({
    clock: clock.now,
    maxLedgerEntries: 3,
    minStandingReserve: 500,
  });

  rt.setFactionProfile({
    faction: 'rebel',
    standing: 1_000,
    rank: 6,
    dutyStatus: 'special_forces',
  });

  // 1000 - 600 = 400 < reserve 500 -> rejected
  assert.equal(rt.purchasePerk('reb_armor_specforce').reason, 'below_standing_reserve');

  // 1000 - 300 = 700 >= reserve 500 -> ok
  const p1 = rt.purchasePerk('reb_weapon_a280');
  assert.equal(p1.ok, true);
  assert.equal(p1.standingAfter, 700);

  // 700 - 150 = 550 >= reserve 500 -> ok
  const p2 = rt.purchasePerk('reb_uniform_fatigue');
  assert.equal(p2.ok, true);
  assert.equal(p2.standingAfter, 550);

  // 550 - 150 = 400 < reserve 500 -> rejected
  assert.equal(rt.purchasePerk('reb_uniform_fatigue').reason, 'below_standing_reserve');

  // Refund p1 restores standing to 850
  const r1 = rt.recordPurchaseRefund(p1.purchase.purchaseId);
  assert.equal(r1.ok, true);
  assert.equal(r1.refundAmount, 300);
  assert.equal(r1.standingAfter, 850);

  // Double refund blocked
  assert.equal(rt.recordPurchaseRefund(p1.purchase.purchaseId).reason, 'already_refunded');

  // Unknown purchase blocked
  assert.equal(rt.recordPurchaseRefund('tx_999').reason, 'unknown_purchase');

  // Faction switch blocks refunding rebel purchase while imperial
  rt.setFactionProfile({ faction: 'imperial', standing: 1_000 });
  assert.equal(rt.recordPurchaseRefund(p2.purchase.purchaseId).reason, 'wrong_faction');

  // Switch back to rebel and verify bounded ledger eviction (max 3)
  rt.setFactionProfile({ faction: 'rebel', standing: 5_000, minStandingReserve: 0 });
  const p3 = rt.purchasePerk('reb_uniform_fatigue');
  const p4 = rt.purchasePerk('reb_uniform_fatigue');
  assert.equal(p3.ok, true);
  assert.equal(p4.ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.purchases.length, 3);
  assert.equal(snap.stats.ledgerEvicted, 1);
  // Oldest p1 evicted
  assert.equal(rt.recordPurchaseRefund(p1.purchase.purchaseId).reason, 'unknown_purchase');

  // Refund clamps to maxStanding (25_000)
  rt.setFactionProfile({ standing: PERK_VENDOR_LIMITS.maxStanding });
  const maxRefund = rt.recordPurchaseRefund(p4.purchase.purchaseId);
  assert.equal(maxRefund.ok, true);
  assert.equal(maxRefund.standingAfter, PERK_VENDOR_LIMITS.maxStanding);
  assert.equal(maxRefund.refundAmount, 0);

  // Reset clears ledger and profile
  const resetSnap = rt.reset();
  assert.equal(resetSnap.purchases.length, 0);
  assert.equal(resetSnap.profile.faction, 'neutral');
  assert.equal(resetSnap.categoryFilter, 'all');
});

test('Prototype-key, non-finite, malformed input guards, and deep-frozen snapshot immutability', () => {
  const rt = createGcwPerkVendorRuntime();

  for (const badKey of ['__proto__', 'constructor', 'prototype', '', 'bad/key', null, 123]) {
    assert.equal(rt.purchasePerk(badKey).reason, 'invalid_perk_id');
    assert.equal(rt.recordPurchaseRefund(badKey).reason, 'invalid_purchase_id');
    assert.equal(rt.setCategoryFilter(badKey).reason, 'invalid_category');
  }

  assert.equal(rt.setCategoryFilter('bogus_cat').reason, 'invalid_category');
  assert.equal(rt.setFactionProfile(null).reason, 'invalid_profile');
  assert.equal(rt.setFactionProfile([]).reason, 'invalid_profile');
  assert.equal(rt.setFactionProfile(new Date()).reason, 'invalid_profile');

  // Prototype pollution attempt in profile object
  const evilProfile = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.equal(rt.setFactionProfile(evilProfile).reason, 'invalid_profile');
  assert.equal(({}).polluted, undefined);

  // Non-finite and out-of-range numeric fields rejected
  assert.equal(rt.setFactionProfile({ standing: NaN }).reason, 'invalid_standing');
  assert.equal(rt.setFactionProfile({ standing: Infinity }).reason, 'invalid_standing');
  assert.equal(rt.setFactionProfile({ standing: -10 }).reason, 'invalid_standing');
  assert.equal(rt.setFactionProfile({ minStandingReserve: NaN }).reason, 'invalid_reserve');
  assert.equal(rt.setFactionProfile({ minStandingReserve: -1 }).reason, 'invalid_reserve');
  assert.equal(rt.setFactionProfile({ rank: 12 }).reason, 'invalid_rank');
  assert.equal(rt.setFactionProfile({ rank: 1.5 }).reason, 'invalid_rank');
  assert.equal(rt.setFactionProfile({ dutyStatus: 'god_mode' }).reason, 'invalid_duty_status');
  assert.equal(rt.setFactionProfile({ faction: 'hutt' }).reason, 'invalid_faction');
  assert.equal(rt.setFactionProfile({ specialForces: 'yes' }).reason, 'invalid_special_forces');
  assert.equal(rt.setFactionProfile({ characterId: '__proto__' }).reason, 'invalid_character_id');

  // Deep-frozen snapshot & catalog immutability
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.profile), true);
  assert.equal(Object.isFrozen(snap.catalog), true);
  assert.equal(Object.isFrozen(snap.catalog[0]), true);
  assert.throws(() => { snap.profile.standing = 99999; }, TypeError);
  assert.throws(() => { snap.catalog.push({}); }, TypeError);
  assert.throws(() => { snap.catalog[0].standingCost = 0; }, TypeError);

  // Subscriber exception isolation & idempotent unsubscribe
  let count = 0;
  const unsub1 = rt.subscribe(() => { throw new Error('boom'); });
  const unsub2 = rt.subscribe(() => { count += 1; });
  rt.setCategoryFilter('contraband');
  assert.equal(count, 1);
  unsub2();
  unsub2();
  unsub1();
  rt.setCategoryFilter('all');
  assert.equal(count, 1);
});

test('Mock-DOM panel mounts, filters, buys, refunds, blocks XSS, and destroys idempotently', () => {
  const { doc, container } = createMockDom();
  const clock = createDeterministicClock();
  const rt = createGcwPerkVendorRuntime({
    clock: clock.now,
    initialProfile: {
      faction: 'imperial',
      standing: 12_000,
      dutyStatus: 'special_forces',
      characterName: '<img src=x onerror=alert(1)> Pilot',
    },
  });

  const panel = mountGcwPerkVendorPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'gcw-perk-vendor');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'gcw-perk-vendor');
  assert.equal(container.children.length, 1);

  // XSS rendered strictly as textContent with zero IMG elements
  assert.ok(panel.el.allText().includes('<img src=x onerror=alert(1)> Pilot'));
  assert.equal(panel.el.queryAll((n) => n.tagName === 'IMG').length, 0);

  // Category filter control updates runtime and UI list
  const select = panel.el.queryAll((n) => n.dataset.control === 'category-filter')[0];
  assert.ok(select);
  select.value = 'contraband';
  select.dispatch('change');
  assert.equal(rt.getSnapshot().categoryFilter, 'contraband');
  const cards = panel.el.queryAll((n) => n.dataset.perkId !== undefined);
  assert.ok(cards.length >= 2);
  assert.ok(cards.every((c) => c.dataset.perkId.includes('contra')));

  // Click Buy on Imperial contraband cipher
  const buyBtn = panel.el.queryAll((n) => n.dataset.buyPerk === 'imp_contra_spice_crate')[0];
  assert.ok(buyBtn);
  assert.equal(buyBtn.disabled, false);
  buyBtn.dispatch('click');
  assert.equal(rt.getSnapshot().purchases.length, 1);
  assert.equal(rt.getSnapshot().profile.standing, 10_600);

  // Switch to Purchases tab and refund
  const purchasesTab = panel.el.queryAll((n) => n.dataset.tab === 'purchases')[0];
  purchasesTab.dispatch('click');
  assert.equal(panel.el.queryAll((n) => n.dataset.pane === 'purchases')[0].hidden, false);
  assert.equal(panel.el.queryAll((n) => n.dataset.pane === 'catalog')[0].hidden, true);

  const txId = rt.getSnapshot().purchases[0].purchaseId;
  const refundBtn = panel.el.queryAll((n) => n.dataset.refundPurchase === txId)[0];
  assert.ok(refundBtn);
  assert.equal(refundBtn.disabled, false);
  refundBtn.dispatch('click');
  assert.equal(rt.getSnapshot().purchases[0].refunded, true);
  assert.equal(rt.getSnapshot().profile.standing, 12_000);

  // Idempotent destroy removes node and clears all listeners
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.queryAll((n) => n.listenerCount() > 0).length, 0);
  assert.doesNotThrow(() => panel.destroy());
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('Static hygiene: zero unsafe sinks, zero Node-only deps, zero host paths, zero forbidden brand terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-gcw-perk-vendor.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-gcw-perk-vendor.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-gcw-perk-vendor.test.js'), 'utf8');

  // Zero Node-only usage (process, Buffer, require, node:*)
  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), []);

  // Zero unsafe DOM/JS sinks in public panel
  const unsafeRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeRe.test(pubSrc), false, 'public/parity-gcw-perk-vendor.js must not use unsafe sinks');

  // Zero host paths, zero non-deterministic RNG
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const rngRe = new RegExp(`\\b${'Math'}\\.${'random'}\\s*\\(`);
  for (const [name, src] of [['lib', libSrc], ['pub', pubSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${name} contains host path`);
    assert.equal(rngRe.test(src), false, `${name} uses non-deterministic RNG`);
  }

  // SWG Source rule: forbid non-Source brand word
  const forbiddenBrandRe = new RegExp('leg' + 'ends', 'i');
  for (const [name, src] of [['lib', libSrc], ['pub', pubSrc], ['test', testSrc]]) {
    assert.equal(forbiddenBrandRe.test(src), false, `${name} contains forbidden brand term`);
  }
});

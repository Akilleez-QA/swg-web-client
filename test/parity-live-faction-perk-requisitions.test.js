import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PVP_FACTIONS,
  FACTION_PERK_PARITY_WIRED,
  FACTION_PERK_FACTIONS,
  FACTION_PERK_CATEGORIES,
  FACTION_PERK_TABS,
  FACTION_PERK_LIMITS,
  FACTION_PERK_RANKS,
  FACTION_PERK_STANDING_TIERS,
  FACTION_PERK_CATALOG,
  computeDiscountedCost,
  createFactionPerkRequisitionsRuntime,
} from '../lib/parity/live-faction-perk-requisitions.js';
import { mountFactionPerkRequisitionsPanel } from '../public/parity-faction-perk-requisitions.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.placeholder = '';
      this.disabled = false;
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
    dispatchEvent(type) {
      const set = this._listeners.get(type);
      if (!set) return;
      const evt = { type, target: this, currentTarget: this, preventDefault() {} };
      for (const fn of [...set]) fn(evt);
    }
  }

  function findAll(root, predicate, acc = []) {
    if (predicate(root)) acc.push(root);
    for (const child of root.children) findAll(child, predicate, acc);
    return acc;
  }

  function findByRole(root, role) {
    return findAll(root, (n) => n.dataset?.role === role);
  }

  function collectText(root) {
    let out = root.textContent || '';
    for (const child of root.children) out += ` ${collectText(child)}`;
    return out;
  }

  function countListeners(root) {
    let total = 0;
    for (const set of root._listeners.values()) total += set.size;
    for (const child of root.children) total += countListeners(child);
    return total;
  }

  const document = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  return { document, findAll, findByRole, collectText, countListeners };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected frozen object with keys: ${JSON.stringify(Object.keys(value))}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('exports, parity wiring, catalog completeness, and deep-frozen snapshots', () => {
  assert.equal(FACTION_PERK_PARITY_WIRED.combatStateRules, true);
  assert.equal(FACTION_PERK_PARITY_WIRED.uiMediators, true);
  assert.equal(FACTION_PERK_PARITY_WIRED.parityIndex, true);
  assert.ok(FACTION_PERK_PARITY_WIRED.wireMessageCount >= 200);
  assert.ok(FACTION_PERK_PARITY_WIRED.uiMediatorModels >= 25);
  assert.deepEqual(FACTION_PERK_PARITY_WIRED.pvpFactions, PVP_FACTIONS);

  assert.deepEqual(FACTION_PERK_FACTIONS, ['neutral', 'rebel', 'imperial']);
  assert.deepEqual(FACTION_PERK_TABS, ['catalog', 'quotas', 'ledger']);
  assert.ok(FACTION_PERK_RANKS.rebel.length === 12);
  assert.ok(FACTION_PERK_RANKS.imperial.length === 12);
  assert.ok(FACTION_PERK_STANDING_TIERS.length >= 4);

  // Both Rebel and Imperial catalogs cover every required category.
  for (const fac of ['rebel', 'imperial']) {
    for (const cat of FACTION_PERK_CATEGORIES) {
      const found = FACTION_PERK_CATALOG.some((item) => item.faction === fac && item.category === cat);
      assert.equal(found, true, `Missing ${fac} perk for category ${cat}`);
    }
  }

  const rt = createFactionPerkRequisitionsRuntime();
  assert.equal(Object.isFrozen(rt), true);
  const snap = rt.getSnapshot();
  assert.equal(snap.nowMs, 0);
  assert.equal(snap.faction, 'neutral');
  assert.equal(snap.factionCrc, PVP_FACTIONS.Neutral);
  assert.equal(snap.aligned, false);
  assert.equal(snap.ledgerTotals.balanced, true);
  assertDeepFrozen(snap);
});

test('rebel and imperial faction gating, CRC switching, and rank gating', () => {
  const rt = createFactionPerkRequisitionsRuntime({ initialPoints: 10_000 });

  // Neutral cannot requisition anything
  const neutralAttempt = rt.requisitionItem('reb_uniform_field');
  assert.equal(neutralAttempt.ok, false);
  assert.equal(neutralAttempt.code, 'neutral_faction');

  // Neutral cannot hold rank > 0
  const neutralRank = rt.setRank(2);
  assert.equal(neutralRank.ok, false);
  assert.equal(neutralRank.code, 'neutral_faction');

  // Switch to Rebel by PVP_FACTIONS CRC
  const toRebel = rt.setFaction(PVP_FACTIONS.Rebel);
  assert.equal(toRebel.ok, true);
  assert.equal(toRebel.faction, 'rebel');
  assert.equal(toRebel.factionCrc, PVP_FACTIONS.Rebel);

  // Wrong faction item rejected
  const wrongFac = rt.requisitionItem('imp_uniform_trooper');
  assert.equal(wrongFac.ok, false);
  assert.equal(wrongFac.code, 'wrong_faction');

  // Insufficient rank rejected
  const lowRank = rt.requisitionItem('reb_armor_marine');
  assert.equal(lowRank.ok, false);
  assert.equal(lowRank.code, 'insufficient_rank');

  // Raise rank and requisition Rebel Marine Armor Set
  assert.equal(rt.setRank(3).ok, true);
  const bought = rt.requisitionItem('reb_armor_marine');
  assert.equal(bought.ok, true);
  assert.equal(bought.points, 8_600);

  // Switching to Imperial resets rank and rejects Rebel items
  const toImp = rt.setFaction('imperial');
  assert.equal(toImp.ok, true);
  assert.equal(rt.getSnapshot().rank, 0);
  assert.equal(rt.requisitionItem('reb_uniform_field').code, 'wrong_faction');
  assert.equal(rt.requisitionItem('imp_uniform_trooper').ok, true);
});

test('exact integer FP ledger, balance cap/floor clamping, conservation, and bounded history', () => {
  const rt = createFactionPerkRequisitionsRuntime({
    maxPoints: 1_000,
    maxLedgerEntries: 5,
    maxRequisitions: 2,
    initialFaction: 'imperial',
    initialPoints: 200,
    initialRank: 5,
  });

  // Positive overflow clamped at maxPoints
  const over = rt.adjustPoints(2_000, 'Big mission payout');
  assert.equal(over.ok, true);
  assert.equal(over.balanceBefore, 200);
  assert.equal(over.balanceAfter, 1_000);
  assert.equal(over.appliedDelta, 800);
  assert.equal(over.clampedAmount, 1_200);

  // Negative underflow clamped at 0
  const under = rt.adjustPoints(-5_000, 'Penalty');
  assert.equal(under.ok, true);
  assert.equal(under.balanceAfter, 0);
  assert.equal(under.appliedDelta, -1_000);
  assert.equal(under.clampedAmount, 4_000);

  // Refill and make multiple requisitions to test bounded history
  assert.equal(rt.adjustPoints(1_000, 'Refill').ok, true);
  assert.equal(rt.requisitionItem('imp_uniform_trooper').ok, true);
  assert.equal(rt.requisitionItem('imp_mine_df').ok, true);
  assert.equal(rt.requisitionItem('imp_banner_empire').ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.points, 330);
  assert.equal(snap.ledgerTotals.opening, 200);
  assert.equal(snap.ledgerTotals.earned, 1_800);
  assert.equal(snap.ledgerTotals.spent, 1_670);
  assert.equal(snap.ledgerTotals.clamped, 5_200);
  assert.equal(snap.ledgerTotals.balanced, true);
  assert.equal(snap.ledger.length, 5);
  assert.equal(snap.requisitions.length, 2);
  assert.equal(snap.requisitions[0].itemId, 'imp_banner_empire');
});

test('standing-gated discount validation and exact integer discount math', () => {
  const exact = computeDiscountedCost(1_850, 1_500);
  assert.equal(exact.ok, true);
  assert.equal(exact.finalCost, 1_572);
  assert.equal(exact.discountSaved, 278);

  const rt = createFactionPerkRequisitionsRuntime({
    initialFaction: 'rebel',
    initialRank: 6,
    initialPoints: 5_000,
  });

  // Unproven standing cannot claim 10% discount
  const denied = rt.setStandingDiscount({ standing: 100, discountBps: 1_000 });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'discount_exceeds_standing_gate');

  // Honored standing (2,000) unlocks up to 1,000 bps (10%)
  const honored = rt.setStandingDiscount({ standing: 2_000 });
  assert.equal(honored.ok, true);
  assert.equal(honored.tier, 'honored');
  assert.equal(honored.discountBps, 1_000);

  // Requesting 1,500 bps while honored is rejected
  assert.equal(rt.setStandingDiscount({ standing: 2_000, discountBps: 1_500 }).code, 'discount_exceeds_standing_gate');

  // Heroic standing (10,000) allows 25% (2,500 bps)
  const heroic = rt.setStandingDiscount({ standing: 10_000, discountBps: 2_500 });
  assert.equal(heroic.ok, true);
  assert.equal(heroic.discountBps, 2_500);

  // Requisition Rebel Assault Armor Set (2,600 base -> 1,950 final, saved 650)
  const res = rt.requisitionItem('reb_armor_assault');
  assert.equal(res.ok, true);
  assert.equal(res.requisition.baseCost, 2_600);
  assert.equal(res.requisition.discountSaved, 650);
  assert.equal(res.requisition.finalCost, 1_950);
  assert.equal(res.points, 3_050);
});

test('pet and base quota enforcement, deployment, release, and cross-faction cleanup', () => {
  const rt = createFactionPerkRequisitionsRuntime({
    initialFaction: 'imperial',
    initialRank: 8,
    initialPoints: 20_000,
    maxPetQuota: 3,
    maxBaseQuota: 2,
  });

  // AT-ST takes 2 pet slots
  const atst = rt.requisitionItem('imp_pet_at_st');
  assert.equal(atst.ok, true);
  assert.equal(atst.quota.petUsed, 2);
  assert.equal(atst.quota.petDeployed, 0);

  // Second AT-ST exceeds maxPetQuota (4 > 3)
  const overPet = rt.requisitionItem('imp_pet_at_st');
  assert.equal(overPet.ok, false);
  assert.equal(overPet.code, 'pet_quota_exceeded');

  // Deploy the requisitioned AT-ST entry
  const petEntryId = atst.requisition.quotaIds[0];
  const deployed = rt.deployPetQuota(petEntryId);
  assert.equal(deployed.ok, true);
  assert.equal(deployed.quota.petDeployed, 2);

  // Double deploy rejected
  assert.equal(rt.deployPetQuota(petEntryId).code, 'already_deployed');

  // Deploy 1 remaining pet slot directly
  const escort = rt.deployPetQuota({ id: 'escort_direct', kind: 'pet', slots: 1, label: 'Scout Escort' });
  assert.equal(escort.ok, true);
  assert.equal(escort.quota.petUsed, 3);
  assert.equal(rt.deployPetQuota({ kind: 'pet', slots: 1, label: 'Overflow' }).code, 'pet_quota_exceeded');

  // Base quota enforcement: Command HQ takes 2 base slots
  const hq = rt.requisitionItem('imp_base_command');
  assert.equal(hq.ok, true);
  assert.equal(hq.quota.baseUsed, 2);
  assert.equal(rt.requisitionItem('imp_base_detachment').code, 'base_quota_exceeded');

  // Release direct escort frees 1 pet slot
  const rel = rt.releasePetQuota('escort_direct');
  assert.equal(rel.ok, true);
  assert.equal(rel.quota.petUsed, 2);

  // Switching faction releases remaining quotas
  const switched = rt.setFaction('rebel');
  assert.equal(switched.ok, true);
  assert.equal(switched.releasedQuotas, 2);
  assert.equal(rt.getSnapshot().quota.petUsed, 0);
  assert.equal(rt.getSnapshot().quota.baseUsed, 0);
});

test('monotonic clock and periodic rank decay via tick(nowMs) and applyDecayTick()', () => {
  let clockNow = 0;
  const rt = createFactionPerkRequisitionsRuntime({
    clock: () => clockNow,
    initialNowMs: 0,
    initialFaction: 'rebel',
    initialPoints: 2_600,
    initialRank: 4, // Sergeant requires 2,500 FP
    decayIntervalMs: 1_000,
    decayAmount: 75,
  });

  // Backward or non-finite tick does not regress clock or trigger decay
  assert.equal(rt.tick(-500).nowMs, 0);
  assert.equal(rt.tick(NaN).nowMs, 0);
  assert.equal(rt.tick(Infinity).nowMs, 0);

  // Advance 500ms -> no decay yet
  const t1 = rt.tick(500);
  assert.equal(t1.nowMs, 500);
  assert.equal(t1.decayStepsApplied, 0);

  // Advance to 2,500ms -> 2 decay ticks (150 FP lost -> 2,450 FP -> demoted to rank 3)
  const t2 = rt.tick(2_500);
  assert.equal(t2.decayStepsApplied, 2);
  assert.equal(t2.decayed, 150);
  assert.equal(t2.rankBefore, 4);
  assert.equal(t2.rankAfter, 3);
  assert.equal(rt.getSnapshot().points, 2_450);

  // Explicit decay tick
  const manual = rt.applyDecayTick(2);
  assert.equal(manual.ok, true);
  assert.equal(manual.decayed, 150);
  assert.equal(rt.getSnapshot().points, 2_300);
  assert.equal(rt.getSnapshot().ledgerTotals.balanced, true);

  // Neutral faction skips decay
  rt.setFaction('neutral');
  clockNow = 10_000;
  const neutralTick = rt.tick(10_000);
  assert.equal(neutralTick.decayStepsApplied, 0);
  assert.equal(neutralTick.decayed, 0);
  assert.equal(rt.applyDecayTick().skipped, true);

  // Reset restores clock and state cleanly
  const resetSnap = rt.reset({ initialNowMs: 0, initialFaction: 'neutral', initialPoints: 0 });
  assert.equal(resetSnap.nowMs, 0);
  assert.equal(resetSnap.points, 0);
  assert.equal(resetSnap.ledger.length, 0);
});

test('prototype-key guards and non-finite/float input rejection', () => {
  const rt = createFactionPerkRequisitionsRuntime({
    initialFaction: 'imperial',
    initialPoints: 1_000,
    initialRank: 5,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.setFaction(badKey).ok, false);
    assert.equal(rt.adjustPoints(10, badKey).ok, false);
    assert.equal(rt.requisitionItem(badKey).ok, false);
    assert.equal(rt.deployPetQuota(badKey).ok, false);
    assert.equal(rt.releasePetQuota(badKey).ok, false);

    const poisonedObj = JSON.parse(`{"${badKey}":{"polluted":true},"itemId":"imp_mine_df"}`);
    assert.equal(rt.requisitionItem(poisonedObj).ok, false);
    const poisonedStanding = JSON.parse(`{"${badKey}":1,"standing":500}`);
    assert.equal(rt.setStandingDiscount(poisonedStanding).ok, false);
    const poisonedQuota = JSON.parse(`{"${badKey}":1,"kind":"pet","slots":1}`);
    assert.equal(rt.deployPetQuota(poisonedQuota).ok, false);
  }

  // Non-finite and fractional numbers rejected
  for (const badNum of [NaN, Infinity, -Infinity, 1.5, '100', null, undefined]) {
    assert.equal(rt.adjustPoints(badNum).ok, false);
    assert.equal(rt.setRank(badNum).ok, false);
  }
  assert.equal(rt.setStandingDiscount(NaN).ok, false);
  assert.equal(rt.setStandingDiscount(-10).ok, false);
  assert.equal(rt.setStandingDiscount(12.5).ok, false);
  assert.equal(rt.requisitionItem('imp_mine_df', { quantity: 1.5 }).ok, false);
  assert.equal(rt.requisitionItem('imp_mine_df', { quantity: 0 }).ok, false);
  assert.equal(rt.applyDecayTick(Infinity).ok, false);
  assert.equal(rt.applyDecayTick(0).ok, false);

  // Confirm Object.prototype was not polluted
  assert.equal(({}).polluted, undefined);
});

test('mock-DOM mount, 3 tabs, interactive actions, XSS safety, and idempotent destroy', () => {
  const dom = createMockDom();
  const container = dom.document.createElement('div');
  const rt = createFactionPerkRequisitionsRuntime({
    initialFaction: 'rebel',
    initialRank: 6,
    initialPoints: 5_000,
    initialStanding: 2_000,
  });

  const panel = mountFactionPerkRequisitionsPanel(container, rt, { document: dom.document });
  assert.equal(panel.el.dataset.parityFeature, 'faction-perk-requisitions');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'faction-perk-requisitions');
  assert.equal(container.children.length, 1);

  const tabs = dom.findByRole(panel.el, 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Requisition Catalog', 'Active Quotas', 'FP Ledger'],
  );

  // Requisition Rebel Commando NPC Contract from catalog tab
  const commandoBtn = dom
    .findByRole(panel.el, 'btn-requisition')
    .find((btn) => btn.dataset.itemId === 'reb_pet_commando');
  assert.ok(commandoBtn);
  commandoBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().quota.petUsed, 1);

  // Switch to Active Quotas tab, test XSS label via textContent, deploy & release
  tabs.find((t) => t.dataset.tab === 'quotas').dispatchEvent('click');
  const xssLabel = '<img src=x onerror=alert(1)><b>Squad</b>';
  dom.findByRole(panel.el, 'input-quota-label')[0].value = xssLabel;
  dom.findByRole(panel.el, 'btn-deploy-pet')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().quota.petUsed, 2);

  // Zero injected HTML element nodes
  assert.equal(
    dom.findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT' || n.tagName === 'B').length,
    0,
  );
  assert.ok(dom.collectText(panel.el).includes(xssLabel));

  // Release first quota entry
  dom.findByRole(panel.el, 'btn-release-quota')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().quota.petUsed, 1);

  // Switch to FP Ledger tab, adjust FP & apply decay tick
  tabs.find((t) => t.dataset.tab === 'ledger').dispatchEvent('click');
  assert.equal(dom.findByRole(panel.el, 'conservation-badge')[0].textContent, 'Balanced');
  dom.findByRole(panel.el, 'input-fp-delta')[0].value = '250';
  dom.findByRole(panel.el, 'input-fp-reason')[0].value = 'UI Bonus';
  dom.findByRole(panel.el, 'btn-adjust-fp')[0].dispatchEvent('click');
  dom.findByRole(panel.el, 'btn-decay-tick')[0].dispatchEvent('click');
  assert.ok(dom.findByRole(panel.el, 'ledger-row').length >= 4);

  // Idempotent destroy cleans up container and listeners
  panel.destroy();
  panel.destroy();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
  assert.equal(dom.countListeners(panel.el), 0);
});

test('static purity and branding checks across all 3 files', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-faction-perk-requisitions.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-faction-perk-requisitions.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-faction-perk-requisitions.test.js'), 'utf8');

  const nodeImportRe = new RegExp(`from\\s+['"]${'node'}:`, 'i');
  const bufferRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const dateNowRe = new RegExp(`\\bDate\\.${'now'}\\s*\\(`);
  const mathRandomRe = new RegExp(`\\bMath\\.${'ran' + 'dom'}\\s*\\(`);
  const unsafeSinkRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document\\.' + 'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'}\\s*\\()`,
  );
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const brandBanRe = new RegExp(`\\b(?:${'leg' + 'ends'}|${'led' + 'gend'})\\b`, 'i');

  assert.equal(nodeImportRe.test(libSrc), false, 'lib must not import node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public must not import node:*');
  assert.equal(bufferRe.test(libSrc), false, 'lib must not mention bare binary global');
  assert.equal(bufferRe.test(uiSrc), false, 'public must not mention bare binary global');
  assert.equal(bufferRe.test(testSrc), false, 'test must not mention bare binary global');
  assert.equal(dateNowRe.test(libSrc), false, 'lib must not call wall-clock fallback');
  assert.equal(dateNowRe.test(uiSrc), false, 'public must not call wall-clock fallback');
  assert.equal(mathRandomRe.test(libSrc), false, 'lib must not use non-deterministic RNG');
  assert.equal(mathRandomRe.test(uiSrc), false, 'public must not use non-deterministic RNG');
  assert.equal(mathRandomRe.test(testSrc), false, 'test must not use non-deterministic RNG');
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public must not contain unsafe DOM sinks');
  assert.equal(hostPathRe.test(libSrc), false, 'lib must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'public must not contain host paths');
  assert.equal(hostPathRe.test(testSrc), false, 'test must not contain host paths');
  assert.equal(brandBanRe.test(libSrc), false, 'lib must not contain banned brand text');
  assert.equal(brandBanRe.test(uiSrc), false, 'public must not contain banned brand text');
  assert.equal(brandBanRe.test(testSrc), false, 'test must not contain banned brand text');
  assert.ok(FACTION_PERK_LIMITS.maxPoints === 25_000);
});

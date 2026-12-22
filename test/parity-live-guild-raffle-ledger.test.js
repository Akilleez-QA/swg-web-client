import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GUILD_RAFFLE_LIMITS,
  GUILD_RAFFLE_STATUSES,
  GUILD_RAFFLE_TABS,
  createGuildRaffleLedgerRuntime,
} from '../lib/parity/live-guild-raffle-ledger.js';
import { mountGuildRaffleLedgerPanel } from '../public/parity-guild-raffle-ledger.js';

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
      this.selected = false;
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
  assert.equal(Object.isFrozen(value), true, `Expected object to be frozen: ${JSON.stringify(Object.keys(value))}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('exports, index wiring, GuildRosterModel integration, and frozen snapshots', () => {
  assert.ok(GUILD_RAFFLE_LIMITS.maxRaffles >= 1);
  assert.deepEqual(GUILD_RAFFLE_STATUSES, ['open', 'drawn', 'paid_out', 'cancelled', 'expired']);
  assert.deepEqual(GUILD_RAFFLE_TABS, ['active', 'tickets', 'ledger']);

  let now = 1_000;
  const rt = createGuildRaffleLedgerRuntime({
    nowMs: () => now,
    guildName: 'Mos Eisley Traders',
    requireRosterMember: true,
    members: [
      { key: 'officer_1', name: 'Kira', rank: 10 },
      { key: 'alice', name: 'Alice', rank: 1 },
    ],
  });

  const snap0 = rt.getSnapshot();
  assert.equal(snap0.modelIndexed, true);
  assert.equal(snap0.guildName, 'Mos Eisley Traders');
  assert.equal(snap0.rosterCount, 2);
  assertDeepFrozen(snap0);

  // Outsider rejected when requireRosterMember is true
  const badHost = rt.createRaffle({
    id: 'r_bad',
    hostId: 'stranger',
    title: 'Blocked',
    ticketPrice: 100,
    ticketCap: 5,
  });
  assert.equal(badHost.ok, false);
  assert.equal(badHost.code, 'host_not_in_roster');

  const created = rt.createRaffle({
    id: 'r_member',
    hostId: 'officer_1',
    title: 'Member Pot',
    ticketPrice: 100,
    ticketCap: 5,
  });
  assert.equal(created.ok, true);

  const badBuyer = rt.buyTickets('r_member', 'stranger', 1);
  assert.equal(badBuyer.ok, false);
  assert.equal(badBuyer.code, 'buyer_not_in_roster');

  const goodBuyer = rt.buyTickets('r_member', 'alice', 2);
  assert.equal(goodBuyer.ok, true);
  assertDeepFrozen(rt.getSnapshot());
});

test('pot conservation holds across odd guild cuts, large pots, payouts, and refunds', () => {
  let now = 5_000;
  const rt = createGuildRaffleLedgerRuntime({ nowMs: () => now });

  // Odd basis points: 333 bps (3.33%)
  const c1 = rt.createRaffle({
    id: 'r_odd',
    title: 'Odd Split Raffle',
    ticketPrice: 1_001,
    ticketCap: 10,
    perPlayerLimit: 10,
    guildCutBps: 333,
    durationMs: 60_000,
  });
  assert.equal(c1.ok, true);
  assert.equal(rt.buyTickets('r_odd', 'p1', 3).ok, true);
  assert.equal(rt.buyTickets('r_odd', 'p2', 4).ok, true);

  let r1 = rt.getSnapshot().raffles.find((r) => r.id === 'r_odd');
  assert.equal(r1.totalPot, 7_007);
  assert.equal(r1.guildCut, Math.floor((7_007 * 333) / 10_000));
  assert.equal(r1.prizePool + r1.guildCut, r1.totalPot);
  assert.equal(r1.potConserved, true);

  // Draw & payout
  const drawn = rt.drawWinner('r_odd', 'conservation-seed-1');
  assert.equal(drawn.ok, true);
  const paid = rt.recordPayout('r_odd');
  assert.equal(paid.ok, true);
  assert.equal(paid.prizePool + paid.guildCut, 7_007);

  // Second payout rejected
  const doublePay = rt.recordPayout('r_odd');
  assert.equal(doublePay.ok, false);
  assert.equal(doublePay.code, 'invalid_status');

  // Cancelled raffle conserves 100% into refunds
  rt.createRaffle({
    id: 'r_cancel',
    title: 'Cancel Me',
    ticketPrice: 250,
    ticketCap: 10,
    perPlayerLimit: 10,
    guildCutBps: 1234,
  });
  rt.buyTickets('r_cancel', 'p1', 2);
  rt.buyTickets('r_cancel', 'p3', 3);
  const cancelled = rt.cancelRaffle('r_cancel');
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.refundedTotal, 1_250);

  // Large pot split (BigInt-exact, no precision loss)
  rt.createRaffle({
    id: 'r_big',
    title: 'High Roller',
    ticketPrice: 100_000_000,
    ticketCap: 500,
    perPlayerLimit: 500,
    guildCutBps: 777,
  });
  rt.buyTickets('r_big', 'whale', 100);
  const big = rt.getSnapshot().raffles.find((r) => r.id === 'r_big');
  assert.equal(big.totalPot, 10_000_000_000);
  assert.equal(big.guildCut, 777_000_000);
  assert.equal(big.prizePool, 9_223_000_000);
  assert.equal(big.potConserved, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.treasury.conserved, true);
  assert.equal(
    snap.treasury.escrowedPot + snap.treasury.prizesPaidOut + snap.treasury.guildCutCollected + snap.treasury.refundsIssued,
    snap.treasury.grossCollected,
  );
  assert.equal(snap.treasury.grossCollected, 7_007 + 1_250 + 10_000_000_000);
  assert.equal(snap.treasury.refundsIssued, 1_250);
  assert.equal(snap.treasury.prizesPaidOut + snap.treasury.guildCutCollected, 7_007);

  // Payout & guild_cut ledger entries sum to totalPot for r_odd
  const oddEntries = snap.ledger.filter((e) => e.raffleId === 'r_odd' && (e.type === 'payout' || e.type === 'guild_cut'));
  assert.equal(oddEntries.reduce((sum, e) => sum + e.amount, 0), 7_007);

  // Verify payout rejected before draw
  const earlyPay = rt.recordPayout('r_big');
  assert.equal(earlyPay.ok, false);
  assert.equal(earlyPay.code, 'invalid_status');
});

test('ticket cap and per-player limits are strictly enforced without mutating state', () => {
  let now = 10_000;
  const rt = createGuildRaffleLedgerRuntime({ nowMs: () => now });
  rt.createRaffle({
    id: 'r_caps',
    title: 'Capped Drawing',
    ticketPrice: 500,
    ticketCap: 5,
    perPlayerLimit: 2,
  });

  assert.equal(rt.buyTickets('r_caps', 'u1', 2).ok, true);
  const overPlayer = rt.buyTickets('r_caps', 'u1', 1);
  assert.equal(overPlayer.ok, false);
  assert.equal(overPlayer.code, 'player_limit_exceeded');

  assert.equal(rt.buyTickets('r_caps', 'u2', 2).ok, true);
  const overCap = rt.buyTickets('r_caps', 'u3', 2);
  assert.equal(overCap.ok, false);
  assert.equal(overCap.code, 'ticket_cap_exceeded');

  assert.equal(rt.buyTickets('r_caps', 'u3', 1).ok, true);
  const full = rt.buyTickets('r_caps', 'u4', 1);
  assert.equal(full.ok, false);
  assert.equal(full.code, 'ticket_cap_exceeded');

  const raffle = rt.getSnapshot().raffles[0];
  assert.equal(raffle.ticketsSold, 5);
  assert.equal(raffle.ticketsRemaining, 0);
  assert.equal(raffle.totalPot, 2_500);
});

test('deterministic FNV-1a/Mulberry32 winner draw produces identical outcomes across runtimes', () => {
  function runScenario(seed) {
    let now = 42_000;
    const rt = createGuildRaffleLedgerRuntime({ nowMs: () => now });
    rt.createRaffle({
      id: 'det_1',
      title: 'Deterministic Event',
      ticketPrice: 100,
      ticketCap: 20,
      perPlayerLimit: 5,
      guildCutPct: 10,
      durationMs: 120_000,
    });
    rt.buyTickets('det_1', 'alpha', 3);
    rt.buyTickets('det_1', 'bravo', 4);
    rt.buyTickets('det_1', 'charlie', 5);
    rt.buyTickets('det_1', 'delta', 2);
    return rt.drawWinner('det_1', seed);
  }

  const a1 = runScenario('galaxy-cup-2026');
  const a2 = runScenario('galaxy-cup-2026');
  assert.equal(a1.ok, true);
  assert.equal(a2.ok, true);
  assert.equal(a1.winnerId, a2.winnerId);
  assert.equal(a1.winningTicketNumber, a2.winningTicketNumber);
  assert.equal(a1.seedHash, a2.seedHash);
  assert.equal(a1.drawRoll, a2.drawRoll);

  // Implicit seed (undefined) is also deterministic given same clock & state
  const u1 = runScenario(undefined);
  const u2 = runScenario(undefined);
  assert.equal(u1.winnerId, u2.winnerId);
  assert.equal(u1.drawRoll, u2.drawRoll);

  // Numeric zero seed is accepted
  const z1 = runScenario(0);
  assert.equal(z1.ok, true);
  assert.equal(typeof z1.seedHash, 'number');

  // Empty raffle cannot be drawn; double draw rejected
  const rtEmpty = createGuildRaffleLedgerRuntime({ nowMs: () => 1_000 });
  rtEmpty.createRaffle({ id: 'empty_r', title: 'No Buyers', ticketPrice: 50, ticketCap: 10 });
  const noBuy = rtEmpty.drawWinner('empty_r', 's1');
  assert.equal(noBuy.ok, false);
  assert.equal(noBuy.code, 'no_tickets_sold');

  rtEmpty.buyTickets('empty_r', 'solo', 1);
  assert.equal(rtEmpty.drawWinner('empty_r', 's1').ok, true);
  const doubleDraw = rtEmpty.drawWinner('empty_r', 's2');
  assert.equal(doubleDraw.ok, false);
  assert.equal(doubleDraw.code, 'invalid_status');
});

test('cancel refunds and injectable clock expiry record exact refund ledger entries', () => {
  let now = 1_000;
  const rt = createGuildRaffleLedgerRuntime({ nowMs: () => now });

  rt.createRaffle({
    id: 'r_exp',
    title: 'Expiring Pot',
    ticketPrice: 400,
    ticketCap: 10,
    perPlayerLimit: 5,
    durationMs: 10_000,
  });
  rt.buyTickets('r_exp', 'bob', 2);
  rt.buyTickets('r_exp', 'cara', 3);

  // Not yet expired
  const t1 = rt.tick(10_999);
  assert.equal(t1.ok, true);
  assert.equal(t1.changed, false);
  assert.deepEqual(t1.expiredIds, []);

  // Expire at exact deadline
  now = 11_000;
  const t2 = rt.tick(now);
  assert.equal(t2.ok, true);
  assert.equal(t2.changed, true);
  assert.deepEqual(t2.expiredIds, ['r_exp']);

  const snap = rt.getSnapshot();
  const expRaffle = snap.raffles[0];
  assert.equal(expRaffle.status, 'expired');
  assert.equal(expRaffle.refundedTotal, 2_000);
  assert.equal(expRaffle.guildCut, 0);
  assert.equal(expRaffle.prizePool, 0);
  assert.deepEqual(expRaffle.refunds, [
    { buyerId: 'bob', ticketCount: 2, amount: 800 },
    { buyerId: 'cara', ticketCount: 3, amount: 1_200 },
  ]);

  const refundEntries = snap.ledger.filter((e) => e.type === 'refund' && e.raffleId === 'r_exp');
  assert.equal(refundEntries.length, 2);
  assert.equal(refundEntries.reduce((sum, e) => sum + e.amount, 0), 2_000);
  assert.equal(snap.treasury.escrowedPot, 0);
  assert.equal(snap.treasury.refundsIssued, 2_000);
  assert.equal(snap.treasury.conserved, true);

  // Actions on expired raffle rejected
  assert.equal(rt.buyTickets('r_exp', 'dan', 1).code, 'invalid_status');
  assert.equal(rt.drawWinner('r_exp', 's').code, 'invalid_status');
  assert.equal(rt.cancelRaffle('r_exp').code, 'invalid_status');
  assert.equal(rt.recordPayout('r_exp').code, 'invalid_status');

  // Invalid tick timestamps rejected
  assert.equal(rt.tick(NaN).code, 'invalid_timestamp');
  assert.equal(rt.tick(Infinity).code, 'invalid_timestamp');
  assert.equal(rt.tick(-5).code, 'invalid_timestamp');
});

test('prototype-key, non-finite, bounded cap, and reset guards hold', () => {
  let now = 2_000;
  const rt = createGuildRaffleLedgerRuntime({
    nowMs: () => now,
    maxRaffles: 2,
    maxLedgerEntries: 16,
  });

  // Forbidden keys
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.createRaffle({ id: bad, title: 'Bad', ticketPrice: 10, ticketCap: 5 }).ok, false);
    assert.equal(rt.createRaffle({ id: 'ok_1', hostId: bad, title: 'Bad', ticketPrice: 10, ticketCap: 5 }).ok, false);
  }
  const polluted = JSON.parse('{"__proto__":{"polluted":true},"title":"X","ticketPrice":10,"ticketCap":5}');
  assert.equal(rt.createRaffle(polluted).ok, false);
  assert.equal(({}).polluted, undefined);

  // Non-finite & invalid numbers
  assert.equal(rt.createRaffle({ title: 'NaN', ticketPrice: NaN, ticketCap: 5 }).code, 'invalid_price');
  assert.equal(rt.createRaffle({ title: 'Inf', ticketPrice: Infinity, ticketCap: 5 }).code, 'invalid_price');
  assert.equal(rt.createRaffle({ title: 'Zero', ticketPrice: 0, ticketCap: 5 }).code, 'invalid_price');
  assert.equal(rt.createRaffle({ title: 'Float', ticketPrice: 10.5, ticketCap: 5 }).code, 'invalid_price');
  assert.equal(rt.createRaffle({ title: 'BadCut', ticketPrice: 10, ticketCap: 5, guildCutBps: 9000 }).code, 'invalid_guild_cut');
  assert.equal(rt.createRaffle({ title: 'BadCutNaN', ticketPrice: 10, ticketCap: 5, guildCutPct: NaN }).code, 'invalid_guild_cut');
  assert.equal(rt.createRaffle({ title: 'BadDur', ticketPrice: 10, ticketCap: 5, durationMs: -1 }).code, 'invalid_duration');

  assert.equal(rt.createRaffle({ id: 'r1', title: 'R1', ticketPrice: 10, ticketCap: 50, perPlayerLimit: 50 }).ok, true);
  assert.equal(rt.createRaffle({ id: 'r2', title: 'R2', ticketPrice: 10, ticketCap: 10 }).ok, true);
  assert.equal(rt.createRaffle({ id: 'r3', title: 'R3', ticketPrice: 10, ticketCap: 10 }).code, 'raffle_cap_reached');

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.buyTickets('r1', badKey, 1).code, 'forbidden_key');
    assert.equal(rt.buyTickets(badKey, 'u1', 1).code, 'forbidden_key');
    assert.equal(rt.drawWinner('r1', badKey).code, 'forbidden_key');
    assert.equal(rt.cancelRaffle(badKey).code, 'forbidden_key');
    assert.equal(rt.recordPayout(badKey).code, 'forbidden_key');
  }
  assert.equal(rt.buyTickets('r1', 'u1', NaN).code, 'invalid_count');
  assert.equal(rt.buyTickets('r1', 'u1', Infinity).code, 'invalid_count');
  assert.equal(rt.buyTickets('r1', 'u1', 1.5).code, 'invalid_count');
  assert.equal(rt.drawWinner('r1', NaN).code, 'invalid_seed');
  assert.equal(rt.drawWinner('r1', Infinity).code, 'invalid_seed');
  assert.equal(rt.drawWinner('r1', {}).code, 'invalid_seed');

  // Trigger FIFO ledger truncation while preserving exact treasury totals
  for (let i = 0; i < 20; i += 1) {
    assert.equal(rt.buyTickets('r1', `u${i}`, 1).ok, true);
  }
  const truncSnap = rt.getSnapshot();
  assert.equal(truncSnap.ledger.length, 16);
  assert.equal(truncSnap.ledgerTruncated, true);
  assert.equal(truncSnap.totalLedgerCount, 20);
  assert.equal(truncSnap.treasury.grossCollected, 200);
  assert.equal(truncSnap.treasury.conserved, true);

  // Invalid subscriber rejected
  assert.throws(() => rt.subscribe('not-a-fn'), TypeError);

  // Reset clears everything cleanly
  assert.equal(rt.reset().ok, true);
  const afterReset = rt.getSnapshot();
  assert.equal(afterReset.counts.total, 0);
  assert.equal(afterReset.ledger.length, 0);
  assert.equal(afterReset.treasury.grossCollected, 0);
  assert.equal(afterReset.treasury.conserved, true);
});

test('panel mounts pure DOM with 3 tabs, neutralizes XSS, handles interactions, and destroys idempotently', () => {
  let now = 50_000;
  const xssTitle = '<img src=x onerror=alert(1)>';
  const xssPrize = '<script>evil()</script>';
  const rt = createGuildRaffleLedgerRuntime({
    nowMs: () => now,
    guildName: '<b>Guild</b>',
  });

  const dom = createMockDom();
  const container = dom.document.createElement('div');
  const panel = mountGuildRaffleLedgerPanel(container, rt, { document: dom.document });

  assert.equal(panel.el.dataset.parityFeature, 'guild-raffle-ledger');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'guild-raffle-ledger');
  assert.equal(container.children.length, 1);

  const tabs = dom.findByRole(panel.el, 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Active Raffles', 'Buy Tickets', 'Payout Ledger']);

  // Create raffle via UI with XSS payload
  dom.findByRole(panel.el, 'input-create-title')[0].value = xssTitle;
  dom.findByRole(panel.el, 'input-create-prize')[0].value = xssPrize;
  dom.findByRole(panel.el, 'input-create-price')[0].value = '500';
  dom.findByRole(panel.el, 'input-create-cap')[0].value = '10';
  dom.findByRole(panel.el, 'input-create-limit')[0].value = '5';
  dom.findByRole(panel.el, 'input-create-cut-pct')[0].value = '10';
  dom.findByRole(panel.el, 'btn-create-raffle')[0].dispatchEvent('click');

  const createdRaffle = rt.getSnapshot().raffles[0];
  assert.ok(createdRaffle);

  // Zero injected HTML nodes
  assert.equal(dom.findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT' || n.tagName === 'B').length, 0);
  const fullText = dom.collectText(panel.el);
  assert.ok(fullText.includes(xssTitle));
  assert.ok(fullText.includes(xssPrize));
  assert.ok(fullText.includes('<b>Guild</b>'));

  // Switch to Buy Tickets tab and purchase
  tabs.find((t) => t.dataset.tab === 'tickets').dispatchEvent('click');
  dom.findByRole(panel.el, 'input-buyer-id')[0].value = 'pilot_1';
  dom.findByRole(panel.el, 'input-ticket-count')[0].value = '3';
  dom.findByRole(panel.el, 'btn-buy-tickets')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().raffles[0].ticketsSold, 3);
  assert.equal(rt.getSnapshot().treasury.escrowedPot, 1_500);

  // Switch back to Active Raffles, draw with deterministic seed, and record payout
  tabs.find((t) => t.dataset.tab === 'active').dispatchEvent('click');
  dom.findByRole(panel.el, 'input-draw-seed')[0].value = 'ui-seed';
  dom.findByRole(panel.el, 'btn-draw')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().raffles[0].status, 'drawn');

  dom.findByRole(panel.el, 'btn-payout')[0].dispatchEvent('click');
  assert.equal(rt.getSnapshot().raffles[0].status, 'paid_out');
  assert.equal(rt.getSnapshot().treasury.prizesPaidOut, 1_350);
  assert.equal(rt.getSnapshot().treasury.guildCutCollected, 150);

  // Switch to Payout Ledger tab and verify entries & conservation badge
  tabs.find((t) => t.dataset.tab === 'ledger').dispatchEvent('click');
  const rows = dom.findByRole(panel.el, 'ledger-row');
  assert.equal(rows.length, 4); // ticket_purchase, draw, payout, guild_cut
  assert.equal(dom.findByRole(panel.el, 'conservation-badge')[0].textContent, 'Balanced');

  // Idempotent destroy removes element & clears listeners
  panel.destroy();
  panel.destroy();
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
  assert.equal(dom.countListeners(panel.el), 0);
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero Math.random, zero forbidden brand text', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-guild-raffle-ledger.js');
  const uiPath = join(REPO_ROOT, 'public/parity-guild-raffle-ledger.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-guild-raffle-ledger.test.js');

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const nodeImportRe = new RegExp(`from\\s+['"]${'node'}:`, 'i');
  const bufferRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const unsafeSinkRe = new RegExp(
    `\\b(?:${'inner' + 'HTML'}|${'outer' + 'HTML'}|${'insertAdjacent' + 'HTML'}|${'document\\.' + 'write'}|${'ev' + 'al'}\\s*\\(|new\\s+${'Func' + 'tion'}\\s*\\()`,
  );
  const mathRandomRe = new RegExp(`\\bMath\\.${'ran' + 'dom'}\\s*\\(`);
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const brandBanRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');

  assert.equal(nodeImportRe.test(libSrc), false, 'lib must not import node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'public must not import node:*');
  assert.equal(bufferRe.test(libSrc), false, 'lib must not reference global Buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'public must not reference global Buffer');
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public must not contain unsafe DOM sinks');
  assert.equal(mathRandomRe.test(libSrc), false, 'lib must not use non-deterministic RNG');
  assert.equal(mathRandomRe.test(uiSrc), false, 'public must not use non-deterministic RNG');
  assert.equal(mathRandomRe.test(testSrc), false, 'test must not use non-deterministic RNG');
  assert.equal(hostPathRe.test(libSrc), false, 'lib must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'public must not contain host paths');
  assert.equal(hostPathRe.test(testSrc), false, 'test must not contain host paths');
  assert.equal(brandBanRe.test(libSrc), false, 'lib must not contain banned brand text');
  assert.equal(brandBanRe.test(uiSrc), false, 'public must not contain banned brand text');
  assert.equal(brandBanRe.test(testSrc), false, 'test must not contain banned brand text');
});

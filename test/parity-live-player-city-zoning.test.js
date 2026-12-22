import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLAYER_CITY_BUIO_SCHEMA_READY,
  PLAYER_CITY_LIMITS,
  PLAYER_CITY_PERMISSIONS,
  PLAYER_CITY_RANKS,
  PLAYER_CITY_SPECIALIZATIONS,
  PLAYER_CITY_TAX_LIMITS,
  createPlayerCityZoningRuntime,
} from '../lib/parity/live-player-city-zoning.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { SWG_GUILD_PERMISSIONS } from '../lib/parity/ui-mediators-wave2.js';
import { mountPlayerCityZoningPanel } from '../public/parity-player-city-zoning.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function assertDeepFrozen(value, path = 'root') {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`);
  }
}

function addCitizens(rt, count, prefix = 'cit') {
  for (let i = 1; i <= count; i += 1) {
    const res = rt.upsertCitizen({ id: `${prefix}_${i}`, name: `Citizen ${i}` });
    assert.equal(res.ok, true);
  }
}

function createMockElement(tagName, ownerDocument) {
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: tagName.toUpperCase(),
    className: '',
    type: '',
    value: '',
    checked: false,
    hidden: false,
    textContent: '',
    dataset: {},
    parentNode: null,
    childNodes: [],
    ownerDocument,
    get firstChild() {
      return this.childNodes[0] ?? null;
    },
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    removeEventListener(event, fn) {
      const list = listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event) ?? [])];
      for (const fn of list) fn({ type: event, target: this });
    },
    listenerCount(event) {
      return listeners.get(event)?.length ?? 0;
    },
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.childNodes) {
        child.findAll(pred, out);
      }
      return out;
    },
    findOne(pred) {
      return this.findAll(pred)[0] ?? null;
    },
  };
  return node;
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return createMockElement(tag, doc);
    },
  };
  return doc;
}

test('runtime wires parity BUIO schema, guild permissions, and index coverage', () => {
  assert.equal(PLAYER_CITY_BUIO_SCHEMA_READY, true);
  assert.equal(PLAYER_CITY_PERMISSIONS.GRANT_ZONING, SWG_GUILD_PERMISSIONS.SPONSOR);
  assert.equal(PLAYER_CITY_PERMISSIONS.MILITIA, SWG_GUILD_PERMISSIONS.RANK);
  assert.equal(PLAYER_CITY_RANKS.length, 5);
  assert.equal(PLAYER_CITY_LIMITS.defaultElectionCycleMs, 7 * 24 * 60 * 60 * 1000);
  assert.equal(PLAYER_CITY_SPECIALIZATIONS.includes('manufacturing_center'), true);

  const rt = createPlayerCityZoningRuntime({ cityName: 'Mos Aegis', planet: 'tatooine', nowMs: 1000 });
  const snap = rt.getSnapshot();
  assert.equal(snap.parity.buioTag, OBJECT_TAGS.BUIO);
  assert.equal(snap.parity.buioSchemaReady, true);
  assert.equal(snap.parity.buioRegisteredInIndex, true);
  assert.ok(snap.parity.objectTagsCount >= 17);
  assert.ok(snap.parity.wireMessageCount >= 250);
  assertDeepFrozen(snap);
});

test('rank thresholds 1..5, radius, zoning rights, and specialization downgrade', () => {
  const rt = createPlayerCityZoningRuntime({ nowMs: 5000 });

  addCitizens(rt, 9);
  let snap = rt.getSnapshot();
  assert.equal(snap.city.rank, 1);
  assert.equal(snap.city.rankLabel, 'Outpost');
  assert.equal(snap.city.radius, 150);
  assert.equal(snap.city.belowMinCitizens, true);
  assert.equal(snap.city.nextRankCitizens, 15);
  assert.equal(rt.toggleZoning(true).code, 'rank_too_low');
  assert.equal(rt.setSpecialization('manufacturing_center').code, 'rank_too_low');

  // Reach rank 1 threshold (10)
  rt.upsertCitizen({ id: 'cit_10', name: 'Citizen 10' });
  assert.equal(rt.getSnapshot().city.belowMinCitizens, false);
  assert.equal(rt.getSnapshot().city.rank, 1);

  // Rank 2: Village (15 citizens, radius 200, zoning unlocked)
  for (let i = 11; i <= 15; i += 1) rt.upsertCitizen({ id: `cit_${i}`, name: `Citizen ${i}` });
  snap = rt.getSnapshot();
  assert.equal(snap.city.rank, 2);
  assert.equal(snap.city.rankLabel, 'Village');
  assert.equal(snap.city.radius, 200);
  assert.equal(rt.toggleZoning(true).ok, true);
  assert.equal(rt.getSnapshot().city.zoningEnabled, true);
  assert.equal(rt.setSpecialization('research_center').code, 'rank_too_low');

  // Rank 3: Township (20 citizens, radius 300, specialization unlocked)
  for (let i = 16; i <= 20; i += 1) rt.upsertCitizen({ id: `cit_${i}`, name: `Citizen ${i}` });
  snap = rt.getSnapshot();
  assert.equal(snap.city.rank, 3);
  assert.equal(snap.city.rankLabel, 'Township');
  assert.equal(snap.city.radius, 300);
  assert.equal(rt.setSpecialization('research_center').ok, true);
  assert.equal(rt.getSnapshot().city.specialization, 'research_center');

  // Rank 4: City (30 citizens, radius 400)
  for (let i = 21; i <= 30; i += 1) rt.upsertCitizen({ id: `cit_${i}`, name: `Citizen ${i}` });
  snap = rt.getSnapshot();
  assert.equal(snap.city.rank, 4);
  assert.equal(snap.city.rankLabel, 'City');
  assert.equal(snap.city.radius, 400);

  // Rank 5: Metropolis (40 citizens, radius 450)
  for (let i = 31; i <= 40; i += 1) rt.upsertCitizen({ id: `cit_${i}`, name: `Citizen ${i}` });
  snap = rt.getSnapshot();
  assert.equal(snap.city.rank, 5);
  assert.equal(snap.city.rankLabel, 'Metropolis');
  assert.equal(snap.city.radius, 450);
  assert.equal(snap.city.nextRankCitizens, null);

  // Downgrade below rank 3 resets specialization; below rank 2 disables zoning
  for (let i = 40; i >= 15; i -= 1) rt.removeCitizen(`cit_${i}`);
  snap = rt.getSnapshot();
  assert.equal(snap.city.rank, 1);
  assert.equal(snap.city.specialization, 'none');
  assert.equal(snap.city.zoningEnabled, false);
});

test('tax rate clamping and non-finite rejection without partial mutation', () => {
  const rt = createPlayerCityZoningRuntime({ nowMs: 0 });
  const res = rt.setTaxRates({ property: 999, sales: -5, income: 5000, travel: 250000 });
  assert.equal(res.ok, true);
  assert.deepEqual(rt.getSnapshot().taxes, {
    property: PLAYER_CITY_TAX_LIMITS.property.max,
    sales: PLAYER_CITY_TAX_LIMITS.sales.min,
    income: PLAYER_CITY_TAX_LIMITS.income.max,
    travel: PLAYER_CITY_TAX_LIMITS.travel.max,
  });

  // Non-finite field rejects atomically
  assert.equal(rt.setTaxRates({ property: 10, sales: Number.NaN }).code, 'invalid_tax_value');
  assert.equal(rt.setTaxRates({ income: Number.POSITIVE_INFINITY }).code, 'invalid_tax_value');
  assert.equal(rt.setTaxRates({ travel: Number.NEGATIVE_INFINITY }).code, 'invalid_tax_value');
  assert.equal(rt.getSnapshot().taxes.property, PLAYER_CITY_TAX_LIMITS.property.max);
  assert.equal(rt.getSnapshot().taxes.sales, PLAYER_CITY_TAX_LIMITS.sales.min);
});

test('election nomination, duplicate-vote guard, countdown, tie-break, and rollover', () => {
  const cycleMs = 10_000;
  const rt = createPlayerCityZoningRuntime({ nowMs: 1000, electionCycleMs: cycleMs });
  rt.upsertCitizen({ id: 'alice', name: 'Alice' });
  rt.upsertCitizen({ id: 'bob', name: 'Bob' });
  rt.upsertCitizen({ id: 'carol', name: 'Carol' });

  assert.equal(rt.nominateCandidate('stranger').code, 'not_citizen');
  assert.equal(rt.nominateCandidate('bob').ok, true);
  assert.equal(rt.nominateCandidate('alice').ok, true);
  assert.equal(rt.nominateCandidate('alice').alreadyNominated, true);

  assert.equal(rt.castVote('stranger', 'alice').code, 'voter_not_citizen');
  assert.equal(rt.castVote('carol', 'carol').code, 'candidate_not_nominated');

  assert.equal(rt.castVote('alice', 'bob').ok, true);
  assert.equal(rt.castVote('bob', 'bob').ok, true);
  assert.equal(rt.castVote('carol', 'alice').ok, true);
  // Duplicate-vote guard
  const dup = rt.castVote('alice', 'alice');
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'already_voted');

  let snap = rt.getSnapshot(6000);
  assert.equal(snap.election.remainingMs, 5000);
  assert.equal(snap.election.totalVotes, 3);
  assert.equal(snap.election.candidates[0].id, 'bob');
  assert.equal(snap.election.candidates[0].votes, 2);

  // Monotonic tick ignores past timestamp
  const rewind = rt.tick(500);
  assert.equal(rewind.ok, true);
  assert.equal(rewind.advanced, false);

  // Advance past end of cycle 1
  const finalized = rt.tick(11_000);
  assert.equal(finalized.ok, true);
  assert.equal(finalized.electionsFinalized, 1);
  assert.equal(finalized.winnerId, 'bob');

  snap = rt.getSnapshot();
  assert.equal(snap.city.mayorId, 'bob');
  assert.equal(snap.city.mayorName, 'Bob');
  assert.equal(snap.election.cycleNumber, 2);
  assert.equal(snap.election.totalVotes, 0);
  assert.equal(snap.election.candidates.length, 0);
  assert.equal(snap.election.lastResult.winnerId, 'bob');

  // Tie-break determinism (alice vs bob, 1 vote each -> alice wins ascending id)
  rt.nominateCandidate('bob');
  rt.nominateCandidate('alice');
  rt.castVote('alice', 'bob');
  rt.castVote('bob', 'alice');
  const tie = rt.tick(21_000);
  assert.equal(tie.winnerId, 'alice');
  assert.equal(rt.getSnapshot().city.mayorId, 'alice');

  // Multi-cycle jump
  const jump = rt.tick(55_000);
  assert.equal(jump.electionsFinalized, 3);
  assert.equal(rt.getSnapshot().election.cycleNumber, 6);
});

test('treasury ledger enforces non-negative bounds, caps, and FIFO eviction', () => {
  const rt = createPlayerCityZoningRuntime({
    nowMs: 100,
    initialTreasury: 500,
    maxLedgerEntries: 3,
    maxTreasury: 5000,
  });

  assert.equal(rt.adjustTreasury(-600, 'Overdraw').code, 'insufficient_funds');
  assert.equal(rt.adjustTreasury(0, 'Zero').code, 'zero_amount');
  assert.equal(rt.adjustTreasury(Number.NaN, 'NaN').code, 'invalid_amount');
  assert.equal(rt.adjustTreasury(Number.POSITIVE_INFINITY, 'Inf').code, 'invalid_amount');
  assert.equal(rt.adjustTreasury(5000, 'Over cap').code, 'treasury_cap');
  assert.equal(rt.getSnapshot().treasury.balance, 500);
  assert.equal(rt.getSnapshot().treasury.ledgerCount, 0);

  assert.equal(rt.adjustTreasury(1000, 'Deposit 1').ok, true);
  assert.equal(rt.adjustTreasury(-200, 'Upkeep 1').ok, true);
  assert.equal(rt.adjustTreasury(300, 'Tax 1').ok, true);
  assert.equal(rt.adjustTreasury(400, 'Tax 2').ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.treasury.balance, 2000);
  assert.equal(snap.treasury.ledgerCount, 3);
  assert.deepEqual(snap.treasury.ledger.map((e) => e.seq), [2, 3, 4]);
  assert.equal(snap.treasury.ledger[2].balanceAfter, 2000);
  assertDeepFrozen(snap);
});

test('prototype-key guards, subscriber isolation, and reset()', () => {
  const rt = createPlayerCityZoningRuntime({ cityName: 'Alpha', initialTreasury: 100 });
  const badKeys = ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'];
  for (const bad of badKeys) {
    assert.equal(rt.upsertCitizen({ id: bad, name: 'Bad' }).ok, false);
    assert.equal(rt.removeCitizen(bad).ok, false);
    assert.equal(rt.nominateCandidate(bad).ok, false);
    assert.equal(rt.castVote(bad, 'cit_1').ok, false);
    assert.equal(rt.castVote('cit_1', bad).ok, false);
  }
  const polluted = JSON.parse('{"__proto__":{"polluted":true},"name":"Safe"}');
  assert.equal(rt.setCityInfo(polluted).code, 'forbidden_key');
  assert.equal(({}).polluted, undefined);

  const received = [];
  const unsub = rt.subscribe((snap) => received.push(snap.city.citizenCount));
  rt.subscribe(() => {
    throw new Error('broken subscriber');
  });
  rt.upsertCitizen({ id: 'c1', name: 'One' });
  unsub();
  rt.upsertCitizen({ id: 'c2', name: 'Two' });
  assert.deepEqual(received, [1]);

  rt.reset();
  const snap = rt.getSnapshot();
  assert.equal(snap.city.name, 'Alpha');
  assert.equal(snap.city.citizenCount, 0);
  assert.equal(snap.treasury.balance, 100);
  assert.equal(snap.treasury.ledgerCount, 0);
});

test('UI panel mounts, switches tabs, handles interactions, resists XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createPlayerCityZoningRuntime({ cityName: 'Coral Bay', planet: 'naboo', nowMs: 1000 });
  addCitizens(rt, 20);
  const xssName = '<img src=x onerror=alert(1)>';
  rt.upsertCitizen({ id: 'xss_1', name: xssName, isMilitia: true });
  rt.nominateCandidate('xss_1');
  rt.adjustTreasury(5000, '<script>alert(2)</script>');

  const panel = mountPlayerCityZoningPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'player-city-zoning');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'player-city-zoning');

  const overviewTab = panel.el.findOne((n) => n.dataset.tabPanel === 'overview-taxes');
  const citizensTab = panel.el.findOne((n) => n.dataset.tabPanel === 'citizens-militia');
  const electionsTab = panel.el.findOne((n) => n.dataset.tabPanel === 'elections');
  const treasuryTab = panel.el.findOne((n) => n.dataset.tabPanel === 'treasury');

  assert.equal(overviewTab.hidden, false);
  assert.equal(citizensTab.hidden, true);
  assert.equal(electionsTab.hidden, true);
  assert.equal(treasuryTab.hidden, true);

  // Taxes, zoning, specialization interactions
  panel.el.findOne((n) => n.dataset.role === 'tax-input-property').value = '25';
  panel.el.findOne((n) => n.dataset.role === 'tax-input-sales').value = '10';
  panel.el.findOne((n) => n.dataset.role === 'tax-input-income').value = '500';
  panel.el.findOne((n) => n.dataset.role === 'tax-input-travel').value = '1500';
  panel.el.findOne((n) => n.dataset.role === 'apply-taxes').dispatchEvent('click');
  assert.deepEqual(rt.getSnapshot().taxes, { property: 25, sales: 10, income: 500, travel: 1500 });

  panel.el.findOne((n) => n.dataset.role === 'toggle-zoning').dispatchEvent('click');
  assert.equal(rt.getSnapshot().city.zoningEnabled, true);

  const specSelect = panel.el.findOne((n) => n.dataset.role === 'spec-select');
  specSelect.value = 'manufacturing_center';
  panel.el.findOne((n) => n.dataset.role === 'apply-spec').dispatchEvent('click');
  assert.equal(rt.getSnapshot().city.specialization, 'manufacturing_center');

  // Switch to Citizens & Militia tab and verify XSS textContent safety
  panel.el.findOne((n) => n.dataset.tab === 'citizens-militia').dispatchEvent('click');
  assert.equal(citizensTab.hidden, false);
  const xssLabel = panel.el.findOne(
    (n) => n.dataset.role === 'citizen-name' && n.textContent.includes(xssName),
  );
  assert.ok(xssLabel, 'XSS payload must render verbatim as textContent');

  // Elections tab voting
  panel.el.findOne((n) => n.dataset.tab === 'elections').dispatchEvent('click');
  assert.equal(electionsTab.hidden, false);
  panel.el.findOne((n) => n.dataset.role === 'voter-id-input').value = 'cit_1';
  const voteBtn = panel.el.findOne(
    (n) => n.dataset.role === 'cast-vote' && n.dataset.candidateId === 'xss_1',
  );
  voteBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().election.totalVotes, 1);

  // Treasury tab deposit/withdraw
  panel.el.findOne((n) => n.dataset.tab === 'treasury').dispatchEvent('click');
  assert.equal(treasuryTab.hidden, false);
  panel.el.findOne((n) => n.dataset.role === 'treasury-amount-input').value = '1200';
  panel.el.findOne((n) => n.dataset.role === 'treasury-reason-input').value = 'Bazaar levy';
  panel.el.findOne((n) => n.dataset.role === 'treasury-deposit').dispatchEvent('click');
  assert.equal(rt.getSnapshot().treasury.balance, 6200);
  const xssLedger = panel.el.findOne(
    (n) => n.dataset.ledgerSeq === '1' && n.textContent.includes('<script>alert(2)</script>'),
  );
  assert.ok(xssLedger, 'Ledger XSS payload must render verbatim as textContent');

  // Idempotent destroy
  const applyTaxesBtn = panel.el.findOne((n) => n.dataset.role === 'apply-taxes');
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.parentNode, null);
  assert.equal(applyTaxesBtn.listenerCount('click'), 0);
  panel.update(rt.getSnapshot());
});

test('static audit: zero unsafe sinks, zero node:* or Buffer deps, zero forbidden word, zero non-deterministic RNG', () => {
  const files = [
    'lib/parity/live-player-city-zoning.js',
    'public/parity-player-city-zoning.js',
    'test/parity-live-player-city-zoning.test.js',
  ];
  const forbiddenWordRe = new RegExp('leg' + 'ends', 'i');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const rngRe = new RegExp('\\bMath\\.' + 'random\\s*\\(');

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(forbiddenWordRe.test(src), false, `${rel} must not contain forbidden brand term`);
    assert.equal(hostPathRe.test(src), false, `${rel} must not contain host paths`);
    assert.equal(rngRe.test(src), false, `${rel} must not use non-deterministic RNG`);
  }

  for (const rel of files.slice(0, 2)) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    assert.equal(/['"]node:/.test(codeOnly), false, `${rel} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(codeOnly), false, `${rel} must not reference Buffer`);
  }

  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-player-city-zoning.js'), 'utf8');
  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(panelSrc), false, `public/parity-player-city-zoning.js matched unsafe sink ${re}`);
  }
});

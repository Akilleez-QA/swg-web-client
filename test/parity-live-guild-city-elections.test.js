import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  CITY_ELECTION_CYCLE_MS,
  CITY_ELECTION_LIMITS,
  CITY_ELECTION_PHASES,
  CITY_ELECTION_TIE_BREAK_ORDER,
  CITY_RANK_REQUIREMENTS,
  createGuildCityElectionsRuntime,
} from '../lib/parity/live-guild-city-elections.js';
import { mountGuildCityElectionsPanel } from '../public/parity-guild-city-elections.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');

function makeClock(startMs = 0) {
  let now = startMs;
  return {
    now: () => now,
    advance: (deltaMs) => {
      now += deltaMs;
      return now;
    },
    set: (nextMs) => {
      now = nextMs;
      return now;
    },
  };
}

function createMockDom() {
  class MockNode {
    constructor(tagName, ownerDocument) {
      this.tagName = String(tagName).toUpperCase();
      this.ownerDocument = ownerDocument;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.hidden = false;
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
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
      if (idx === -1) throw new Error('Child not found');
      this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }

    addEventListener(event, handler) {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event).add(handler);
    }

    removeEventListener(event, handler) {
      this.listeners.get(event)?.delete(handler);
    }

    dispatch(event) {
      const set = this.listeners.get(event);
      if (!set) return;
      for (const handler of [...set]) {
        handler({ type: event, target: this });
      }
    }

    findAll(predicate, out = []) {
      if (predicate(this)) out.push(this);
      for (const child of this.children) child.findAll(predicate, out);
      return out;
    }

    findByRole(role) {
      return this.findAll((n) => n.getAttribute('data-role') === role)[0] ?? null;
    }

    findByTab(tabId) {
      return this.findAll((n) => n.getAttribute('data-tab') === tabId)[0] ?? null;
    }

    findByPanel(panelId) {
      return this.findAll((n) => n.getAttribute('data-panel') === panelId)[0] ?? null;
    }

    collectText() {
      let text = this.textContent || '';
      for (const child of this.children) {
        text += ` ${child.collectText()}`;
      }
      return text;
    }

    listenerCount() {
      let total = 0;
      for (const set of this.listeners.values()) total += set.size;
      for (const child of this.children) total += child.listenerCount();
      return total;
    }
  }

  const document = {
    createElement: (tag) => new MockNode(tag, document),
  };
  const container = new MockNode('div', document);
  return { document, container, MockNode };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('runtime exports constants, wires parity modules, and returns frozen API', () => {
  assert.equal(CITY_ELECTION_CYCLE_MS, 21 * 24 * 60 * 60 * 1000);
  assert.deepEqual(CITY_ELECTION_PHASES, ['open', 'closed', 'certified']);
  assert.deepEqual(CITY_ELECTION_TIE_BREAK_ORDER, ['votes', 'incumbent', 'declaredAtMs', 'candidateId']);
  assert.equal(CITY_RANK_REQUIREMENTS.length, 5);
  assert.equal(Object.isFrozen(CITY_ELECTION_LIMITS), true);

  const rt = createGuildCityElectionsRuntime();
  assert.equal(Object.isFrozen(rt), true);

  const snap = rt.getSnapshot();
  assert.equal(snap.cycle.nowMs, 0);
  assert.equal(snap.cycle.durationMs, CITY_ELECTION_CYCLE_MS);
  assert.equal(snap.parity.guildRosterModelRegistered, true);
  assert.deepEqual(snap.parity.wiredModules, [
    'lib/parity/index.js',
    'lib/parity/ui-mediators.js',
    'lib/parity/ui-mediators-wave2.js',
  ]);
  assert.ok(snap.parity.uiMediatorModels >= 30);
  assert.ok(snap.parity.wireMessages > 0);
  assert.ok(snap.parity.controllerCodecs > 0);
  assertDeepFrozen(snap);
});

test('classic 3-week election cycle countdown advances monotonically via tick(nowMs) and auto-closes', () => {
  const clock = makeClock(1_000);
  const rt = createGuildCityElectionsRuntime({
    clock: clock.now,
    initialNowMs: 1_000,
    cityName: 'Bestine Annex',
    planet: 'tatooine',
  });

  rt.registerCitizen('alice', { name: 'Alice', militia: true });
  rt.registerCitizen('bob', { name: 'Bob' });
  rt.declareCandidate('alice', { manifesto: 'Safe streets' });
  rt.castBallot('bob', 'alice');

  const halfway = 1_000 + Math.floor(CITY_ELECTION_CYCLE_MS / 2);
  const t1 = rt.tick(halfway);
  assert.equal(t1.ok, true);
  assert.equal(t1.autoClosed, false);
  assert.equal(t1.remainingMs, CITY_ELECTION_CYCLE_MS - Math.floor(CITY_ELECTION_CYCLE_MS / 2));

  // Backward tick is ignored monotonically.
  const tBack = rt.tick(500);
  assert.equal(tBack.ok, true);
  assert.equal(tBack.nowMs, halfway);
  assert.equal(tBack.autoClosed, false);

  // Full 3 weeks elapse -> automatic close.
  const tEnd = rt.tick(1_000 + CITY_ELECTION_CYCLE_MS);
  assert.equal(tEnd.ok, true);
  assert.equal(tEnd.autoClosed, true);
  assert.equal(tEnd.phase, 'closed');
  assert.equal(tEnd.remainingMs, 0);

  const snap = rt.getSnapshot();
  assert.equal(snap.phase, 'closed');
  assert.equal(snap.electionResult.reason, 'cycle_elapsed');
  assert.equal(snap.electionResult.winnerId, 'alice');
  assert.equal(snap.electionResult.quorumMet, true);
});

test('citizen eligibility, militia status, one-ballot-per-citizen revote, and unregister cleanup', () => {
  const clock = makeClock(0);
  const rt = createGuildCityElectionsRuntime({ clock: clock.now, initialNowMs: 0 });

  assert.equal(rt.registerCitizen('alice', { name: 'Alice', militia: true }).ok, true);
  assert.equal(rt.registerCitizen('bob', { name: 'Bob', eligible: true }).ok, true);
  assert.equal(rt.registerCitizen('carol', { name: 'Carol', eligible: true }).ok, true);
  assert.equal(rt.registerCitizen('visitor', { name: 'Visitor', eligible: false }).ok, true);

  // Ineligible resident cannot declare or vote.
  assert.equal(rt.declareCandidate('visitor').code, 'ineligible_citizen');
  assert.equal(rt.declareCandidate('alice').ok, true);
  assert.equal(rt.declareCandidate('bob').ok, true);
  assert.equal(rt.declareCandidate('alice').code, 'already_candidate');
  assert.equal(rt.castBallot('visitor', 'alice').code, 'ineligible_voter');

  // Vote and re-vote updates cleanly (one ballot per citizen).
  const v1 = rt.castBallot('carol', 'alice');
  assert.equal(v1.ok, true);
  assert.equal(v1.revote, false);
  assert.equal(v1.totalBallots, 1);

  const v2 = rt.castBallot('carol', 'bob');
  assert.equal(v2.ok, true);
  assert.equal(v2.revote, true);
  assert.equal(v2.previousCandidateId, 'alice');
  assert.equal(v2.totalBallots, 1);

  const snapAfterRevote = rt.getSnapshot();
  assert.equal(snapAfterRevote.stats.militiaCount, 1);
  assert.equal(snapAfterRevote.candidates[0].candidateId, 'bob');
  assert.equal(snapAfterRevote.candidates[0].votes, 1);
  assert.equal(snapAfterRevote.candidates[1].candidateId, 'alice');
  assert.equal(snapAfterRevote.candidates[1].votes, 0);

  // Unregistering a voter removes their ballot; withdrawing a candidate clears votes for them.
  assert.equal(rt.unregisterCitizen('carol').ballotRemoved, true);
  assert.equal(rt.getSnapshot().stats.totalBallots, 0);

  assert.equal(rt.castBallot('alice', 'bob').ok, true);
  assert.equal(rt.withdrawCandidate('bob').removedBallots, 1);
  assert.equal(rt.getSnapshot().stats.candidateCount, 1);
  assert.equal(rt.getSnapshot().stats.totalBallots, 0);
});

test('deterministic runoff tie-breaking follows incumbent -> earliest declaration -> alphabetical', () => {
  // 1) Incumbent wins tie even if declared later and alphabetically after challenger.
  {
    const clock = makeClock(100);
    const rt = createGuildCityElectionsRuntime({
      clock: clock.now,
      initialNowMs: 100,
      incumbentId: 'zara',
      quorumRatio: 0.25,
    });
    rt.registerCitizen('alpha', { name: 'Alpha' });
    rt.registerCitizen('zara', { name: 'Zara' });
    rt.registerCitizen('v1', { name: 'V1' });
    rt.registerCitizen('v2', { name: 'V2' });

    rt.declareCandidate('alpha');
    clock.advance(500);
    rt.declareCandidate('zara');

    rt.castBallot('v1', 'alpha');
    rt.castBallot('v2', 'zara');

    const closeRes = rt.closeElection();
    assert.equal(closeRes.ok, true);
    assert.equal(closeRes.result.winnerId, 'zara');
    assert.equal(closeRes.result.tieBreakReason, 'incumbent');
  }

  // 2) Earliest declaration wins non-incumbent tie even if alphabetically after.
  {
    const clock = makeClock(100);
    const rt = createGuildCityElectionsRuntime({
      clock: clock.now,
      initialNowMs: 100,
      quorumRatio: 0.25,
    });
    rt.registerCitizen('zara', { name: 'Zara' });
    rt.registerCitizen('alpha', { name: 'Alpha' });
    rt.registerCitizen('v1', { name: 'V1' });
    rt.registerCitizen('v2', { name: 'V2' });

    rt.declareCandidate('zara');
    clock.advance(1_000);
    rt.declareCandidate('alpha');

    rt.castBallot('v1', 'zara');
    rt.castBallot('v2', 'alpha');

    const closeRes = rt.closeElection();
    assert.equal(closeRes.result.winnerId, 'zara');
    assert.equal(closeRes.result.tieBreakReason, 'earliest_declaration');
  }

  // 3) Alphabetical breaks tie when neither is incumbent and declaredAtMs matches exactly.
  {
    const clock = makeClock(100);
    const rt = createGuildCityElectionsRuntime({
      clock: clock.now,
      initialNowMs: 100,
      quorumRatio: 0.25,
    });
    rt.registerCitizen('bravo', { name: 'Bravo' });
    rt.registerCitizen('alpha', { name: 'Alpha' });
    rt.registerCitizen('v1', { name: 'V1' });
    rt.registerCitizen('v2', { name: 'V2' });

    rt.declareCandidate('bravo');
    rt.declareCandidate('alpha');

    rt.castBallot('v1', 'bravo');
    rt.castBallot('v2', 'alpha');

    const closeRes = rt.closeElection();
    assert.equal(closeRes.result.winnerId, 'alpha');
    assert.equal(closeRes.result.tieBreakReason, 'alphabetical');
  }
});

test('quorum checks, city rank upkeep requirements, and certification guards', () => {
  const clock = makeClock(0);
  const rt = createGuildCityElectionsRuntime({
    clock: clock.now,
    initialNowMs: 0,
    cityRank: 2,
    treasuryCredits: 2_000,
    minQuorumVotes: 2,
    quorumRatio: 0.5,
  });

  rt.registerCitizen('c1', { name: 'C1' });
  rt.registerCitizen('c2', { name: 'C2' });
  rt.registerCitizen('c3', { name: 'C3' });
  rt.declareCandidate('c1');
  rt.castBallot('c1', 'c1');

  const closed = rt.closeElection();
  assert.equal(closed.result.quorumMet, false);
  assert.equal(closed.result.requiredQuorum, 2);
  assert.equal(closed.result.winnerId, null);

  assert.equal(rt.certifyWinner().code, 'quorum_not_met');

  // Allow rollover retaining incumbent/vacancy on no_quorum.
  const rollover = rt.certifyWinner({ allowNoQuorum: true });
  assert.equal(rollover.ok, true);
  assert.equal(rollover.term.outcome, 'no_quorum');
  assert.equal(rt.getSnapshot().phase, 'open');

  // Update rank requirements & verify upkeep enforcement.
  const reqFail = rt.setCityRankRequirements({ cityRank: 99 });
  assert.equal(reqFail.code, 'invalid_city_rank');

  const reqOk = rt.setCityRankRequirements({
    cityRank: 1,
    minCitizens: 2,
    minUpkeepCredits: 5_000,
    treasuryCredits: 1_000,
  });
  assert.equal(reqOk.ok, true);
  assert.equal(reqOk.upkeep.citizensMet, true);
  assert.equal(reqOk.upkeep.upkeepMet, false);
  assert.equal(reqOk.upkeep.demotionRisk, true);

  rt.declareCandidate('c2');
  rt.castBallot('c1', 'c2');
  rt.castBallot('c2', 'c2');
  rt.closeElection();
  assert.equal(rt.certifyWinner({ requireRankUpkeep: true }).code, 'upkeep_not_met');

  rt.setCityRankRequirements({ treasuryCredits: 6_000 });
  const certOk = rt.certifyWinner({ requireRankUpkeep: true });
  assert.equal(certOk.ok, true);
  assert.equal(certOk.term.mayorId, 'c2');
  assert.equal(certOk.term.upkeepMet, true);
  assert.equal(rt.getSnapshot().incumbentId, 'c2');
});

test('term history archive respects bounded cap across multiple terms and reset restores clean state', () => {
  const clock = makeClock(0);
  const rt = createGuildCityElectionsRuntime({
    clock: clock.now,
    initialNowMs: 0,
    maxTermHistory: 3,
    minQuorumVotes: 1,
    quorumRatio: 0.25,
  });

  rt.registerCitizen('m1', { name: 'Mayor One' });
  rt.registerCitizen('m2', { name: 'Mayor Two' });

  for (let term = 1; term <= 5; term += 1) {
    const candidate = term % 2 === 1 ? 'm1' : 'm2';
    assert.equal(rt.declareCandidate(candidate).ok, true);
    assert.equal(rt.castBallot('m1', candidate).ok, true);
    assert.equal(rt.closeElection().ok, true);
    const res = rt.certifyWinner();
    assert.equal(res.ok, true);
    clock.advance(1_000);
    assert.equal(rt.tick(clock.now()).autoClosed, false);
  }

  const snap = rt.getSnapshot();
  assert.equal(snap.termHistory.length, 3);
  assert.deepEqual(
    snap.termHistory.map((t) => t.termNumber),
    [5, 4, 3],
  );
  assert.equal(snap.termNumber, 6);

  let notifyCount = 0;
  const unsub = rt.subscribe(() => {
    notifyCount += 1;
  });
  const resetRes = rt.reset();
  assert.equal(resetRes.ok, true);
  assert.equal(notifyCount, 1);
  unsub();
  unsub(); // idempotent

  const afterReset = rt.getSnapshot();
  assert.equal(afterReset.termHistory.length, 0);
  assert.equal(afterReset.stats.totalCitizens, 0);
  assert.equal(afterReset.termNumber, 1);
  assert.equal(afterReset.cycle.nowMs, 0);
});

test('prototype-key and non-finite guards reject unsafe inputs and snapshots remain deep-frozen', () => {
  const rt = createGuildCityElectionsRuntime({
    initialNowMs: NaN,
    cycleDurationMs: Infinity,
    quorumRatio: -Infinity,
  });
  assert.equal(rt.getSnapshot().cycle.nowMs, 0);
  assert.equal(rt.getSnapshot().cycle.durationMs, CITY_ELECTION_CYCLE_MS);

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.registerCitizen(badKey, { name: 'X' }).ok, false);
    assert.equal(rt.unregisterCitizen(badKey).ok, false);
    assert.equal(rt.declareCandidate(badKey).ok, false);
    assert.equal(rt.withdrawCandidate(badKey).ok, false);
    assert.equal(rt.castBallot(badKey, 'alice').ok, false);
    assert.equal(rt.castBallot('alice', badKey).ok, false);
  }

  assert.equal(rt.registerCitizen('bad_name', { name: '__proto__' }).code, 'invalid_name');
  assert.equal(rt.registerCitizen('bad_lvl', { level: NaN }).code, 'invalid_level');
  assert.equal(rt.tick(NaN).code, 'invalid_time');
  assert.equal(rt.tick(Infinity).code, 'invalid_time');
  assert.equal(rt.setCityRankRequirements({ minCitizens: Infinity }).ok, false);
  assert.equal(rt.setCityRankRequirements({ minUpkeepCredits: -5 }).ok, false);
  assert.equal(rt.setCityRankRequirements({ treasuryCredits: NaN }).ok, false);
  assert.equal(rt.setCityRankRequirements({ quorumRatio: 2 }).ok, false);
  assert.equal(rt.setCityRankRequirements({ cycleDurationMs: 10 }).ok, false);

  assertDeepFrozen(rt.getSnapshot());
  assertDeepFrozen(rt.getSnapshot(NaN));
});

test('public panel mounts cleanly, switches 3 tabs, renders XSS safely, wires actions, and destroys idempotently', () => {
  const { document, container } = createMockDom();
  const clock = makeClock(0);
  const rt = createGuildCityElectionsRuntime({
    clock: clock.now,
    initialNowMs: 0,
    minQuorumVotes: 1,
    quorumRatio: 0.5,
  });

  const panel = mountGuildCityElectionsPanel(container, rt, { document });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'guild-city-elections');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'guild-city-elections');

  const ballotTab = panel.el.findByTab('ballot-box');
  const citizensTab = panel.el.findByTab('citizens-candidates');
  const historyTab = panel.el.findByTab('term-history');
  assert.equal(ballotTab.textContent, 'Ballot Box');
  assert.equal(citizensTab.textContent, 'Citizens & Candidates');
  assert.equal(historyTab.textContent, 'Term History');

  // Switch tabs and verify hidden toggles.
  citizensTab.dispatch('click');
  assert.equal(panel.el.findByPanel('ballot-box').hidden, true);
  assert.equal(panel.el.findByPanel('citizens-candidates').hidden, false);
  assert.equal(panel.el.findByPanel('term-history').hidden, true);

  // Register citizen with XSS payload via UI controls (must stay plain textContent).
  panel.el.findByRole('citizen-id-input').value = 'xss_hero';
  panel.el.findByRole('citizen-name-input').value = '<img src=x onerror=alert(1)>';
  panel.el.findByRole('militia-checkbox').checked = true;
  panel.el.findByRole('manifesto-input').value = '<script>alert(2)</script>';
  panel.el.findByRole('register-citizen-btn').dispatch('click');

  const text = panel.el.collectText();
  assert.equal(text.includes('<img src=x onerror=alert(1)>'), true);
  assert.equal(panel.el.findAll((n) => n.tagName === 'IMG').length, 0);
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT').length, 0);

  // Declare candidacy via citizen row button.
  const declareBtn = panel.el.findAll((n) => n.getAttribute('data-action') === 'declare-candidate')[0];
  assert.ok(declareBtn);
  declareBtn.dispatch('click');
  assert.equal(rt.getSnapshot().stats.candidateCount, 1);

  // Switch to Ballot Box and cast ballot.
  ballotTab.dispatch('click');
  panel.el.findByRole('voter-id-input').value = 'xss_hero';
  const voteBtn = panel.el.findAll((n) => n.getAttribute('data-action') === 'cast-ballot')[0];
  assert.ok(voteBtn);
  voteBtn.dispatch('click');
  assert.equal(rt.getSnapshot().stats.totalBallots, 1);

  // Close & certify via panel buttons.
  panel.el.findByRole('close-election-btn').dispatch('click');
  assert.equal(rt.getSnapshot().phase, 'closed');
  panel.el.findByRole('certify-winner-btn').dispatch('click');
  assert.equal(rt.getSnapshot().termHistory.length, 1);

  historyTab.dispatch('click');
  assert.equal(panel.el.findByPanel('term-history').hidden, false);
  assert.equal(panel.el.findByPanel('term-history').collectText().includes('Term #1'), true);

  // Idempotent destroy cleans listeners and detaches element.
  assert.ok(panel.el.listenerCount() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.listenerCount(), 0);
  assert.equal(container.children.length, 0);

  rt.registerCitizen('after_destroy', { name: 'Ignored' });
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static checks enforce pure browser ESM, zero unsafe sinks, zero clock/rng fallbacks, and SWG Source branding', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-guild-city-elections.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-guild-city-elections.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-guild-city-elections.test.js'), 'utf8');

  const unsafeSinkRe =
    /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*\(|new\s+Function\b|\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must have zero unsafe DOM sinks');

  const nodeDepRe = new RegExp(
    "(?:from\\s+['\"]node:|import\\(\\s*['\"]node:|\\brequire\\s*\\(|\\b" + 'Buf' + 'fer' + "\\b)",
  );
  assert.equal(nodeDepRe.test(libSrc), false, 'runtime module must be pure ESM');
  assert.equal(nodeDepRe.test(pubSrc), false, 'public module must be pure ESM');

  const nonDeterministicRe = new RegExp('Math\\.ran' + 'dom|Date\\.n' + 'ow');
  assert.equal(nonDeterministicRe.test(libSrc), false, 'runtime must not use non-deterministic clock/rng');
  assert.equal(nonDeterministicRe.test(pubSrc), false, 'public panel must not use non-deterministic clock/rng');

  const bannedBrandRe = new RegExp('leg' + 'ends|led' + 'gend', 'i');
  assert.equal(bannedBrandRe.test(libSrc), false);
  assert.equal(bannedBrandRe.test(pubSrc), false);
  assert.equal(bannedBrandRe.test(testSrc), false);
});

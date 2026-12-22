import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  GUILD_SPONSOR_MENTOR_LIMITS,
  createGuildSponsorMentorRuntime,
} from '../lib/parity/live-guild-sponsor-mentor.js';
import { mountGuildSponsorMentorPanel } from '../public/parity-guild-sponsor-mentor.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');

function makeClock(startMs = 10_000) {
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

  const doc = {
    createElement(tag) {
      return new MockNode(tag, doc);
    },
  };
  const container = new MockNode('div', doc);
  return { doc, container };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Snapshot node must be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('runtime wires parity modules and returns deep-frozen immutable snapshots', () => {
  const clock = makeClock(5000);
  const rt = createGuildSponsorMentorRuntime({
    clock: clock.now,
    initialMembers: [
      { key: 'leader_1', name: 'Tala Vex', rank: 10, profession: 'Officer' },
    ],
  });

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.nowMs, 5000);
  assert.equal(snap.parity.usesGuildRosterModel, true);
  assert.equal(snap.parity.usesSafeKeyRe, true);
  assert.equal(snap.parity.guildRosterRegistered, true);
  assert.ok(snap.parity.totalParityMediatorModels >= 30);
  assert.equal(snap.stats.rosterCount, 1);
  assert.equal(snap.roster[0].key, 'leader_1');

  assert.throws(() => {
    snap.stats.rosterCount = 999;
  }, TypeError);
  assert.throws(() => {
    snap.applications.push({});
  }, TypeError);
});

test('sponsorship ballots enforce duplicate-vote guard, self-vote guard, quorum approval into roster, rejection, and expiry', () => {
  const clock = makeClock(1000);
  const rt = createGuildSponsorMentorRuntime({
    clock: clock.now,
    quorumVotes: 2,
    applicationTtlMs: 10_000,
  });

  const submitted = rt.submitApplication({
    appId: 'app_alpha',
    applicantId: 'recruit_a',
    applicantName: 'Kora Sol',
    sponsorId: 'sponsor_1',
    profession: 'Marksman',
    level: 42,
    note: 'Applying for raiding squad',
  });
  assert.equal(submitted.ok, true);
  assert.equal(submitted.application.status, 'pending');
  assert.equal(submitted.application.remainingMs, 10_000);

  // Duplicate pending application for same applicant is rejected.
  const dupApp = rt.submitApplication({ applicantId: 'recruit_a' });
  assert.equal(dupApp.ok, false);
  assert.equal(dupApp.code, 'duplicate_application');

  // Self-vote is rejected.
  const selfVote = rt.voteApplication('app_alpha', 'recruit_a', true);
  assert.equal(selfVote.ok, false);
  assert.equal(selfVote.code, 'self_vote');

  // First approve vote keeps ballot pending.
  const v1 = rt.voteApplication('app_alpha', 'member_1', true);
  assert.equal(v1.ok, true);
  assert.equal(v1.quorumReached, false);
  assert.equal(v1.application.approveCount, 1);

  // Duplicate vote from same voter is rejected.
  const dupVote = rt.voteApplication('app_alpha', 'member_1', false);
  assert.equal(dupVote.ok, false);
  assert.equal(dupVote.code, 'duplicate_vote');

  // Second approve vote hits quorum and adds applicant to GuildRosterModel.
  const v2 = rt.voteApplication('app_alpha', 'member_2', true);
  assert.equal(v2.ok, true);
  assert.equal(v2.quorumReached, true);
  assert.equal(v2.approved, true);
  assert.equal(v2.application.status, 'approved');

  const closedVote = rt.voteApplication('app_alpha', 'member_3', false);
  assert.equal(closedVote.ok, false);
  assert.equal(closedVote.code, 'application_closed');

  const afterApprove = rt.getSnapshot();
  assert.equal(afterApprove.stats.rosterCount, 1);
  assert.equal(afterApprove.roster[0].key, 'recruit_a');
  assert.equal(afterApprove.stats.approvedApplications, 1);

  // Rejection quorum.
  const rejApp = rt.submitApplication({ appId: 'app_beta', applicantId: 'recruit_b' });
  assert.equal(rejApp.ok, true);
  assert.equal(rt.voteApplication('app_beta', 'member_1', false).ok, true);
  const rejFinal = rt.voteApplication('app_beta', 'member_2', false);
  assert.equal(rejFinal.ok, true);
  assert.equal(rejFinal.approved, false);
  assert.equal(rejFinal.application.status, 'rejected');

  // Expiry via deterministic tick().
  const expApp = rt.submitApplication({ appId: 'app_gamma', applicantId: 'recruit_c' });
  assert.equal(expApp.ok, true);
  const midTick = rt.tick(6000);
  assert.equal(midTick.ok, true);
  assert.equal(midTick.expiredCount, 0);
  assert.equal(rt.getSnapshot().applications.find((a) => a.appId === 'app_gamma').remainingMs, 5000);

  const endTick = rt.tick(11_000);
  assert.equal(endTick.ok, true);
  assert.equal(endTick.expiredCount, 1);
  assert.equal(rt.getSnapshot().stats.expiredApplications, 1);

  const lateVote = rt.voteApplication('app_gamma', 'member_1', true);
  assert.equal(lateVote.ok, false);
  assert.equal(lateVote.code, 'application_closed');
});

test('mentorship pairings apply XP bonus multiplier, graduate at threshold, and support unpair', () => {
  const clock = makeClock(20_000);
  const rt = createGuildSponsorMentorRuntime({
    clock: clock.now,
    xpBonusMultiplier: 1.25,
    graduationXp: 1000,
    maxApprenticePerMentor: 2,
  });

  // Self-pairing blocked.
  assert.equal(rt.pairMentor('mentor_1', 'mentor_1').code, 'self_pairing');

  const p1 = rt.pairMentor('mentor_1', 'padawan_1');
  assert.equal(p1.ok, true);
  assert.equal(p1.pairing.status, 'active');
  assert.equal(p1.pairing.xpBonusMultiplier, 1.25);

  // Apprentice cannot hold two active pairings.
  assert.equal(rt.pairMentor('mentor_2', 'padawan_1').code, 'apprentice_already_paired');

  const p2 = rt.pairMentor('mentor_1', 'padawan_2');
  assert.equal(p2.ok, true);

  // Mentor capacity cap enforced.
  assert.equal(rt.pairMentor('mentor_1', 'padawan_3').code, 'mentor_capacity_exceeded');

  // Record session: 400 raw * 1.25 = 500 total (100 bonus).
  clock.advance(500);
  const s1 = rt.recordMentorSession(p1.pairing.pairId, 400);
  assert.equal(s1.ok, true);
  assert.equal(s1.graduated, false);
  assert.equal(s1.session.rawGain, 400);
  assert.equal(s1.session.bonusGain, 100);
  assert.equal(s1.session.totalGain, 500);
  assert.equal(s1.pairing.progressRatio, 0.5);

  // Second session reaches graduation threshold (1000 XP).
  clock.advance(500);
  const s2 = rt.recordMentorSession(p1.pairing.pairId, 400);
  assert.equal(s2.ok, true);
  assert.equal(s2.graduated, true);
  assert.equal(s2.pairing.status, 'graduated');
  assert.equal(s2.pairing.totalXp, 1000);
  assert.equal(s2.pairing.bonusXp, 200);
  assert.equal(s2.pairing.progressRatio, 1);

  // Further sessions on graduated pairing rejected.
  assert.equal(rt.recordMentorSession(p1.pairing.pairId, 100).code, 'pairing_inactive');

  // Unpair active pairing.
  const u2 = rt.unpairMentor(p2.pairing.pairId);
  assert.equal(u2.ok, true);
  assert.equal(u2.pairing.status, 'unpaired');
  assert.equal(rt.unpairMentor(p2.pairing.pairId).code, 'pairing_inactive');

  const snap = rt.getSnapshot();
  assert.equal(snap.stats.graduatedPairings, 1);
  assert.equal(snap.stats.unpairedPairings, 1);
  assert.equal(snap.stats.activePairings, 0);
  assert.equal(snap.stats.totalBonusXpAwarded, 200);
});

test('MOTD history orders newest first and enforces bounded cap', () => {
  const clock = makeClock(0);
  const rt = createGuildSponsorMentorRuntime({ clock: clock.now, maxMotdHistory: 3 });

  assert.equal(rt.getSnapshot().currentMotd, null);

  rt.postMotd('leader_1', 'First announcement');
  clock.advance(100);
  rt.postMotd('officer_1', 'Second announcement');
  clock.advance(100);
  rt.postMotd('leader_1', 'Third announcement');
  clock.advance(100);
  rt.postMotd('officer_2', 'Fourth announcement');

  const snap = rt.getSnapshot();
  assert.equal(snap.motdHistory.length, 3);
  assert.equal(snap.currentMotd.text, 'Fourth announcement');
  assert.equal(snap.motdHistory[0].text, 'Fourth announcement');
  assert.equal(snap.motdHistory[1].text, 'Third announcement');
  assert.equal(snap.motdHistory[2].text, 'Second announcement');
});

test('prototype-key, non-finite, invalid-input, subscribe, and reset guards hold', () => {
  const clock = makeClock(100);
  const rt = createGuildSponsorMentorRuntime({ clock: clock.now, maxApplications: 2 });

  for (const badKey of ['__proto__', 'constructor', 'prototype', '', 'bad key!']) {
    assert.equal(rt.submitApplication({ applicantId: badKey }).ok, false);
    assert.equal(rt.pairMentor(badKey, 'ok_app').ok, false);
    assert.equal(rt.pairMentor('ok_mentor', badKey).ok, false);
  }
  assert.equal(rt.postMotd('__proto__', 'nope').ok, false);
  assert.equal(rt.postMotd('constructor', 'nope').ok, false);
  assert.equal(rt.postMotd('prototype', 'nope').ok, false);
  assert.equal(rt.postMotd('author_1', '   ').ok, false);

  const p = rt.pairMentor('m_1', 'a_1');
  assert.equal(p.ok, true);
  for (const badXp of [NaN, Infinity, -Infinity, 0, -50, '100']) {
    assert.equal(rt.recordMentorSession(p.pairing.pairId, badXp).ok, false);
  }

  for (const badTime of [NaN, Infinity, -Infinity, '123']) {
    assert.equal(rt.tick(badTime).ok, false);
  }

  assert.equal(rt.submitApplication({ appId: 'a1', applicantId: 'u1' }).ok, true);
  assert.equal(rt.voteApplication('a1', 'v1', 'yes').ok, false);
  assert.equal(rt.submitApplication({ appId: 'a2', applicantId: 'u2' }).ok, true);
  assert.equal(rt.submitApplication({ appId: 'a3', applicantId: 'u3' }).code, 'capacity_exceeded');

  // Monotonic clock guard: ticking backwards does not rewind.
  assert.equal(rt.tick(500).nowMs, 500);
  assert.equal(rt.tick(200).nowMs, 500);

  let seen = 0;
  const unsub = rt.subscribe(() => {
    seen += 1;
  });
  rt.postMotd('leader', 'Hello');
  assert.equal(seen, 1);
  unsub();
  unsub();
  rt.postMotd('leader', 'World');
  assert.equal(seen, 1);

  assert.equal(rt.reset().ok, true);
  const afterReset = rt.getSnapshot();
  assert.equal(afterReset.nowMs, 100);
  assert.equal(afterReset.applications.length, 0);
  assert.equal(afterReset.pairings.length, 0);
  assert.equal(afterReset.motdHistory.length, 0);
  assert.ok(GUILD_SPONSOR_MENTOR_LIMITS.defaultGraduationXp > 0);
});

test('DOM panel mounts cleanly, switches tabs, dispatches Vote/Pair/Post/Session actions, escapes XSS, and destroys idempotently', () => {
  const clock = makeClock(1000);
  const rt = createGuildSponsorMentorRuntime({ clock: clock.now, quorumVotes: 2 });
  const { doc, container } = createMockDom();

  const panel = mountGuildSponsorMentorPanel(container, rt, {
    document: doc,
    defaultVoterId: 'officer_a',
  });

  assert.equal(panel.el.dataset.parityFeature, 'guild-sponsor-mentor');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'guild-sponsor-mentor');
  assert.equal(container.children.length, 1);

  // Switch across all 3 tabs.
  const sponsorTab = panel.el.findByTab('sponsorship');
  const mentorTab = panel.el.findByTab('mentorship');
  const motdTab = panel.el.findByTab('motd');
  assert.equal(sponsorTab.getAttribute('aria-selected'), 'true');
  assert.equal(panel.el.findByPanel('mentorship').hidden, true);

  mentorTab.dispatch('click');
  assert.equal(mentorTab.getAttribute('aria-selected'), 'true');
  assert.equal(panel.el.findByPanel('mentorship').hidden, false);
  assert.equal(panel.el.findByPanel('sponsorship').hidden, true);

  motdTab.dispatch('click');
  assert.equal(motdTab.getAttribute('aria-selected'), 'true');

  // Post XSS payload in MOTD and verify it stays pure textContent.
  const xssPayload = '<img src=x onerror=alert(1)>';
  panel.el.findByRole('motd-author-input').value = '<script>bad()</script>';
  panel.el.findByRole('motd-text-input').value = xssPayload;
  panel.el.findByRole('post-motd-btn').dispatch('click');
  const motdText = panel.el.findByRole('current-motd').collectText();
  assert.equal(motdText.includes(xssPayload), true);
  assert.equal(panel.el.findAll((n) => n.tagName === 'IMG').length, 0);
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT').length, 0);

  // Submit application and approve via panel button.
  sponsorTab.dispatch('click');
  panel.el.findByRole('applicant-id-input').value = 'newbie_1';
  panel.el.findByRole('applicant-name-input').value = '<b>Hero</b>';
  panel.el.findByRole('applicant-note-input').value = 'Ready to help';
  panel.el.findByRole('submit-application-btn').dispatch('click');
  assert.equal(rt.getSnapshot().stats.pendingApplications, 1);

  const approveBtn = panel.el.findAll((n) => n.getAttribute('data-action') === 'vote-approve')[0];
  assert.ok(approveBtn);
  approveBtn.dispatch('click');
  assert.equal(rt.getSnapshot().applications[0].approveCount, 1);

  // Pair mentor & log session via panel.
  mentorTab.dispatch('click');
  panel.el.findByRole('mentor-id-input').value = 'vet_1';
  panel.el.findByRole('apprentice-id-input').value = 'newbie_1';
  panel.el.findByRole('pair-mentor-btn').dispatch('click');
  assert.equal(rt.getSnapshot().stats.activePairings, 1);

  const logBtn = panel.el.findAll((n) => n.getAttribute('data-action') === 'log-session')[0];
  assert.ok(logBtn);
  logBtn.dispatch('click');
  assert.equal(rt.getSnapshot().pairings[0].totalXp, 250);

  // Idempotent destroy cleans listeners and detaches element.
  assert.ok(panel.el.listenerCount() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.listenerCount(), 0);
  assert.equal(container.children.length, 0);

  // Post-destroy runtime changes and update() calls are no-ops.
  rt.postMotd('officer_a', 'After destroy');
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static checks enforce zero unsafe sinks, zero node:* imports, zero Buffer, and SWG Source naming', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-guild-sponsor-mentor.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-guild-sponsor-mentor.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-guild-sponsor-mentor.test.js'), 'utf8');

  const unsafeSinkRe =
    /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*\(|new\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must contain zero unsafe DOM sinks');
  assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b/.test(pubSrc), false);

  const nodeDepRe = /(?:from\s+['"]node:|import\(\s*['"]node:|\brequire\s*\(|\bBuffer\b)/;
  assert.equal(nodeDepRe.test(libSrc), false, 'runtime module must be pure ESM without node:* or Buffer');
  assert.equal(nodeDepRe.test(pubSrc), false, 'public module must be pure ESM without node:* or Buffer');

  const bannedBrandRe = new RegExp('leg' + 'ends', 'i');
  assert.equal(bannedBrandRe.test(libSrc), false);
  assert.equal(bannedBrandRe.test(pubSrc), false);
  assert.equal(bannedBrandRe.test(testSrc), false);
});

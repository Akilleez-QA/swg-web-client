import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROADMAP_LEVEL_THRESHOLDS,
  ROADMAP_LIMITS,
  ROADMAP_MAX_XP,
  ROADMAP_PROFESSIONS,
  ROADMAP_REWARD_TIERS,
  createRoadmapRewardsTrackRuntime,
} from '../lib/parity/live-roadmap-rewards-track.js';
import { SWG_ROADMAP_CONSTANTS } from '../lib/parity/ui-mediators-space-custom.js';
import { UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary } from '../lib/parity/index.js';
import { mountRoadmapRewardsTrackPanel } from '../public/parity-roadmap-rewards-track.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.min = '';
      this.max = '';
      this.value = '';
      this.disabled = false;
      this.dataset = {};
      this.style = {};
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
    listenerCount(type) {
      if (type) return this._listeners.get(type)?.size ?? 0;
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      return total;
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
  }

  function findAll(root, predicate, out = []) {
    if (predicate(root)) out.push(root);
    for (const child of root.children) findAll(child, predicate, out);
    return out;
  }

  function countListeners(root) {
    let total = root.listenerCount();
    for (const child of root.children) total += countListeners(child);
    return total;
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  return { doc, container: new MockElement('div'), findAll, countListeners };
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected snapshot object to be frozen');
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('runtime exports 9 classic professions, ExpertiseRoadmapModel wiring, and frozen API', () => {
  assert.equal(ROADMAP_PROFESSIONS.length, SWG_ROADMAP_CONSTANTS.numProfessions);
  assert.equal(ROADMAP_PROFESSIONS.length, 9);
  assert.equal(ROADMAP_LIMITS.minLevel, 1);
  assert.equal(ROADMAP_LIMITS.maxLevel, 90);
  assert.equal(ROADMAP_LEVEL_THRESHOLDS.length, 90);

  const categories = new Set(ROADMAP_PROFESSIONS.map((p) => p.category));
  assert.deepEqual([...categories].sort(), ['combat', 'crafting', 'entertainer']);

  const rt = createRoadmapRewardsTrackRuntime();
  assert.equal(Object.isFrozen(rt), true);
  for (const method of [
    'selectProfession',
    'setXp',
    'unlockMilestone',
    'claimReward',
    'recordRespec',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[method], 'function');
  }

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.parityMeta.modelRegistered, UI_MEDIATOR_MODEL_NAMES.includes('ExpertiseRoadmapModel'));
  assert.equal(snap.parityMeta.totalUiMediatorModels, getParityCoverageSummary().uiMediatorModels);
  assert.equal(snap.parityMeta.numProfessions, 9);
});

test('level and XP thresholds are strictly monotonic and clamp cleanly at level 90', () => {
  assert.equal(ROADMAP_LEVEL_THRESHOLDS[0].level, 1);
  assert.equal(ROADMAP_LEVEL_THRESHOLDS[0].xpRequired, 0);
  for (let i = 1; i < ROADMAP_LEVEL_THRESHOLDS.length; i += 1) {
    assert.equal(ROADMAP_LEVEL_THRESHOLDS[i].level, i + 1);
    assert.ok(ROADMAP_LEVEL_THRESHOLDS[i].xpRequired > ROADMAP_LEVEL_THRESHOLDS[i - 1].xpRequired);
  }

  const rt = createRoadmapRewardsTrackRuntime();
  const l10Xp = ROADMAP_LEVEL_THRESHOLDS[9].xpRequired;
  const r1 = rt.setXp(l10Xp);
  assert.equal(r1.ok, true);
  assert.equal(r1.level, 10);
  assert.deepEqual(r1.newlyUnlocked, ['ms_lv10']);

  const midXp = Math.floor((ROADMAP_LEVEL_THRESHOLDS[9].xpRequired + ROADMAP_LEVEL_THRESHOLDS[10].xpRequired) / 2);
  const rMid = rt.setXp(midXp);
  assert.equal(rMid.ok, true);
  assert.equal(rMid.level, 10);
  assert.ok(rMid.levelProgressRatio > 0 && rMid.levelProgressRatio < 1);

  const rMax = rt.setXp(ROADMAP_MAX_XP + 999_999);
  assert.equal(rMax.ok, true);
  assert.equal(rMax.xp, ROADMAP_MAX_XP);
  assert.equal(rMax.level, 90);
  assert.equal(rMax.levelProgressRatio, 1);
  assert.equal(rt.getSnapshot().milestoneSummary.unlocked, ROADMAP_REWARD_TIERS.length);
  assert.equal(rt.getSnapshot().milestoneSummary.ratio, 1);
});

test('switching professions isolates per-profession progress and preserves state', () => {
  const rt = createRoadmapRewardsTrackRuntime({ initialProfession: 'bounty_hunter' });
  assert.equal(rt.setXp(ROADMAP_LEVEL_THRESHOLDS[21].xpRequired).level, 22);
  assert.equal(rt.claimReward('rw_lv10').ok, true);

  assert.equal(rt.selectProfession('trader').ok, true);
  let snap = rt.getSnapshot();
  assert.equal(snap.profession, 'trader');
  assert.equal(snap.professionCategory, 'crafting');
  assert.equal(snap.level, 1);
  assert.equal(snap.claimedRewardIds.length, 0);

  assert.equal(rt.unlockMilestone('ms_lv10').ok, true);
  assert.equal(rt.selectProfession('entertainer').ok, true);
  assert.equal(rt.getSnapshot().professionCategory, 'entertainer');
  assert.equal(rt.getSnapshot().milestoneSummary.unlocked, 0);

  assert.equal(rt.selectProfession('bounty_hunter').ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.level, 22);
  assert.deepEqual(snap.claimedRewardIds, ['rw_lv10']);
});

test('single-claim guard rejects locked rewards and double-claim attempts', () => {
  const rt = createRoadmapRewardsTrackRuntime();

  // Locked reward cannot be claimed.
  const lockedRes = rt.claimReward('rw_lv10');
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.code, 'milestone_locked');

  // Unknown reward rejected.
  const unknownRes = rt.claimReward('rw_missing');
  assert.equal(unknownRes.ok, false);
  assert.equal(unknownRes.code, 'unknown_reward');

  // Unlock milestone manually, claim once succeeds, second claim fails.
  const unlock1 = rt.unlockMilestone('ms_lv10');
  assert.equal(unlock1.ok, true);
  assert.equal(unlock1.alreadyUnlocked, false);
  const unlock2 = rt.unlockMilestone('ms_lv10');
  assert.equal(unlock2.ok, true);
  assert.equal(unlock2.alreadyUnlocked, true);

  const firstClaim = rt.claimReward('rw_lv10');
  assert.equal(firstClaim.ok, true);
  assert.equal(firstClaim.rewardId, 'rw_lv10');
  assert.equal(firstClaim.credits, 5_000);

  const secondClaim = rt.claimReward('rw_lv10');
  assert.equal(secondClaim.ok, false);
  assert.equal(secondClaim.code, 'already_claimed');

  const snap = rt.getSnapshot();
  assert.equal(snap.claimedRewardIds.length, 1);
  assert.equal(snap.rewards[0].claimed, true);
  assert.equal(snap.rewards[0].claimable, false);
});

test('respec cost history tracks exponential suggested cost and enforces bounded FIFO cap', () => {
  let now = 1_000;
  const rt = createRoadmapRewardsTrackRuntime({
    baseResetCost: 10_000,
    maxResetCost: 50_000,
    maxRespecHistory: 3,
    clock: () => {
      now += 100;
      return now;
    },
  });

  const r1 = rt.recordRespec(10_000);
  const r2 = rt.recordRespec(20_000);
  const r3 = rt.recordRespec(40_000);
  const r4 = rt.recordRespec(50_000);

  assert.equal(r1.ok, true);
  assert.equal(r1.entry.suggestedCost, 10_000);
  assert.equal(r1.nextSuggestedCost, 20_000);
  assert.equal(r2.entry.suggestedCost, 20_000);
  assert.equal(r2.nextSuggestedCost, 40_000);
  assert.equal(r3.nextSuggestedCost, 50_000);
  assert.equal(r4.nextSuggestedCost, 50_000);

  const snap = rt.getSnapshot();
  assert.equal(snap.totalRespecs, 4);
  assert.equal(snap.totalRespecCost, 120_000);
  assert.equal(snap.respecHistory.length, 3);
  assert.deepEqual(snap.respecHistory.map((e) => e.seq), [2, 3, 4]);
  assert.equal(snap.respecHistory[0].timestampMs, 1_200);
});

test('prototype-key, non-finite, and subscriber guards hold strictly', () => {
  const rt = createRoadmapRewardsTrackRuntime({
    initialProfession: '__proto__',
    maxSubscribers: 2,
  });
  assert.equal(rt.getSnapshot().profession, 'bounty_hunter');

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'bad key!', '', null, 123]) {
    assert.equal(rt.selectProfession(badKey).ok, false);
    assert.equal(rt.unlockMilestone(badKey).ok, false);
    assert.equal(rt.claimReward(badKey).ok, false);
  }

  for (const badNum of [NaN, Infinity, -Infinity, -1, -0.5, '', 'abc', {}, []]) {
    assert.equal(rt.setXp(badNum).ok, false);
    assert.equal(rt.recordRespec(badNum).ok, false);
  }

  let calls = 0;
  const unsubBad = rt.subscribe(() => {
    throw new Error('listener boom');
  });
  const unsubGood = rt.subscribe(() => {
    calls += 1;
  });
  const unsubOverflow = rt.subscribe(() => {
    calls += 100;
  });
  rt.setXp(1_000);
  assert.equal(calls, 1);

  unsubBad();
  unsubGood();
  unsubOverflow();
  rt.setXp(2_000);
  assert.equal(calls, 1);

  assert.equal(rt.reset().ok, true);
  assert.equal(rt.getSnapshot().xp, 0);
  assert.equal(rt.getSnapshot().totalRespecs, 0);
});

test('panel mounts pure DOM tabs, updates XP bar, handles claims/respecs, neutralizes XSS, and destroys idempotently', () => {
  const { doc, container, findAll, countListeners } = createMockDom();
  const rt = createRoadmapRewardsTrackRuntime();
  const xssTitle = '<img src=x onerror=alert(1)>Roadmap';

  const panel = mountRoadmapRewardsTrackPanel(container, rt, {
    document: doc,
    title: xssTitle,
  });

  assert.equal(panel.el.dataset.parityFeature, 'roadmap-rewards-track');
  assert.equal(container.children.length, 1);

  // XSS check: title is plain textContent, zero <img> or <script> nodes exist.
  const titleNode = findAll(panel.el, (n) => n.className === 'prrt-title')[0];
  assert.equal(titleNode.textContent, xssTitle);
  assert.equal(findAll(panel.el, (n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT').length, 0);

  // XP update drives progress bar width and unlocks tier 1 milestone.
  rt.setXp(ROADMAP_LEVEL_THRESHOLDS[9].xpRequired);
  const xpFill = findAll(panel.el, (n) => n.className === 'prrt-xp-fill')[0];
  assert.equal(xpFill.style.width, '0%');
  const levelBadge = findAll(panel.el, (n) => n.className === 'prrt-level-badge')[0];
  assert.match(levelBadge.textContent, /Level 10 \/ 90/);

  // Switch to Rewards tab and claim rw_lv10.
  const rewardsTab = findAll(panel.el, (n) => n.dataset?.tab === 'rewards')[0];
  rewardsTab.dispatchEvent('click');
  const claimBtn = findAll(panel.el, (n) => n.dataset?.rewardId === 'rw_lv10' && n.className === 'prrt-btn-claim')[0];
  assert.equal(claimBtn.disabled, false);
  claimBtn.dispatchEvent('click');

  const claimBtnAfter = findAll(panel.el, (n) => n.dataset?.rewardId === 'rw_lv10' && n.className === 'prrt-btn-claim')[0];
  assert.equal(claimBtnAfter.disabled, true);
  assert.equal(claimBtnAfter.textContent, 'Claimed');

  // Switch to Respec Log tab and record a respec.
  const respecTab = findAll(panel.el, (n) => n.dataset?.tab === 'respec')[0];
  respecTab.dispatchEvent('click');
  const input = findAll(panel.el, (n) => n.className === 'prrt-respec-input')[0];
  input.value = '15000';
  const recordBtn = findAll(panel.el, (n) => n.className === 'prrt-btn-record-respec')[0];
  recordBtn.dispatchEvent('click');

  const rows = findAll(panel.el, (n) => n.className === 'prrt-respec-row');
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /15000 cr/);

  // Idempotent destroy removes element and detaches every listener.
  const beforeListeners = countListeners(panel.el);
  assert.ok(beforeListeners > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(countListeners(panel.el), 0);

  // Subsequent updates after destroy are ignored cleanly.
  panel.update(rt.getSnapshot());
});

test('static hygiene: zero unsafe sinks, zero Node deps, zero host paths, and clean branding', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-roadmap-rewards-track.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-roadmap-rewards-track.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-roadmap-rewards-track.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\s*\(|new\s+Function\s*\()/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must not use unsafe DOM/code sinks');

  const nodeOnlyRe = /(?:from\s+['"]node:|import\s*\(\s*['"]node:|\bBuffer\.|\brequire\s*\(|\bprocess\.env\b|\bprocess\.cwd\b)/;
  assert.equal(nodeOnlyRe.test(libSrc), false, 'lib runtime must be pure browser/Node-safe ESM');
  assert.equal(nodeOnlyRe.test(pubSrc), false, 'public panel must be pure browser/Node-safe ESM');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false);
  assert.equal(hostPathRe.test(pubSrc), false);
  assert.equal(hostPathRe.test(testSrc), false);

  const bannedBrandRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  assert.equal(bannedBrandRe.test(libSrc), false);
  assert.equal(bannedBrandRe.test(pubSrc), false);
  assert.equal(bannedBrandRe.test(testSrc), false);

  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false);
});

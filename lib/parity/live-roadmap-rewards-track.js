// Live Combat / Crafting / Entertainer Roadmap Milestones & Reward Claims runtime.
// Pure, zero-host-path ESM (no Node built-ins, no Buffer, no DOM globals) wired to:
//   - lib/parity/ui-mediators-space-custom.js  (ExpertiseRoadmapModel, SWG_ROADMAP_CONSTANTS)
//   - lib/parity/ui-mediators.js               (SAFE_KEY_RE)
//   - lib/parity/index.js                      (UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)

import {
  ExpertiseRoadmapModel,
  SWG_ROADMAP_CONSTANTS,
} from './ui-mediators-space-custom.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import {
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
} from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const ROADMAP_LIMITS = Object.freeze({
  numProfessions: SWG_ROADMAP_CONSTANTS.numProfessions,
  minLevel: 1,
  maxLevel: 90,
  defaultBaseResetCost: 10_000,
  defaultMaxResetCost: 1_000_000,
  defaultMaxRespecHistory: 64,
  hardMaxRespecHistory: 256,
  defaultMaxSubscribers: 64,
  hardMaxSubscribers: 256,
  maxTextChars: 96,
});

function xpThresholdForLevel(level) {
  if (level <= 1) return 0;
  return Math.round(500 * (level - 1) * level);
}

export const ROADMAP_LEVEL_THRESHOLDS = Object.freeze(
  Array.from({ length: ROADMAP_LIMITS.maxLevel }, (_, idx) => {
    const level = idx + 1;
    return Object.freeze({
      level,
      xpRequired: xpThresholdForLevel(level),
    });
  }),
);

export const ROADMAP_MAX_XP = ROADMAP_LEVEL_THRESHOLDS[ROADMAP_LEVEL_THRESHOLDS.length - 1].xpRequired;

export const ROADMAP_REWARD_TIERS = Object.freeze([
  Object.freeze({
    tier: 1,
    level: 10,
    milestoneId: 'ms_lv10',
    rewardId: 'rw_lv10',
    rankLabel: 'Initiate',
    rewardTitle: 'Initiate Supply Pack',
    rewardItem: 'Field Novice Kit',
    rewardCredits: 5_000,
  }),
  Object.freeze({
    tier: 2,
    level: 22,
    milestoneId: 'ms_lv22',
    rewardId: 'rw_lv22',
    rankLabel: 'Apprentice',
    rewardTitle: 'Apprentice Gear Crate',
    rewardItem: 'Calibrated Toolset',
    rewardCredits: 12_500,
  }),
  Object.freeze({
    tier: 3,
    level: 34,
    milestoneId: 'ms_lv34',
    rewardId: 'rw_lv34',
    rankLabel: 'Specialist',
    rewardTitle: 'Specialist Field Kit',
    rewardItem: 'Tuned Utility Module',
    rewardCredits: 25_000,
  }),
  Object.freeze({
    tier: 4,
    level: 46,
    milestoneId: 'ms_lv46',
    rewardId: 'rw_lv46',
    rankLabel: 'Veteran',
    rewardTitle: 'Veteran Locker',
    rewardItem: 'Reinforced Service Case',
    rewardCredits: 50_000,
  }),
  Object.freeze({
    tier: 5,
    level: 58,
    milestoneId: 'ms_lv58',
    rewardId: 'rw_lv58',
    rankLabel: 'Tactician',
    rewardTitle: 'Tactician Cache',
    rewardItem: 'Precision Enhancement Pack',
    rewardCredits: 75_000,
  }),
  Object.freeze({
    tier: 6,
    level: 70,
    milestoneId: 'ms_lv70',
    rewardId: 'rw_lv70',
    rankLabel: 'Vanguard',
    rewardTitle: 'Vanguard Provision Box',
    rewardItem: 'Advanced Field Array',
    rewardCredits: 110_000,
  }),
  Object.freeze({
    tier: 7,
    level: 80,
    milestoneId: 'ms_lv80',
    rewardId: 'rw_lv80',
    rankLabel: 'Elite',
    rewardTitle: 'Elite Profession Vault',
    rewardItem: 'Masterwork Prototype',
    rewardCredits: 150_000,
  }),
  Object.freeze({
    tier: 8,
    level: 90,
    milestoneId: 'ms_lv90',
    rewardId: 'rw_lv90',
    rankLabel: 'Master',
    rewardTitle: 'Master Roadmap Commendation',
    rewardItem: 'Master Profession Trophy',
    rewardCredits: 250_000,
  }),
]);

export const ROADMAP_PROFESSIONS = Object.freeze([
  Object.freeze({ id: 'bounty_hunter', label: 'Bounty Hunter', category: 'combat' }),
  Object.freeze({ id: 'commando', label: 'Commando', category: 'combat' }),
  Object.freeze({ id: 'entertainer', label: 'Entertainer', category: 'entertainer' }),
  Object.freeze({ id: 'jedi', label: 'Jedi', category: 'combat' }),
  Object.freeze({ id: 'medic', label: 'Medic', category: 'combat' }),
  Object.freeze({ id: 'officer', label: 'Officer', category: 'combat' }),
  Object.freeze({ id: 'smuggler', label: 'Smuggler', category: 'combat' }),
  Object.freeze({ id: 'spy', label: 'Spy', category: 'combat' }),
  Object.freeze({ id: 'trader', label: 'Trader', category: 'crafting' }),
]);

const PROFESSION_MAP = new Map(ROADMAP_PROFESSIONS.map((prof) => [prof.id, prof]));
const TIER_BY_MILESTONE = new Map(ROADMAP_REWARD_TIERS.map((tier) => [tier.milestoneId, tier]));
const TIER_BY_REWARD = new Map(ROADMAP_REWARD_TIERS.map((tier) => [tier.rewardId, tier]));

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function sanitizeLabel(input, fallback = '') {
  if (typeof input !== 'string') return fallback;
  const cleaned = input
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > ROADMAP_LIMITS.maxTextChars
    ? cleaned.slice(0, ROADMAP_LIMITS.maxTextChars)
    : cleaned;
}

function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function clampCap(value, fallback, min, max) {
  const n = toFiniteNumber(value);
  if (n === null) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function computeLevelFromXp(xp) {
  let low = 0;
  let high = ROADMAP_LEVEL_THRESHOLDS.length - 1;
  let best = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (ROADMAP_LEVEL_THRESHOLDS[mid].xpRequired <= xp) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return ROADMAP_LEVEL_THRESHOLDS[best].level;
}

function computeLevelMetrics(xp) {
  const safeXp = Math.max(0, Math.min(ROADMAP_MAX_XP, Math.trunc(xp)));
  const level = computeLevelFromXp(safeXp);
  const curEntry = ROADMAP_LEVEL_THRESHOLDS[level - 1];
  const nextEntry = level < ROADMAP_LIMITS.maxLevel
    ? ROADMAP_LEVEL_THRESHOLDS[level]
    : curEntry;
  const span = nextEntry.xpRequired - curEntry.xpRequired;
  const xpIntoLevel = safeXp - curEntry.xpRequired;
  const xpNeededForNext = level < ROADMAP_LIMITS.maxLevel
    ? Math.max(0, nextEntry.xpRequired - safeXp)
    : 0;
  const levelProgressRatio = span > 0
    ? Math.max(0, Math.min(1, xpIntoLevel / span))
    : 1;

  return {
    xp: safeXp,
    level,
    currentLevelXp: curEntry.xpRequired,
    nextLevelXp: nextEntry.xpRequired,
    xpIntoLevel,
    xpNeededForNext,
    levelProgressRatio,
  };
}

function createProfessionState(prof, { baseResetCost, maxResetCost }) {
  const model = new ExpertiseRoadmapModel({
    maxPoints: SWG_ROADMAP_CONSTANTS.defaultMaxExpertisePoints,
    baseResetCost,
    maxResetCost,
  });
  for (const tier of ROADMAP_REWARD_TIERS) {
    model.upsertMilestone(tier.milestoneId, {
      title: sanitizeLabel(`${prof.label} ${tier.rankLabel}`, tier.rankLabel),
      current: 1,
      target: tier.level,
      completed: false,
    });
  }
  return {
    id: prof.id,
    label: prof.label,
    category: prof.category,
    xp: 0,
    level: ROADMAP_LIMITS.minLevel,
    unlockedMilestones: new Set(),
    claimedRewards: new Set(),
    model,
  };
}

function syncModelMilestones(state) {
  for (const tier of ROADMAP_REWARD_TIERS) {
    const unlocked = state.unlockedMilestones.has(tier.milestoneId);
    state.model.upsertMilestone(tier.milestoneId, {
      title: sanitizeLabel(`${state.label} ${tier.rankLabel}`, tier.rankLabel),
      current: unlocked ? tier.level : Math.min(state.level, tier.level),
      target: tier.level,
      completed: unlocked,
    });
  }
}

export function createRoadmapRewardsTrackRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};

  const initialProfession = isSafeKey(options.initialProfession) && PROFESSION_MAP.has(options.initialProfession)
    ? options.initialProfession
    : ROADMAP_PROFESSIONS[0].id;

  const baseResetCost = clampCap(
    options.baseResetCost,
    ROADMAP_LIMITS.defaultBaseResetCost,
    0,
    10_000_000,
  );
  const maxResetCost = clampCap(
    options.maxResetCost,
    ROADMAP_LIMITS.defaultMaxResetCost,
    baseResetCost,
    100_000_000,
  );
  const maxRespecHistory = clampCap(
    options.maxRespecHistory,
    ROADMAP_LIMITS.defaultMaxRespecHistory,
    1,
    ROADMAP_LIMITS.hardMaxRespecHistory,
  );
  const maxSubscribers = clampCap(
    options.maxSubscribers,
    ROADMAP_LIMITS.defaultMaxSubscribers,
    1,
    ROADMAP_LIMITS.hardMaxSubscribers,
  );
  let lastNow = 0;
  const clockFn = typeof options.clock === 'function' ? options.clock : () => lastNow;

  const paritySummary = getParityCoverageSummary();
  const modelRegistered = UI_MEDIATOR_MODEL_NAMES.includes('ExpertiseRoadmapModel');

  let activeProfessionId = initialProfession;
  let states = new Map();
  let respecHistory = [];
  let totalRespecs = 0;
  let totalRespecCost = 0;
  let respecSeq = 0;
  let revision = 0;
  const subscribers = new Set();

  function initStates() {
    states = new Map();
    for (const prof of ROADMAP_PROFESSIONS) {
      states.set(prof.id, createProfessionState(prof, { baseResetCost, maxResetCost }));
    }
  }

  initStates();

  function readTimestamp() {
    try {
      const val = clockFn();
      return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.trunc(val) : 0;
    } catch {
      return 0;
    }
  }

  function getActiveState() {
    return states.get(activeProfessionId);
  }

  function buildSnapshot() {
    const active = getActiveState();
    const metrics = computeLevelMetrics(active.xp);
    const roadmapSummary = active.model.getRoadmapSummary();
    const summaryByKey = new Map(roadmapSummary.milestones.map((m) => [m.key, m]));

    const professions = ROADMAP_PROFESSIONS.map((prof) => {
      const st = states.get(prof.id);
      const stSummary = st.model.getRoadmapSummary();
      return {
        id: st.id,
        label: st.label,
        category: st.category,
        xp: st.xp,
        level: st.level,
        unlockedCount: st.unlockedMilestones.size,
        totalMilestones: ROADMAP_REWARD_TIERS.length,
        claimedCount: st.claimedRewards.size,
        totalRewards: ROADMAP_REWARD_TIERS.length,
        ratio: stSummary.ratio,
      };
    });

    const milestones = ROADMAP_REWARD_TIERS.map((tier) => {
      const modelMs = summaryByKey.get(tier.milestoneId);
      const unlocked = active.unlockedMilestones.has(tier.milestoneId);
      const claimed = active.claimedRewards.has(tier.rewardId);
      return {
        id: tier.milestoneId,
        level: tier.level,
        tier: tier.tier,
        rankLabel: tier.rankLabel,
        title: modelMs ? modelMs.title : `${active.label} ${tier.rankLabel}`,
        current: modelMs ? modelMs.current : Math.min(active.level, tier.level),
        target: tier.level,
        ratio: modelMs ? modelMs.ratio : 0,
        unlocked,
        rewardId: tier.rewardId,
        rewardTitle: tier.rewardTitle,
        rewardItem: tier.rewardItem,
        rewardCredits: tier.rewardCredits,
        claimed,
      };
    });

    const rewards = ROADMAP_REWARD_TIERS.map((tier) => {
      const unlocked = active.unlockedMilestones.has(tier.milestoneId);
      const claimed = active.claimedRewards.has(tier.rewardId);
      return {
        id: tier.rewardId,
        milestoneId: tier.milestoneId,
        level: tier.level,
        tier: tier.tier,
        title: tier.rewardTitle,
        item: tier.rewardItem,
        credits: tier.rewardCredits,
        unlocked,
        claimed,
        claimable: unlocked && !claimed,
      };
    });

    const claimedRewardIds = [...active.claimedRewards];

    return deepFreeze({
      profession: active.id,
      professionLabel: active.label,
      professionCategory: active.category,
      professions,
      xp: metrics.xp,
      level: metrics.level,
      minLevel: ROADMAP_LIMITS.minLevel,
      maxLevel: ROADMAP_LIMITS.maxLevel,
      maxXp: ROADMAP_MAX_XP,
      currentLevelXp: metrics.currentLevelXp,
      nextLevelXp: metrics.nextLevelXp,
      xpIntoLevel: metrics.xpIntoLevel,
      xpNeededForNext: metrics.xpNeededForNext,
      levelProgressRatio: metrics.levelProgressRatio,
      milestones,
      milestoneSummary: {
        total: roadmapSummary.totalMilestones,
        unlocked: roadmapSummary.completedMilestones,
        claimed: active.claimedRewards.size,
        ratio: roadmapSummary.ratio,
        spentPoints: roadmapSummary.spentPoints,
        remainingPoints: roadmapSummary.remainingPoints,
        resetCost: roadmapSummary.resetCost,
      },
      rewards,
      claimedRewardIds,
      respecHistory: respecHistory.map((entry) => ({ ...entry })),
      totalRespecs,
      totalRespecCost,
      nextSuggestedRespecCost: active.model.getResetCost(),
      revision,
      parityMeta: {
        modelRegistered,
        totalUiMediatorModels: paritySummary.uiMediatorModels,
        numProfessions: ROADMAP_LIMITS.numProfessions,
      },
    });
  }

  function emit() {
    revision += 1;
    if (subscribers.size === 0) return;
    const snapshot = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snapshot);
      } catch {
        // Isolate listener failures so other subscribers still update cleanly.
      }
    }
  }

  function selectProfession(prof) {
    if (!isSafeKey(prof)) {
      return fail('invalid_profession', 'Profession key is invalid or forbidden.');
    }
    if (!PROFESSION_MAP.has(prof)) {
      return fail('unknown_profession', `Unknown profession: ${prof}`);
    }
    activeProfessionId = prof;
    emit();
    const active = getActiveState();
    return ok({
      profession: active.id,
      label: active.label,
      category: active.category,
      level: active.level,
      xp: active.xp,
    });
  }

  function setXp(xp) {
    const parsed = toFiniteNumber(xp);
    if (parsed === null || parsed < 0) {
      return fail('invalid_xp', 'XP must be a finite non-negative number.');
    }
    const active = getActiveState();
    const clampedXp = Math.min(ROADMAP_MAX_XP, Math.trunc(parsed));
    const metrics = computeLevelMetrics(clampedXp);
    active.xp = metrics.xp;
    active.level = metrics.level;

    const newlyUnlocked = [];
    for (const tier of ROADMAP_REWARD_TIERS) {
      if (active.level >= tier.level && !active.unlockedMilestones.has(tier.milestoneId)) {
        active.unlockedMilestones.add(tier.milestoneId);
        newlyUnlocked.push(tier.milestoneId);
      }
    }
    syncModelMilestones(active);
    emit();
    return ok({
      profession: active.id,
      xp: active.xp,
      level: active.level,
      levelProgressRatio: metrics.levelProgressRatio,
      newlyUnlocked: Object.freeze(newlyUnlocked),
    });
  }

  function unlockMilestone(id) {
    if (!isSafeKey(id)) {
      return fail('invalid_milestone', 'Milestone id is invalid or forbidden.');
    }
    const tier = TIER_BY_MILESTONE.get(id);
    if (!tier) {
      return fail('unknown_milestone', `Unknown milestone: ${id}`);
    }
    const active = getActiveState();
    const alreadyUnlocked = active.unlockedMilestones.has(id);
    if (!alreadyUnlocked) {
      active.unlockedMilestones.add(id);
      syncModelMilestones(active);
      emit();
    }
    const summary = active.model.getRoadmapSummary();
    return ok({
      profession: active.id,
      id,
      level: tier.level,
      rewardId: tier.rewardId,
      alreadyUnlocked,
      ratio: summary.ratio,
    });
  }

  function claimReward(id) {
    if (!isSafeKey(id)) {
      return fail('invalid_reward', 'Reward id is invalid or forbidden.');
    }
    const tier = TIER_BY_REWARD.get(id);
    if (!tier) {
      return fail('unknown_reward', `Unknown reward: ${id}`);
    }
    const active = getActiveState();
    if (active.claimedRewards.has(id)) {
      return fail('already_claimed', `Reward ${id} has already been claimed.`);
    }
    if (!active.unlockedMilestones.has(tier.milestoneId)) {
      return fail('milestone_locked', `Milestone ${tier.milestoneId} must be unlocked before claiming ${id}.`);
    }
    active.claimedRewards.add(id);
    emit();
    return ok({
      profession: active.id,
      rewardId: tier.rewardId,
      milestoneId: tier.milestoneId,
      title: tier.rewardTitle,
      item: tier.rewardItem,
      credits: tier.rewardCredits,
      claimedCount: active.claimedRewards.size,
    });
  }

  function recordRespec(cost) {
    const parsed = toFiniteNumber(cost);
    if (parsed === null || parsed < 0 || !Number.isSafeInteger(Math.trunc(parsed)) || Math.trunc(parsed) > maxResetCost) {
      return fail('invalid_cost', 'Respec cost must be a finite non-negative safe integer within maxResetCost.');
    }
    const safeCost = Math.trunc(parsed);
    const active = getActiveState();
    const suggestedCost = active.model.getResetCost();
    const resetRes = active.model.resetTree();
    if (!resetRes.ok) {
      return resetRes;
    }

    respecSeq += 1;
    totalRespecs += 1;
    const nextTotalCost = totalRespecCost + safeCost;
    totalRespecCost = Number.isSafeInteger(nextTotalCost) ? nextTotalCost : Number.MAX_SAFE_INTEGER;

    const entry = Object.freeze({
      seq: respecSeq,
      profession: active.id,
      cost: safeCost,
      previousLevel: active.level,
      suggestedCost,
      timestampMs: readTimestamp(),
    });

    if (respecHistory.length >= maxRespecHistory) {
      respecHistory.shift();
    }
    respecHistory.push(entry);
    emit();

    return ok({
      entry,
      totalRespecs,
      totalRespecCost,
      nextSuggestedCost: active.model.getResetCost(),
    });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
      return () => {};
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    activeProfessionId = initialProfession;
    initStates();
    respecHistory = [];
    totalRespecs = 0;
    totalRespecCost = 0;
    respecSeq = 0;
    emit();
    return ok({ profession: activeProfessionId });
  }

  return Object.freeze({
    selectProfession,
    setXp,
    unlockMilestone,
    claimReward,
    recordRespec,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Classic SWG Source Jedi Holocron, Force Power Regen & Meditation XP Planner.
// Wired directly to canonical lib/parity/ exports:
//   - lib/parity/ui-mediators.js (HudCooldownTracker, SAFE_KEY_RE)
//   - lib/parity/index.js        (PARITY_WIRE_MESSAGE_NAMES, UI_MEDIATOR_MODEL_NAMES,
//                                 getParityWireOwner, getParityControllerOwner,
//                                 getParityCoverageSummary)
//
// Compatible naming & thresholds aligned with lib/parity/live-jedi-force-frs.js
// and lib/parity/live-holocron-tutorial.js without modifying either module.
//
// Pure browser ES module:
//   - Zero node:* imports, zero Node binary globals, zero DOM globals
//   - Zero non-deterministic RNG, zero wall-clock fallback
//   - Deterministic injectable opts.clock / opts.initialNowMs starting at 0
//   - Monotonic tick(nowMs), prototype-key & non-finite guards, bounded caps,
//     deeply frozen snapshots.

import { HudCooldownTracker, SAFE_KEY_RE } from './ui-mediators.js';
import {
  PARITY_WIRE_MESSAGE_NAMES,
  UI_MEDIATOR_MODEL_NAMES,
  getParityControllerOwner,
  getParityCoverageSummary,
  getParityWireOwner,
} from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const HOLOCRON_TYPES = Object.freeze(['jedi', 'sith']);

export const JEDI_DISCIPLINES = Object.freeze([
  'lightsaber',
  'enhancer',
  'healer',
  'defender',
  'powers',
]);

export const FORCE_POSTURES = Object.freeze(['standing', 'sitting', 'meditating']);

export const FORCE_POSTURE_REGEN_MULTIPLIERS = Object.freeze({
  standing: 1.0,
  sitting: 1.75,
  meditating: 3.0,
});

export const MEDITATION_STATES = Object.freeze([
  'idle',
  'channeling',
  'completed',
  'interrupted',
]);

export const JEDI_HOLOCRON_XP_LIMITS = Object.freeze({
  maxCharges: 5,
  defaultJediCharges: 3,
  defaultSithCharges: 3,
  defaultJediCooldownMs: 60_000,
  defaultSithCooldownMs: 45_000,
  minCooldownMs: 1_000,
  maxCooldownMs: 86_400_000,
  maxHints: 32,
  maxHistory: 64,
  maxRank: 4,
  defaultXpCap: 500_000,
  hardMaxXpCap: 10_000_000,
  defaultForceMax: 1000,
  defaultForcePower: 1000,
  hardMaxForcePool: 100_000,
  defaultBaseRegenPerSec: 25,
  hardMaxRegenPerSec: 10_000,
  maxVisibility: 3000,
  visibilityBountyThreshold: 1500,
  maxVisibilityRegenPenalty: 0.25,
  maxWoundPenaltyRatio: 0.75,
  defaultMeditationDurationMs: 30_000,
  minMeditationDurationMs: 1_000,
  maxMeditationDurationMs: 600_000,
  defaultMeditationXpPerSec: 10,
  maxMeditationXpPerSec: 10_000,
  maxSubscribers: 64,
  maxTextLength: 96,
});

export const JEDI_XP_TREES = Object.freeze({
  lightsaber: Object.freeze({
    id: 'lightsaber',
    label: 'Lightsaber',
    role: 'Melee blade forms, spin attacks, and saber mastery',
    rankCosts: Object.freeze([30_000, 60_000, 100_000, 160_000]),
    maxRank: 4,
  }),
  enhancer: Object.freeze({
    id: 'enhancer',
    label: 'Enhancer',
    role: 'Force speed, armor, feedback, and physical augmentation',
    rankCosts: Object.freeze([25_000, 50_000, 90_000, 140_000]),
    maxRank: 4,
  }),
  healer: Object.freeze({
    id: 'healer',
    label: 'Healer',
    role: 'Self/target mending, wound restoration, and cure states',
    rankCosts: Object.freeze([25_000, 50_000, 85_000, 135_000]),
    maxRank: 4,
  }),
  defender: Object.freeze({
    id: 'defender',
    label: 'Defender',
    role: 'Block, deflection, toughness, and state resistances',
    rankCosts: Object.freeze([30_000, 55_000, 95_000, 150_000]),
    maxRank: 4,
  }),
  powers: Object.freeze({
    id: 'powers',
    label: 'Powers',
    role: 'Force throw, lightning, weaken, and mind control arts',
    rankCosts: Object.freeze([35_000, 70_000, 120_000, 190_000]),
    maxRank: 4,
  }),
});

export const PROFESSION_MASTERY_HINTS = Object.freeze([
  Object.freeze({
    id: 'hint_brawler',
    profession: 'Brawler',
    category: 'combat',
    holocronType: 'jedi',
    message: 'Master the fundamentals of unarmed, one-handed, two-handed, and polearm combat.',
    xpReward: 1200,
    forceBonus: 40,
  }),
  Object.freeze({
    id: 'hint_medic',
    profession: 'Medic',
    category: 'healing',
    holocronType: 'jedi',
    message: 'Deepen compassion through field triage, pharmacology, and organic recovery.',
    xpReward: 1400,
    forceBonus: 50,
  }),
  Object.freeze({
    id: 'hint_artisan',
    profession: 'Artisan',
    category: 'crafting',
    holocronType: 'jedi',
    message: 'Patience at the survey device and crafting station sharpens Force focus.',
    xpReward: 1100,
    forceBonus: 35,
  }),
  Object.freeze({
    id: 'hint_entertainer',
    profession: 'Entertainer',
    category: 'social',
    holocronType: 'jedi',
    message: 'Harmony in music and dance heals battle fatigue and stills a restless mind.',
    xpReward: 1000,
    forceBonus: 45,
  }),
  Object.freeze({
    id: 'hint_scout',
    profession: 'Scout',
    category: 'exploration',
    holocronType: 'jedi',
    message: 'Listen to the wilds of Naboo, Corellia, and Tatooine to attune your senses.',
    xpReward: 1300,
    forceBonus: 40,
  }),
  Object.freeze({
    id: 'hint_doctor',
    profession: 'Doctor',
    category: 'healing',
    holocronType: 'jedi',
    message: 'True mastery of wound treatment prepares a healer for the trials of the Force.',
    xpReward: 1600,
    forceBonus: 60,
  }),
  Object.freeze({
    id: 'hint_marksman',
    profession: 'Marksman',
    category: 'combat',
    holocronType: 'sith',
    message: 'Channel cold precision through pistol, rifle, and carbine discipline.',
    xpReward: 1250,
    forceBonus: 40,
  }),
  Object.freeze({
    id: 'hint_bounty_hunter',
    profession: 'Bounty Hunter',
    category: 'combat',
    holocronType: 'sith',
    message: 'Relentless pursuit through droid probes reveals weakness before the strike.',
    xpReward: 1700,
    forceBonus: 55,
  }),
  Object.freeze({
    id: 'hint_smuggler',
    profession: 'Smuggler',
    category: 'underworld',
    holocronType: 'sith',
    message: 'Master slicing, feign death, and dirty fighting to seize every advantage.',
    xpReward: 1500,
    forceBonus: 45,
  }),
  Object.freeze({
    id: 'hint_commando',
    profession: 'Commando',
    category: 'combat',
    holocronType: 'sith',
    message: 'Overwhelming heavy ordinance breaks enemy resolve and fuels dark focus.',
    xpReward: 1650,
    forceBonus: 50,
  }),
  Object.freeze({
    id: 'hint_teras_kasi',
    profession: 'Teras Kasi Artist',
    category: 'combat',
    holocronType: 'sith',
    message: 'Mind-over-body meditation turns bare hands into weapons of absolute control.',
    xpReward: 1800,
    forceBonus: 65,
  }),
  Object.freeze({
    id: 'hint_swordsman',
    profession: 'Swordsman',
    category: 'combat',
    holocronType: 'sith',
    message: 'Decisive two-handed cleaves echo the aggressive forms of fallen duelists.',
    xpReward: 1550,
    forceBonus: 50,
  }),
]);

export const HOLOCRON_SPECS = Object.freeze({
  jedi: Object.freeze({
    type: 'jedi',
    label: 'Jedi Holocron',
    alignmentBias: 'light',
    defaultCharges: JEDI_HOLOCRON_XP_LIMITS.defaultJediCharges,
    maxCharges: JEDI_HOLOCRON_XP_LIMITS.maxCharges,
    cooldownMs: JEDI_HOLOCRON_XP_LIMITS.defaultJediCooldownMs,
    cooldownGroup: 'holocron:jedi',
    hintIds: Object.freeze(
      PROFESSION_MASTERY_HINTS.filter((h) => h.holocronType === 'jedi').map((h) => h.id),
    ),
  }),
  sith: Object.freeze({
    type: 'sith',
    label: 'Sith Holocron',
    alignmentBias: 'dark',
    defaultCharges: JEDI_HOLOCRON_XP_LIMITS.defaultSithCharges,
    maxCharges: JEDI_HOLOCRON_XP_LIMITS.maxCharges,
    cooldownMs: JEDI_HOLOCRON_XP_LIMITS.defaultSithCooldownMs,
    cooldownGroup: 'holocron:sith',
    hintIds: Object.freeze(
      PROFESSION_MASTERY_HINTS.filter((h) => h.holocronType === 'sith').map((h) => h.id),
    ),
  }),
});

const HINT_BY_ID = new Map(PROFESSION_MASTERY_HINTS.map((h) => [h.id, h]));

const paritySummary = getParityCoverageSummary();

export const JEDI_HOLOCRON_PARITY_WIRING = Object.freeze({
  openHolocronMessage: 'OpenHolocronToPageMessage',
  closeHolocronMessage: 'CloseHolocronMessage',
  openHolocronOwner: getParityWireOwner('OpenHolocronToPageMessage'),
  closeHolocronOwner: getParityWireOwner('CloseHolocronMessage'),
  holocronMessagesIndexed:
    PARITY_WIRE_MESSAGE_NAMES.includes('OpenHolocronToPageMessage')
    && PARITY_WIRE_MESSAGE_NAMES.includes('CloseHolocronMessage'),
  cooldownTrackerModel: 'HudCooldownTracker',
  cooldownTrackerIndexed: UI_MEDIATOR_MODEL_NAMES.includes('HudCooldownTracker'),
  forcePowerControllerOwner: getParityControllerOwner(500),
  coverage: paritySummary,
});

function hasUnsafeOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.getOwnPropertyNames(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (hasUnsafeOwnKey(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function getSafeProp(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (FORBIDDEN_KEYS.has(key)) return undefined;
  if (!Object.hasOwn(obj, key)) return undefined;
  return obj[key];
}

function isForbiddenKeyString(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    FORBIDDEN_KEYS.has(value)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function sanitizeText(value, maxLength = JEDI_HOLOCRON_XP_LIMITS.maxTextLength) {
  if (typeof value !== 'string') {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'bigint') return value.toString();
    return '';
  }
  if (isForbiddenKeyString(value)) return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (isForbiddenKeyString(cleaned)) return '';
  const cap = Number.isInteger(maxLength) && maxLength > 0
    ? maxLength
    : JEDI_HOLOCRON_XP_LIMITS.maxTextLength;
  return cleaned.length > cap ? cleaned.slice(0, cap) : cleaned;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function toFiniteNumber(value) {
  if (typeof value !== 'number') return null;
  return Number.isFinite(value) ? value : null;
}

function toBoundedInt(value, fallback, min, max) {
  const n = toFiniteNumber(value);
  if (n === null) return fallback;
  return clamp(Math.trunc(n), min, max);
}

function normalizeSafeId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || isForbiddenKeyString(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key)) continue;
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function result(ok, reason = null, extra = null) {
  return Object.freeze(extra ? { ok, reason, ...extra } : { ok, reason });
}

export function calculateRankCost(disciplineId, targetRank) {
  if (typeof disciplineId !== 'string' || !Object.hasOwn(JEDI_XP_TREES, disciplineId)) {
    return null;
  }
  const tree = JEDI_XP_TREES[disciplineId];
  const rank = toFiniteNumber(targetRank);
  if (rank === null || !Number.isInteger(rank) || rank < 1 || rank > tree.maxRank) {
    return null;
  }
  return tree.rankCosts[rank - 1];
}

export function computeForceRegenRate({
  baseRegenPerSec = JEDI_HOLOCRON_XP_LIMITS.defaultBaseRegenPerSec,
  posture = 'standing',
  woundRatio = 0,
  visibility = 0,
  maxVisibility = JEDI_HOLOCRON_XP_LIMITS.maxVisibility,
} = {}) {
  const base = clamp(
    toFiniteNumber(baseRegenPerSec) ?? JEDI_HOLOCRON_XP_LIMITS.defaultBaseRegenPerSec,
    0,
    JEDI_HOLOCRON_XP_LIMITS.hardMaxRegenPerSec,
  );
  const safePosture = Object.hasOwn(FORCE_POSTURE_REGEN_MULTIPLIERS, posture)
    ? posture
    : 'standing';
  const postureMultiplier = FORCE_POSTURE_REGEN_MULTIPLIERS[safePosture];
  const safeWound = clamp(
    toFiniteNumber(woundRatio) ?? 0,
    0,
    JEDI_HOLOCRON_XP_LIMITS.maxWoundPenaltyRatio,
  );
  const woundMultiplier = 1 - safeWound;
  const safeMaxVis = clamp(
    toFiniteNumber(maxVisibility) ?? JEDI_HOLOCRON_XP_LIMITS.maxVisibility,
    1,
    100_000,
  );
  const safeVis = clamp(toFiniteNumber(visibility) ?? 0, 0, safeMaxVis);
  const visibilityMultiplier =
    1 - (safeVis / safeMaxVis) * JEDI_HOLOCRON_XP_LIMITS.maxVisibilityRegenPenalty;
  const effectiveRegenPerSec = base * postureMultiplier * woundMultiplier * visibilityMultiplier;

  return Object.freeze({
    baseRegenPerSec: base,
    posture: safePosture,
    postureMultiplier,
    woundRatio: safeWound,
    woundMultiplier,
    visibility: safeVis,
    maxVisibility: safeMaxVis,
    visibilityMultiplier,
    effectiveRegenPerSec,
  });
}

export function createJediHolocronXpRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxHints = toBoundedInt(
    getSafeProp(options, 'maxHints'),
    JEDI_HOLOCRON_XP_LIMITS.maxHints,
    1,
    128,
  );
  const maxHistory = toBoundedInt(
    getSafeProp(options, 'maxHistory'),
    JEDI_HOLOCRON_XP_LIMITS.maxHistory,
    1,
    256,
  );
  const maxSubscribers = toBoundedInt(
    getSafeProp(options, 'maxSubscribers'),
    JEDI_HOLOCRON_XP_LIMITS.maxSubscribers,
    1,
    256,
  );
  const xpCap = toBoundedInt(
    getSafeProp(options, 'xpCap'),
    JEDI_HOLOCRON_XP_LIMITS.defaultXpCap,
    1_000,
    JEDI_HOLOCRON_XP_LIMITS.hardMaxXpCap,
  );
  const jediMaxCharges = toBoundedInt(
    getSafeProp(options, 'jediMaxCharges'),
    HOLOCRON_SPECS.jedi.maxCharges,
    1,
    20,
  );
  const sithMaxCharges = toBoundedInt(
    getSafeProp(options, 'sithMaxCharges'),
    HOLOCRON_SPECS.sith.maxCharges,
    1,
    20,
  );
  const jediCooldownMs = toBoundedInt(
    getSafeProp(options, 'jediCooldownMs'),
    HOLOCRON_SPECS.jedi.cooldownMs,
    JEDI_HOLOCRON_XP_LIMITS.minCooldownMs,
    JEDI_HOLOCRON_XP_LIMITS.maxCooldownMs,
  );
  const sithCooldownMs = toBoundedInt(
    getSafeProp(options, 'sithCooldownMs'),
    HOLOCRON_SPECS.sith.cooldownMs,
    JEDI_HOLOCRON_XP_LIMITS.minCooldownMs,
    JEDI_HOLOCRON_XP_LIMITS.maxCooldownMs,
  );
  const maxVisibility = toBoundedInt(
    getSafeProp(options, 'maxVisibility'),
    JEDI_HOLOCRON_XP_LIMITS.maxVisibility,
    1,
    100_000,
  );

  const rawClock = getSafeProp(options, 'clock');
  const clockFn = typeof rawClock === 'function' ? rawClock : null;

  function readInitialClock() {
    const explicit = toFiniteNumber(getSafeProp(options, 'initialNowMs'))
      ?? toFiniteNumber(getSafeProp(options, 'nowMs'));
    if (explicit !== null) return explicit;
    if (clockFn) {
      const val = toFiniteNumber(clockFn());
      if (val !== null) return val;
    }
    return 0;
  }

  function readNow(explicitNowMs) {
    const explicit = toFiniteNumber(explicitNowMs);
    if (explicit !== null) return explicit;
    if (clockFn) {
      const val = toFiniteNumber(clockFn());
      if (val !== null) return val;
    }
    return state.nowMs;
  }

  const subscribers = new Set();
  let cooldownTracker = null;
  let state = null;

  function buildInitialState() {
    const nowMs = readInitialClock();
    cooldownTracker = new HudCooldownTracker({
      maxEntries: 32,
      clock: () => state?.nowMs ?? nowMs,
    });

    const initialDisciplineRaw = getSafeProp(options, 'initialDiscipline');
    const activeDiscipline =
      typeof initialDisciplineRaw === 'string' && Object.hasOwn(JEDI_XP_TREES, initialDisciplineRaw)
        ? initialDisciplineRaw
        : 'lightsaber';

    const initialForceMax = clamp(
      toFiniteNumber(getSafeProp(options, 'maxForcePower')) ?? JEDI_HOLOCRON_XP_LIMITS.defaultForceMax,
      1,
      JEDI_HOLOCRON_XP_LIMITS.hardMaxForcePool,
    );
    const initialForceCur = clamp(
      toFiniteNumber(getSafeProp(options, 'forcePower'))
        ?? Math.min(JEDI_HOLOCRON_XP_LIMITS.defaultForcePower, initialForceMax),
      0,
      initialForceMax,
    );
    const initialBaseRegen = clamp(
      toFiniteNumber(getSafeProp(options, 'baseRegenPerSec'))
        ?? JEDI_HOLOCRON_XP_LIMITS.defaultBaseRegenPerSec,
      0,
      JEDI_HOLOCRON_XP_LIMITS.hardMaxRegenPerSec,
    );
    const initialPostureRaw = getSafeProp(options, 'posture');
    const initialPosture =
      initialPostureRaw === 'sitting' || initialPostureRaw === 'standing'
        ? initialPostureRaw
        : 'standing';
    const initialWoundRatio = clamp(
      toFiniteNumber(getSafeProp(options, 'woundRatio')) ?? 0,
      0,
      JEDI_HOLOCRON_XP_LIMITS.maxWoundPenaltyRatio,
    );
    const initialVisibility = clamp(
      toFiniteNumber(getSafeProp(options, 'visibility')) ?? 0,
      0,
      maxVisibility,
    );
    const initialXp = clamp(
      Math.floor(toFiniteNumber(getSafeProp(options, 'initialXp')) ?? 0),
      0,
      xpCap,
    );

    const ranks = {};
    const earnedByTree = {};
    const spentByTree = {};
    for (let i = 0; i < JEDI_DISCIPLINES.length; i += 1) {
      const id = JEDI_DISCIPLINES[i];
      ranks[id] = 0;
      earnedByTree[id] = 0;
      spentByTree[id] = 0;
    }

    const jediInitCharges = toBoundedInt(
      getSafeProp(options, 'jediCharges'),
      Math.min(HOLOCRON_SPECS.jedi.defaultCharges, jediMaxCharges),
      0,
      jediMaxCharges,
    );
    const sithInitCharges = toBoundedInt(
      getSafeProp(options, 'sithCharges'),
      Math.min(HOLOCRON_SPECS.sith.defaultCharges, sithMaxCharges),
      0,
      sithMaxCharges,
    );

    return {
      nowMs,
      holocrons: {
        jedi: {
          type: 'jedi',
          charges: jediInitCharges,
          maxCharges: jediMaxCharges,
          cooldownMs: jediCooldownMs,
          cooldownGroup: HOLOCRON_SPECS.jedi.cooldownGroup,
          hintCursor: 0,
          activationCount: 0,
          lastWasReady: true,
        },
        sith: {
          type: 'sith',
          charges: sithInitCharges,
          maxCharges: sithMaxCharges,
          cooldownMs: sithCooldownMs,
          cooldownGroup: HOLOCRON_SPECS.sith.cooldownGroup,
          hintCursor: 0,
          activationCount: 0,
          lastWasReady: true,
        },
      },
      hintSeq: 0,
      hintQueue: [],
      consumedHistory: [],
      activeDiscipline,
      xp: {
        available: initialXp,
        spent: 0,
        totalEarned: initialXp,
        cap: xpCap,
        ranks,
        earnedByTree,
        spentByTree,
      },
      force: {
        current: initialForceCur,
        max: initialForceMax,
        baseRegenPerSec: initialBaseRegen,
        posture: initialPosture,
        previousPosture: initialPosture,
        woundRatio: initialWoundRatio,
        visibility: initialVisibility,
      },
      meditation: {
        state: 'idle',
        startedAtMs: null,
        endsAtMs: null,
        durationMs: 0,
        elapsedMs: 0,
        xpTickRatePerSec: JEDI_HOLOCRON_XP_LIMITS.defaultMeditationXpPerSec,
        xpAccrued: 0,
        forceRestored: 0,
        completedCount: 0,
        interruptedCount: 0,
        stopReason: null,
      },
      history: [],
      eventSeq: 0,
      stats: {
        holocronActivations: 0,
        hintsConsumed: 0,
        xpGainsRecorded: 0,
        xpSpendsCompleted: 0,
        meditationsCompleted: 0,
        meditationsInterrupted: 0,
        ticksProcessed: 0,
      },
    };
  }

  state = buildInitialState();

  function pushBounded(list, entry, cap) {
    list.push(entry);
    while (list.length > cap) {
      list.shift();
    }
  }

  function recordEvent(kind, detail, atMs = state.nowMs) {
    state.eventSeq += 1;
    pushBounded(
      state.history,
      {
        seq: state.eventSeq,
        kind: sanitizeText(kind, 32) || 'event',
        detail: sanitizeText(detail, 128),
        atMs,
      },
      maxHistory,
    );
  }

  function getRegenSnapshot() {
    return computeForceRegenRate({
      baseRegenPerSec: state.force.baseRegenPerSec,
      posture: state.force.posture,
      woundRatio: state.force.woundRatio,
      visibility: state.force.visibility,
      maxVisibility,
    });
  }

  function applyXpGainInternal(rawAmount) {
    const remainingCap = Math.max(0, state.xp.cap - state.xp.available);
    const applied = Math.min(rawAmount, remainingCap);
    const overflow = Math.max(0, rawAmount - applied);
    state.xp.available += applied;
    state.xp.totalEarned += applied;
    state.xp.earnedByTree[state.activeDiscipline] += applied;
    return { applied, overflow, capped: state.xp.available >= state.xp.cap };
  }

  function buildSnapshot(explicitNowMs) {
    const targetNow = explicitNowMs !== undefined ? toFiniteNumber(explicitNowMs) : null;
    const t = targetNow !== null && targetNow >= state.nowMs ? targetNow : state.nowMs;

    const jediCd = cooldownTracker.getState(state.holocrons.jedi.cooldownGroup, { now: t });
    const sithCd = cooldownTracker.getState(state.holocrons.sith.cooldownGroup, { now: t });
    const regen = getRegenSnapshot();

    const med = state.meditation;
    const medRemainingMs = med.state === 'channeling' && med.endsAtMs !== null
      ? Math.max(0, med.endsAtMs - state.nowMs)
      : 0;
    const medProgressRatio = med.durationMs > 0
      ? clamp(med.elapsedMs / med.durationMs, 0, 1)
      : 0;

    const trees = JEDI_DISCIPLINES.map((id) => {
      const spec = JEDI_XP_TREES[id];
      const rank = state.xp.ranks[id];
      const nextRankCost = rank < spec.maxRank ? spec.rankCosts[rank] : null;
      const totalCost = spec.rankCosts.reduce((sum, c) => sum + c, 0);
      return {
        id: spec.id,
        label: spec.label,
        role: spec.role,
        rank,
        maxRank: spec.maxRank,
        rankCosts: [...spec.rankCosts],
        nextRankCost,
        totalCost,
        spentOnTree: state.xp.spentByTree[id],
        earnedOnTree: state.xp.earnedByTree[id],
        canAffordNext: nextRankCost !== null && state.xp.available >= nextRankCost,
      };
    });

    const forceRatio = state.force.max > 0 ? clamp(state.force.current / state.force.max, 0, 1) : 0;

    return deepFreeze({
      nowMs: state.nowMs,
      wiring: JEDI_HOLOCRON_PARITY_WIRING,
      holocrons: {
        jedi: {
          type: 'jedi',
          label: HOLOCRON_SPECS.jedi.label,
          alignmentBias: HOLOCRON_SPECS.jedi.alignmentBias,
          charges: state.holocrons.jedi.charges,
          maxCharges: state.holocrons.jedi.maxCharges,
          cooldownMs: state.holocrons.jedi.cooldownMs,
          remainingMs: jediCd.remainingMs,
          ready: jediCd.ready,
          swgProgressPercent: jediCd.swgProgressPercent,
          activationCount: state.holocrons.jedi.activationCount,
        },
        sith: {
          type: 'sith',
          label: HOLOCRON_SPECS.sith.label,
          alignmentBias: HOLOCRON_SPECS.sith.alignmentBias,
          charges: state.holocrons.sith.charges,
          maxCharges: state.holocrons.sith.maxCharges,
          cooldownMs: state.holocrons.sith.cooldownMs,
          remainingMs: sithCd.remainingMs,
          ready: sithCd.ready,
          swgProgressPercent: sithCd.swgProgressPercent,
          activationCount: state.holocrons.sith.activationCount,
        },
      },
      hints: {
        active: state.hintQueue[0] ? { ...state.hintQueue[0] } : null,
        queue: state.hintQueue.map((h) => ({ ...h })),
        queueLength: state.hintQueue.length,
        maxHints,
        consumedCount: state.stats.hintsConsumed,
        consumedHistory: state.consumedHistory.map((h) => ({ ...h })),
      },
      discipline: {
        active: state.activeDiscipline,
        available: JEDI_DISCIPLINES,
      },
      xp: {
        available: state.xp.available,
        spent: state.xp.spent,
        totalEarned: state.xp.totalEarned,
        cap: state.xp.cap,
        remainingCap: Math.max(0, state.xp.cap - state.xp.available),
        capped: state.xp.available >= state.xp.cap,
        trees,
      },
      force: {
        current: state.force.current,
        max: state.force.max,
        ratio: forceRatio,
        percent: Math.round(forceRatio * 100),
        posture: state.force.posture,
        baseRegenPerSec: regen.baseRegenPerSec,
        postureMultiplier: regen.postureMultiplier,
        woundRatio: regen.woundRatio,
        woundMultiplier: regen.woundMultiplier,
        visibility: regen.visibility,
        maxVisibility: regen.maxVisibility,
        visibilityMultiplier: regen.visibilityMultiplier,
        effectiveRegenPerSec: regen.effectiveRegenPerSec,
        isFull: state.force.current >= state.force.max,
      },
      meditation: {
        state: med.state,
        startedAtMs: med.startedAtMs,
        endsAtMs: med.endsAtMs,
        durationMs: med.durationMs,
        elapsedMs: med.elapsedMs,
        remainingMs: medRemainingMs,
        progressRatio: medProgressRatio,
        progressPercent: Math.round(medProgressRatio * 100),
        xpTickRatePerSec: med.xpTickRatePerSec,
        xpAccrued: med.xpAccrued,
        forceRestored: med.forceRestored,
        completedCount: med.completedCount,
        interruptedCount: med.interruptedCount,
        stopReason: med.stopReason,
      },
      history: state.history.map((e) => ({ ...e })),
      stats: { ...state.stats },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(state.nowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state remains consistent.
      }
    }
  }

  function activateHolocron(type, activateOpts = {}) {
    if (typeof type !== 'string' || isForbiddenKeyString(type) || !Object.hasOwn(HOLOCRON_SPECS, type)) {
      return result(false, 'invalid_holocron');
    }
    if (activateOpts !== undefined && activateOpts !== null && !isPlainObject(activateOpts)) {
      return result(false, 'invalid_options');
    }
    const optsObj = activateOpts ?? {};
    const explicitNow = getSafeProp(optsObj, 'nowMs');
    if (explicitNow !== undefined && toFiniteNumber(explicitNow) === null) {
      return result(false, 'invalid_timestamp');
    }
    const t = readNow(explicitNow);
    if (t < state.nowMs) {
      return result(false, 'non_monotonic_timestamp');
    }
    state.nowMs = t;

    const slot = state.holocrons[type];
    const spec = HOLOCRON_SPECS[type];
    const cdState = cooldownTracker.getState(slot.cooldownGroup, { now: t });
    if (!cdState.ready) {
      return result(false, 'cooldown', {
        holocron: type,
        remainingMs: cdState.remainingMs,
      });
    }
    if (slot.charges <= 0) {
      return result(false, 'no_charges', {
        holocron: type,
        chargesRemaining: 0,
      });
    }

    slot.charges -= 1;
    slot.activationCount += 1;
    slot.lastWasReady = false;
    state.stats.holocronActivations += 1;
    cooldownTracker.start(slot.cooldownGroup, slot.cooldownMs, { now: t });

    const requestedHintId = getSafeProp(optsObj, 'hintId');
    let template = null;
    if (requestedHintId !== undefined) {
      const safeId = normalizeSafeId(requestedHintId);
      if (!safeId || !HINT_BY_ID.has(safeId)) {
        return result(false, 'invalid_hint');
      }
      template = HINT_BY_ID.get(safeId);
    } else {
      const hintId = spec.hintIds[slot.hintCursor % spec.hintIds.length];
      slot.hintCursor += 1;
      template = HINT_BY_ID.get(hintId);
    }

    const customMsg = getSafeProp(optsObj, 'message');
    const safeMsg = customMsg !== undefined
      ? sanitizeText(customMsg, JEDI_HOLOCRON_XP_LIMITS.maxTextLength) || template.message
      : template.message;

    state.hintSeq += 1;
    const hintEntry = {
      id: `${template.id}_${state.hintSeq}`,
      templateId: template.id,
      holocronType: type,
      profession: template.profession,
      category: template.category,
      message: safeMsg,
      xpReward: template.xpReward,
      forceBonus: template.forceBonus,
      grantedAtMs: t,
    };

    pushBounded(state.hintQueue, hintEntry, maxHints);
    const forceBefore = state.force.current;
    state.force.current = clamp(state.force.current + hintEntry.forceBonus, 0, state.force.max);
    const forceGranted = state.force.current - forceBefore;

    recordEvent('holocron_activate', `${spec.label}: ${hintEntry.profession}`, t);
    notify();

    return result(true, null, {
      holocron: type,
      chargesRemaining: slot.charges,
      cooldownMs: slot.cooldownMs,
      forceGranted,
      hint: deepFreeze({ ...hintEntry }),
      queueLength: state.hintQueue.length,
    });
  }

  function consumeHint(hintId) {
    if (state.hintQueue.length === 0) {
      return result(false, 'no_hints');
    }

    let index = 0;
    if (hintId !== undefined && hintId !== null) {
      if (typeof hintId !== 'string' || isForbiddenKeyString(hintId)) {
        return result(false, 'invalid_hint_id');
      }
      const safeId = sanitizeText(hintId, 64);
      if (!safeId) return result(false, 'invalid_hint_id');
      index = state.hintQueue.findIndex((h) => h.id === safeId || h.templateId === safeId);
      if (index < 0) return result(false, 'hint_not_found');
    }

    const [removed] = state.hintQueue.splice(index, 1);
    const xpOutcome = applyXpGainInternal(removed.xpReward);
    state.stats.hintsConsumed += 1;

    const consumedEntry = {
      ...removed,
      consumedAtMs: state.nowMs,
      xpAwarded: xpOutcome.applied,
    };
    pushBounded(state.consumedHistory, consumedEntry, maxHistory);
    recordEvent('hint_consume', `Consumed ${removed.profession} hint (+${xpOutcome.applied} XP)`);
    notify();

    return result(true, null, {
      hint: deepFreeze({ ...consumedEntry }),
      xpAwarded: xpOutcome.applied,
      xpOverflow: xpOutcome.overflow,
      queueLength: state.hintQueue.length,
    });
  }

  function setDiscipline(disciplineId) {
    if (
      typeof disciplineId !== 'string'
      || isForbiddenKeyString(disciplineId)
      || !Object.hasOwn(JEDI_XP_TREES, disciplineId)
    ) {
      return result(false, 'invalid_discipline');
    }
    state.activeDiscipline = disciplineId;
    recordEvent('discipline_set', `Active discipline: ${JEDI_XP_TREES[disciplineId].label}`);
    notify();
    return result(true, null, { discipline: disciplineId });
  }

  function recordXpGain(amount, sourceOrOpts) {
    const gain = toFiniteNumber(amount);
    if (gain === null || gain <= 0) {
      return result(false, 'invalid_amount');
    }
    let source = 'combat';
    let targetDiscipline = state.activeDiscipline;

    if (typeof sourceOrOpts === 'string') {
      if (isForbiddenKeyString(sourceOrOpts)) return result(false, 'invalid_source');
      source = sanitizeText(sourceOrOpts, 64) || 'combat';
    } else if (sourceOrOpts !== undefined && sourceOrOpts !== null) {
      if (!isPlainObject(sourceOrOpts)) return result(false, 'invalid_options');
      const rawSource = getSafeProp(sourceOrOpts, 'source');
      if (rawSource !== undefined) {
        if (typeof rawSource !== 'string' || isForbiddenKeyString(rawSource)) {
          return result(false, 'invalid_source');
        }
        source = sanitizeText(rawSource, 64) || 'combat';
      }
      const rawDisc = getSafeProp(sourceOrOpts, 'discipline');
      if (rawDisc !== undefined) {
        if (typeof rawDisc !== 'string' || !Object.hasOwn(JEDI_XP_TREES, rawDisc)) {
          return result(false, 'invalid_discipline');
        }
        targetDiscipline = rawDisc;
      }
    }

    const floored = Math.floor(gain);
    if (floored <= 0) {
      return result(false, 'invalid_amount');
    }

    const remainingCap = Math.max(0, state.xp.cap - state.xp.available);
    const applied = Math.min(floored, remainingCap);
    const overflow = Math.max(0, floored - applied);
    state.xp.available += applied;
    state.xp.totalEarned += applied;
    state.xp.earnedByTree[targetDiscipline] += applied;
    state.stats.xpGainsRecorded += 1;

    const capped = state.xp.available >= state.xp.cap;
    recordEvent(
      'xp_gain',
      `+${applied} XP (${source})${overflow > 0 ? ` [${overflow} capped]` : ''}`,
    );
    notify();

    return result(true, null, {
      discipline: targetDiscipline,
      source,
      requested: floored,
      applied,
      overflow,
      available: state.xp.available,
      cap: state.xp.cap,
      capped,
    });
  }

  function spendXp(disciplineId, targetRank) {
    if (
      typeof disciplineId !== 'string'
      || isForbiddenKeyString(disciplineId)
      || !Object.hasOwn(JEDI_XP_TREES, disciplineId)
    ) {
      return result(false, 'invalid_discipline');
    }

    const tree = JEDI_XP_TREES[disciplineId];
    const currentRank = state.xp.ranks[disciplineId];
    if (currentRank >= tree.maxRank) {
      return result(false, 'max_rank', { discipline: disciplineId, rank: currentRank });
    }

    let nextRank = currentRank + 1;
    if (targetRank !== undefined) {
      const parsed = toFiniteNumber(targetRank);
      if (parsed === null || !Number.isInteger(parsed)) {
        return result(false, 'invalid_rank');
      }
      if (parsed <= currentRank || parsed > tree.maxRank) {
        return result(false, 'invalid_rank', { currentRank, maxRank: tree.maxRank });
      }
      nextRank = parsed;
    }

    let totalCost = 0;
    for (let r = currentRank + 1; r <= nextRank; r += 1) {
      totalCost += tree.rankCosts[r - 1];
    }

    if (state.xp.available < totalCost) {
      return result(false, 'insufficient_xp', {
        discipline: disciplineId,
        cost: totalCost,
        available: state.xp.available,
      });
    }

    state.xp.available -= totalCost;
    state.xp.spent += totalCost;
    state.xp.spentByTree[disciplineId] += totalCost;
    state.xp.ranks[disciplineId] = nextRank;
    state.stats.xpSpendsCompleted += 1;

    recordEvent(
      'xp_spend',
      `${tree.label} rank ${currentRank} -> ${nextRank} (-${totalCost} XP)`,
    );
    notify();

    return result(true, null, {
      discipline: disciplineId,
      fromRank: currentRank,
      toRank: nextRank,
      cost: totalCost,
      available: state.xp.available,
      spent: state.xp.spent,
    });
  }

  function interruptMeditationInternal(stopReason, atMs) {
    if (state.meditation.state !== 'channeling') return false;
    state.meditation.state = 'interrupted';
    state.meditation.stopReason = sanitizeText(stopReason, 48) || 'cancelled';
    state.meditation.interruptedCount += 1;
    state.stats.meditationsInterrupted += 1;
    state.force.posture = state.force.previousPosture === 'sitting' ? 'sitting' : 'standing';
    recordEvent('meditation_interrupt', `Meditation interrupted (${state.meditation.stopReason})`, atMs);
    return true;
  }

  function startMeditation(medOpts = {}) {
    if (medOpts !== undefined && medOpts !== null && !isPlainObject(medOpts)) {
      return result(false, 'invalid_options');
    }
    if (state.meditation.state === 'channeling') {
      return result(false, 'already_channeling');
    }
    const optsObj = medOpts ?? {};

    const rawDuration = getSafeProp(optsObj, 'durationMs');
    let durationMs = JEDI_HOLOCRON_XP_LIMITS.defaultMeditationDurationMs;
    if (rawDuration !== undefined) {
      const parsed = toFiniteNumber(rawDuration);
      if (parsed === null || parsed <= 0) return result(false, 'invalid_duration');
      durationMs = clamp(
        Math.trunc(parsed),
        JEDI_HOLOCRON_XP_LIMITS.minMeditationDurationMs,
        JEDI_HOLOCRON_XP_LIMITS.maxMeditationDurationMs,
      );
    }

    const rawXpRate = getSafeProp(optsObj, 'xpTickRatePerSec');
    let xpTickRatePerSec = JEDI_HOLOCRON_XP_LIMITS.defaultMeditationXpPerSec;
    if (rawXpRate !== undefined) {
      const parsed = toFiniteNumber(rawXpRate);
      if (parsed === null || parsed < 0) return result(false, 'invalid_xp_rate');
      xpTickRatePerSec = clamp(parsed, 0, JEDI_HOLOCRON_XP_LIMITS.maxMeditationXpPerSec);
    }

    const rawNow = getSafeProp(optsObj, 'nowMs');
    if (rawNow !== undefined && toFiniteNumber(rawNow) === null) {
      return result(false, 'invalid_timestamp');
    }
    const t = readNow(rawNow);
    if (t < state.nowMs) {
      return result(false, 'non_monotonic_timestamp');
    }
    state.nowMs = t;

    state.force.previousPosture = state.force.posture === 'sitting' ? 'sitting' : 'standing';
    state.force.posture = 'meditating';

    state.meditation.state = 'channeling';
    state.meditation.startedAtMs = t;
    state.meditation.endsAtMs = t + durationMs;
    state.meditation.durationMs = durationMs;
    state.meditation.elapsedMs = 0;
    state.meditation.xpTickRatePerSec = xpTickRatePerSec;
    state.meditation.xpAccrued = 0;
    state.meditation.forceRestored = 0;
    state.meditation.stopReason = null;

    const regen = getRegenSnapshot();
    recordEvent('meditation_start', `Meditation started (${Math.round(durationMs / 1000)}s)`, t);
    notify();

    return result(true, null, {
      state: 'channeling',
      startedAtMs: t,
      endsAtMs: state.meditation.endsAtMs,
      durationMs,
      posture: 'meditating',
      effectiveRegenPerSec: regen.effectiveRegenPerSec,
    });
  }

  function stopMeditation(reason = 'cancelled') {
    if (state.meditation.state !== 'channeling') {
      return result(false, 'not_channeling', { state: state.meditation.state });
    }
    const safeReason = typeof reason === 'string' && !isForbiddenKeyString(reason)
      ? sanitizeText(reason, 48) || 'cancelled'
      : 'cancelled';
    interruptMeditationInternal(safeReason, state.nowMs);
    notify();

    return result(true, null, {
      state: 'interrupted',
      stopReason: state.meditation.stopReason,
      elapsedMs: state.meditation.elapsedMs,
      xpAccrued: state.meditation.xpAccrued,
      forceRestored: state.meditation.forceRestored,
      posture: state.force.posture,
    });
  }

  function setForcePool(first, second) {
    let interrupted = false;

    if (typeof first === 'number' || second !== undefined) {
      if (first !== undefined) {
        const cur = toFiniteNumber(first);
        if (cur === null || cur < 0) return result(false, 'invalid_force');
        if (second !== undefined) {
          const max = toFiniteNumber(second);
          if (max === null || max <= 0) return result(false, 'invalid_force_max');
          state.force.max = clamp(max, 1, JEDI_HOLOCRON_XP_LIMITS.hardMaxForcePool);
        }
        state.force.current = clamp(cur, 0, state.force.max);
      } else if (second !== undefined) {
        const max = toFiniteNumber(second);
        if (max === null || max <= 0) return result(false, 'invalid_force_max');
        state.force.max = clamp(max, 1, JEDI_HOLOCRON_XP_LIMITS.hardMaxForcePool);
        state.force.current = clamp(state.force.current, 0, state.force.max);
      }
    } else if (isPlainObject(first)) {
      const rawMax = getSafeProp(first, 'max');
      const rawCur = getSafeProp(first, 'current');
      const rawRegen = getSafeProp(first, 'baseRegenPerSec');
      const rawPosture = getSafeProp(first, 'posture');
      const rawWound = getSafeProp(first, 'woundRatio');
      const rawVis = getSafeProp(first, 'visibility');

      if (rawMax !== undefined) {
        const max = toFiniteNumber(rawMax);
        if (max === null || max <= 0) return result(false, 'invalid_force_max');
      }
      if (rawCur !== undefined) {
        const cur = toFiniteNumber(rawCur);
        if (cur === null || cur < 0) return result(false, 'invalid_force');
      }
      if (rawRegen !== undefined) {
        const r = toFiniteNumber(rawRegen);
        if (r === null || r < 0) return result(false, 'invalid_regen_rate');
      }
      if (rawWound !== undefined) {
        const w = toFiniteNumber(rawWound);
        if (w === null || w < 0) return result(false, 'invalid_wound_ratio');
      }
      if (rawVis !== undefined) {
        const v = toFiniteNumber(rawVis);
        if (v === null || v < 0) return result(false, 'invalid_visibility');
      }
      if (rawPosture !== undefined) {
        if (
          typeof rawPosture !== 'string'
          || isForbiddenKeyString(rawPosture)
          || !FORCE_POSTURES.includes(rawPosture)
        ) {
          return result(false, 'invalid_posture');
        }
      }

      if (rawMax !== undefined) {
        state.force.max = clamp(toFiniteNumber(rawMax), 1, JEDI_HOLOCRON_XP_LIMITS.hardMaxForcePool);
      }
      if (rawCur !== undefined) {
        state.force.current = clamp(toFiniteNumber(rawCur), 0, state.force.max);
      } else {
        state.force.current = clamp(state.force.current, 0, state.force.max);
      }
      if (rawRegen !== undefined) {
        state.force.baseRegenPerSec = clamp(
          toFiniteNumber(rawRegen),
          0,
          JEDI_HOLOCRON_XP_LIMITS.hardMaxRegenPerSec,
        );
      }
      if (rawWound !== undefined) {
        state.force.woundRatio = clamp(
          toFiniteNumber(rawWound),
          0,
          JEDI_HOLOCRON_XP_LIMITS.maxWoundPenaltyRatio,
        );
      }
      if (rawVis !== undefined) {
        state.force.visibility = clamp(toFiniteNumber(rawVis), 0, maxVisibility);
      }
      if (rawPosture !== undefined) {
        if (state.meditation.state === 'channeling' && rawPosture !== 'meditating') {
          state.force.previousPosture = rawPosture;
          interrupted = interruptMeditationInternal('posture_change', state.nowMs);
        } else {
          state.force.posture = rawPosture;
          if (rawPosture !== 'meditating') {
            state.force.previousPosture = rawPosture;
          }
        }
      }
    } else {
      return result(false, 'invalid_force_payload');
    }

    const regen = getRegenSnapshot();
    notify();
    return result(true, null, {
      current: state.force.current,
      max: state.force.max,
      posture: state.force.posture,
      woundRatio: regen.woundRatio,
      visibility: regen.visibility,
      effectiveRegenPerSec: regen.effectiveRegenPerSec,
      meditationInterrupted: interrupted,
    });
  }

  function tick(nowMs) {
    const targetNow = readNow(nowMs);
    if (!Number.isFinite(targetNow) || targetNow < state.nowMs) {
      return buildSnapshot(state.nowMs);
    }

    const prevNow = state.nowMs;
    const deltaMs = targetNow - prevNow;
    const deltaSec = deltaMs / 1000;
    state.nowMs = targetNow;
    state.stats.ticksProcessed += 1;

    let changed = false;
    const prevForce = state.force.current;
    const prevXp = state.xp.available;
    const prevMedState = state.meditation.state;

    if (state.meditation.state === 'channeling' && state.meditation.endsAtMs !== null) {
      const remainingBefore = Math.max(0, state.meditation.endsAtMs - prevNow);
      const medDeltaMs = Math.min(deltaMs, remainingBefore);
      const medDeltaSec = medDeltaMs / 1000;
      const postDeltaSec = Math.max(0, deltaSec - medDeltaSec);

      const medRegen = computeForceRegenRate({
        baseRegenPerSec: state.force.baseRegenPerSec,
        posture: 'meditating',
        woundRatio: state.force.woundRatio,
        visibility: state.force.visibility,
        maxVisibility,
      }).effectiveRegenPerSec;

      if (medDeltaMs > 0) {
        state.meditation.elapsedMs = Math.min(
          state.meditation.durationMs,
          state.meditation.elapsedMs + medDeltaMs,
        );
        const restored = Math.min(
          state.force.max - state.force.current,
          medRegen * medDeltaSec,
        );
        if (restored > 0) {
          state.force.current = clamp(state.force.current + restored, 0, state.force.max);
          state.meditation.forceRestored += restored;
        }
        const xpGain = Math.floor(medDeltaSec * state.meditation.xpTickRatePerSec);
        if (xpGain > 0) {
          const outcome = applyXpGainInternal(xpGain);
          state.meditation.xpAccrued += outcome.applied;
        }
        changed = true;
      }

      if (targetNow >= state.meditation.endsAtMs) {
        state.meditation.state = 'completed';
        state.meditation.elapsedMs = state.meditation.durationMs;
        state.meditation.completedCount += 1;
        state.stats.meditationsCompleted += 1;
        state.force.posture = state.force.previousPosture === 'sitting' ? 'sitting' : 'standing';
        recordEvent(
          'meditation_complete',
          `Meditation complete (+${state.meditation.xpAccrued} XP)`,
          targetNow,
        );
        changed = true;

        if (postDeltaSec > 0) {
          const postRegen = getRegenSnapshot().effectiveRegenPerSec;
          state.force.current = clamp(
            state.force.current + postRegen * postDeltaSec,
            0,
            state.force.max,
          );
        }
      }
    } else if (deltaSec > 0) {
      const regen = getRegenSnapshot().effectiveRegenPerSec;
      if (regen > 0 && state.force.current < state.force.max) {
        state.force.current = clamp(state.force.current + regen * deltaSec, 0, state.force.max);
      }
    }

    for (let i = 0; i < HOLOCRON_TYPES.length; i += 1) {
      const key = HOLOCRON_TYPES[i];
      const slot = state.holocrons[key];
      const cdState = cooldownTracker.getState(slot.cooldownGroup, { now: targetNow });
      if (cdState.ready !== slot.lastWasReady) {
        slot.lastWasReady = cdState.ready;
        changed = true;
      }
    }

    if (
      changed
      || state.force.current !== prevForce
      || state.xp.available !== prevXp
      || state.meditation.state !== prevMedState
    ) {
      notify();
    }

    return buildSnapshot(targetNow);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
      return () => false;
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      return subscribers.delete(fn);
    };
  }

  function reset() {
    state = buildInitialState();
    notify();
    return buildSnapshot(state.nowMs);
  }

  return Object.freeze({
    activateHolocron,
    consumeHint,
    setDiscipline,
    recordXpGain,
    spendXp,
    startMeditation,
    stopMeditation,
    setForcePool,
    tick,
    getSnapshot: (nowMs) => buildSnapshot(nowMs),
    subscribe,
    reset,
  });
}

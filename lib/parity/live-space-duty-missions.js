// Live JTL Space Duty Missions, Escalation Tiers & Patrol Hitter runtime.
// Pure, zero-host-path ESM (browser/Node-safe, no DOM globals).
//
// Wires directly to existing lib/parity/ exports:
//   - space-messages.js            (SPACE_MESSAGE_OPCODES, SpaceFlightTracker, parseSpaceMessage)
//   - ui-mediators-space-custom.js (SWG_HYPERSPACE_ZONES)
//   - ui-mediators.js              (SAFE_KEY_RE)
//   - index.js                     (parseParityMessage, getParityWireOwner)

import { getParityWireOwner, parseParityMessage } from './index.js';
import {
  SPACE_MESSAGE_OPCODES,
  SpaceFlightTracker,
  parseSpaceMessage,
} from './space-messages.js';
import { SWG_HYPERSPACE_ZONES } from './ui-mediators-space-custom.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export { SWG_HYPERSPACE_ZONES };

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);

const HYPERSPACE_ZONE_SET = new Set(SWG_HYPERSPACE_ZONES);
const TRACKER_MESSAGE_NAMES = Object.freeze([
  'HyperspaceMessage',
  'ShipUpdateTransformMessage',
  'ShipUpdateTransformCollisionMessage',
  'CreateMissileMessage',
  'UpdateMissileMessage',
  'CreateNebulaLightningMessage',
  'DestroyShipMessage',
  'DestroyShipComponentMessage',
]);

export const SPACE_DUTY_LIMITS = Object.freeze({
  minTier: 1,
  maxTier: 5,
  wavesPerTierStep: 2,
  waveScaleStep: 0.15,
  streakBonusStepPct: 10,
  maxStreakBonusPct: 100,
  maxStreak: 50,
  maxWaveNo: 100,
  maxKillsPerWave: 500,
  maxCreditsPerWave: 1_000_000,
  maxWaveHistory: 100,
  defaultMaxHistory: 50,
  maxAllowedHistory: 200,
  maxSubscribers: 64,
  maxElapsedMs: 86_400_000,
  maxLabelLength: 64,
  hullCriticalThresholdPct: 25,
  failureXpRetentionRatio: 0.25,
});

export const SPACE_DUTY_MISSION_TYPES = Object.freeze([
  'destroy',
  'patrol',
  'escort',
  'rescue',
  'inspection',
]);

export const SPACE_DUTY_MISSION_CATALOG = Object.freeze([
  Object.freeze({
    key: 'destroy',
    label: 'Destroy Duty',
    description: 'Eliminate escalating hostile fighter wings and heavy interceptors.',
    baseCredits: 1_200,
    baseXp: 350,
    creditPerKill: 180,
    xpPerKill: 65,
    baseTargets: 4,
    parTimeSec: 120,
  }),
  Object.freeze({
    key: 'patrol',
    label: 'Patrol Duty',
    description: 'Sweep sector beacons and intercept incoming raider patrols.',
    baseCredits: 1_000,
    baseXp: 320,
    creditPerKill: 150,
    xpPerKill: 60,
    baseTargets: 3,
    parTimeSec: 150,
  }),
  Object.freeze({
    key: 'escort',
    label: 'Escort Duty',
    description: 'Screen friendly freighters along contested hyperspace lanes.',
    baseCredits: 1_450,
    baseXp: 420,
    creditPerKill: 195,
    xpPerKill: 75,
    baseTargets: 4,
    parTimeSec: 180,
  }),
  Object.freeze({
    key: 'rescue',
    label: 'Rescue Duty',
    description: 'Recover disabled escape pods while holding off ambush flights.',
    baseCredits: 1_350,
    baseXp: 400,
    creditPerKill: 170,
    xpPerKill: 70,
    baseTargets: 3,
    parTimeSec: 165,
  }),
  Object.freeze({
    key: 'inspection',
    label: 'Inspection Duty',
    description: 'Scan cargo convoys for contraband and engage hostile smugglers.',
    baseCredits: 1_100,
    baseXp: 360,
    creditPerKill: 160,
    xpPerKill: 68,
    baseTargets: 3,
    parTimeSec: 140,
  }),
]);

const MISSION_BY_KEY = new Map(SPACE_DUTY_MISSION_CATALOG.map((entry) => [entry.key, entry]));

export const SPACE_DUTY_TIER_TABLE = Object.freeze([
  Object.freeze({
    tier: 1,
    label: 'Tier 1',
    hazardRating: 'Standard',
    creditMultiplier: 1.0,
    xpMultiplier: 1.0,
    enemyScale: 1.0,
    waveBonusCredits: 0,
  }),
  Object.freeze({
    tier: 2,
    label: 'Tier 2',
    hazardRating: 'Elevated',
    creditMultiplier: 1.35,
    xpMultiplier: 1.25,
    enemyScale: 1.3,
    waveBonusCredits: 250,
  }),
  Object.freeze({
    tier: 3,
    label: 'Tier 3',
    hazardRating: 'High',
    creditMultiplier: 1.75,
    xpMultiplier: 1.55,
    enemyScale: 1.65,
    waveBonusCredits: 600,
  }),
  Object.freeze({
    tier: 4,
    label: 'Tier 4',
    hazardRating: 'Severe',
    creditMultiplier: 2.25,
    xpMultiplier: 1.95,
    enemyScale: 2.05,
    waveBonusCredits: 1_100,
  }),
  Object.freeze({
    tier: 5,
    label: 'Tier 5',
    hazardRating: 'Apex',
    creditMultiplier: 3.0,
    xpMultiplier: 2.5,
    enemyScale: 2.5,
    waveBonusCredits: 1_800,
  }),
]);

function round2(value) {
  return Math.round(value * 100) / 100;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function getTierInfo(tier) {
  const idx = clamp(Math.trunc(tier), SPACE_DUTY_LIMITS.minTier, SPACE_DUTY_LIMITS.maxTier) - 1;
  return SPACE_DUTY_TIER_TABLE[idx];
}

function buildWireMetadata() {
  const owners = Object.create(null);
  const opcodes = Object.create(null);
  for (let i = 0; i < TRACKER_MESSAGE_NAMES.length; i += 1) {
    const name = TRACKER_MESSAGE_NAMES[i];
    if (!isSafeKey(name)) continue;
    opcodes[name] = SPACE_MESSAGE_OPCODES[name];
    owners[name] = getParityWireOwner(name) ?? 'space-messages';
  }
  return deepFreeze({
    opcodes,
    owners,
    messageNames: [...TRACKER_MESSAGE_NAMES],
  });
}

const STATIC_WIRE_METADATA = buildWireMetadata();

export function computeDutyEscalation(missionType, startingTier, waveNo) {
  if (!isSafeKey(missionType) || !MISSION_BY_KEY.has(missionType)) {
    return null;
  }
  if (!isFiniteNumber(startingTier) || !Number.isInteger(startingTier)) return null;
  if (startingTier < SPACE_DUTY_LIMITS.minTier || startingTier > SPACE_DUTY_LIMITS.maxTier) return null;
  if (!isFiniteNumber(waveNo) || !Number.isInteger(waveNo)) return null;
  if (waveNo < 1 || waveNo > SPACE_DUTY_LIMITS.maxWaveNo) return null;

  const spec = MISSION_BY_KEY.get(missionType);
  const stepUps = Math.floor((waveNo - 1) / SPACE_DUTY_LIMITS.wavesPerTierStep);
  const effectiveTier = Math.min(SPACE_DUTY_LIMITS.maxTier, startingTier + stepUps);
  const tierInfo = getTierInfo(effectiveTier);
  const waveMultiplier = round2(1 + (waveNo - 1) * SPACE_DUTY_LIMITS.waveScaleStep);
  const expectedTargets = Math.max(1, Math.round(spec.baseTargets * tierInfo.enemyScale * (1 + (waveNo - 1) * 0.1)));
  const projectedBaseCredits = Math.round(spec.baseCredits * tierInfo.creditMultiplier * waveMultiplier + tierInfo.waveBonusCredits);
  const projectedBaseXp = Math.round(spec.baseXp * tierInfo.xpMultiplier * waveMultiplier);

  return deepFreeze({
    missionType,
    startingTier,
    effectiveTier,
    waveNo,
    hazardRating: tierInfo.hazardRating,
    creditMultiplier: tierInfo.creditMultiplier,
    xpMultiplier: tierInfo.xpMultiplier,
    enemyScale: tierInfo.enemyScale,
    waveMultiplier,
    waveBonusCredits: tierInfo.waveBonusCredits,
    expectedTargets,
    projectedBaseCredits,
    projectedBaseXp,
  });
}

export function computeDutyPayout({
  missionType,
  startingTier = 1,
  waveNo = 1,
  kills = 0,
  credits,
  streak = 1,
} = {}) {
  const esc = computeDutyEscalation(missionType, startingTier, waveNo);
  if (!esc) return null;
  if (!isFiniteNumber(kills) || kills < 0) return null;
  if (credits !== undefined && (!isFiniteNumber(credits) || credits < 0)) return null;
  if (!isFiniteNumber(streak) || streak < 0) return null;

  const spec = MISSION_BY_KEY.get(missionType);
  const safeKills = Math.min(SPACE_DUTY_LIMITS.maxKillsPerWave, Math.trunc(kills));
  const rawBaseCredits = credits === undefined ? spec.baseCredits : Math.trunc(credits);
  const safeBaseCredits = Math.min(SPACE_DUTY_LIMITS.maxCreditsPerWave, rawBaseCredits);
  const safeStreak = Math.min(SPACE_DUTY_LIMITS.maxStreak, Math.trunc(streak));

  // Wave 1 establishes streak = 1 (0% bonus); consecutive clears add +10% each, capped at +100%.
  const streakSteps = Math.max(0, safeStreak - 1);
  const streakBonusPct = Math.min(
    SPACE_DUTY_LIMITS.maxStreakBonusPct,
    streakSteps * SPACE_DUTY_LIMITS.streakBonusStepPct,
  );
  const streakMultiplier = round2(1 + streakBonusPct / 100);

  const killCredits = Math.round(safeKills * spec.creditPerKill * esc.creditMultiplier);
  const scaledBaseCredits = Math.round(safeBaseCredits * esc.creditMultiplier * esc.waveMultiplier);
  const waveCredits = Math.round((scaledBaseCredits + killCredits + esc.waveBonusCredits) * streakMultiplier);

  const killXp = Math.round(safeKills * spec.xpPerKill * esc.xpMultiplier);
  const scaledBaseXp = Math.round(spec.baseXp * esc.xpMultiplier * esc.waveMultiplier);
  const waveXp = Math.round((scaledBaseXp + killXp) * streakMultiplier);

  return deepFreeze({
    effectiveTier: esc.effectiveTier,
    waveNo: esc.waveNo,
    kills: safeKills,
    baseCredits: safeBaseCredits,
    killCredits,
    waveBonusCredits: esc.waveBonusCredits,
    creditMultiplier: esc.creditMultiplier,
    xpMultiplier: esc.xpMultiplier,
    waveMultiplier: esc.waveMultiplier,
    streak: safeStreak,
    streakBonusPct,
    streakMultiplier,
    waveCredits,
    waveXp,
  });
}

function normalizeCap(raw, fallback, min, max) {
  if (!isFiniteNumber(raw)) return fallback;
  return clamp(Math.trunc(raw), min, max);
}

export function createSpaceDutyMissionsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  let lastNowMs = null;
  const clockFn = typeof options.clock === 'function' ? options.clock : () => lastNowMs ?? 0;
  const maxHistory = normalizeCap(
    options.maxHistory,
    SPACE_DUTY_LIMITS.defaultMaxHistory,
    1,
    SPACE_DUTY_LIMITS.maxAllowedHistory,
  );
  const maxSubscribers = normalizeCap(
    options.maxSubscribers,
    SPACE_DUTY_LIMITS.maxSubscribers,
    1,
    SPACE_DUTY_LIMITS.maxSubscribers,
  );
  const tracker = options.tracker instanceof SpaceFlightTracker
    ? options.tracker
    : new SpaceFlightTracker();

  if (Array.isArray(options.initialPackets)) {
    for (let i = 0; i < options.initialPackets.length; i += 1) {
      const pkt = options.initialPackets[i];
      if (!(pkt instanceof Uint8Array)) continue;
      try {
        const decoded = parseParityMessage(pkt) ?? parseSpaceMessage(pkt);
        if (decoded && Object.hasOwn(SPACE_MESSAGE_OPCODES, decoded.type)) {
          tracker.apply(decoded);
        }
      } catch {
        // Ignore malformed initial packets during runtime boot.
      }
    }
  }

  let selectedMissionType = (
    typeof options.initialMissionType === 'string' &&
    isSafeKey(options.initialMissionType) &&
    MISSION_BY_KEY.has(options.initialMissionType)
  )
    ? options.initialMissionType
    : SPACE_DUTY_MISSION_TYPES[0];

  let selectedZoneId = (
    typeof options.initialZoneId === 'string' &&
    isSafeKey(options.initialZoneId) &&
    HYPERSPACE_ZONE_SET.has(options.initialZoneId)
  )
    ? options.initialZoneId
    : SWG_HYPERSPACE_ZONES[0];

  let status = 'idle'; // 'idle' | 'active' | 'aborted' | 'failed'
  let activeDuty = null;
  let payoutHistory = [];
  let dutySeq = 0;

  let totals = {
    dutiesAccepted: 0,
    wavesCleared: 0,
    totalKills: 0,
    bankedCredits: 0,
    bankedXp: 0,
    forfeitedCredits: 0,
    abortCount: 0,
    failureCount: 0,
    bestStreak: 0,
    bestTier: 0,
    bestWave: 0,
  };

  const subscribers = new Set();

  function readClock(explicitNowMs) {
    let raw = null;
    if (explicitNowMs !== undefined) {
      if (isFiniteNumber(explicitNowMs) && explicitNowMs >= 0) {
        raw = explicitNowMs;
      } else {
        return lastNowMs ?? 0;
      }
    } else {
      const polled = clockFn();
      raw = isFiniteNumber(polled) && polled >= 0 ? polled : (lastNowMs ?? 0);
    }
    if (lastNowMs !== null && raw < lastNowMs) {
      return lastNowMs;
    }
    lastNowMs = raw;
    return raw;
  }

  function updateElapsed(nowMs) {
    if (!activeDuty || status !== 'active') return;
    const delta = Math.max(0, nowMs - activeDuty.acceptedAtMs);
    activeDuty.elapsedMs = Math.min(SPACE_DUTY_LIMITS.maxElapsedMs, delta);
  }

  function buildActiveDutySnapshot() {
    if (!activeDuty) return null;
    const spec = MISSION_BY_KEY.get(activeDuty.missionType);
    const tierInfo = getTierInfo(activeDuty.currentTier);
    const nextWaveNo = activeDuty.waveNo + 1;
    const nextWaveEscalation = nextWaveNo <= SPACE_DUTY_LIMITS.maxWaveNo
      ? computeDutyEscalation(activeDuty.missionType, activeDuty.startingTier, nextWaveNo)
      : null;
    const streakSteps = Math.max(0, activeDuty.streak - 1);
    const streakBonusPct = Math.min(
      SPACE_DUTY_LIMITS.maxStreakBonusPct,
      streakSteps * SPACE_DUTY_LIMITS.streakBonusStepPct,
    );
    const streakMultiplier = round2(1 + streakBonusPct / 100);

    return {
      dutyId: activeDuty.dutyId,
      missionType: activeDuty.missionType,
      missionLabel: spec ? spec.label : activeDuty.missionType,
      zoneId: activeDuty.zoneId,
      startingTier: activeDuty.startingTier,
      currentTier: activeDuty.currentTier,
      peakTier: activeDuty.peakTier,
      tierInfo,
      waveNo: activeDuty.waveNo,
      nextWaveNo,
      nextWaveEscalation,
      wavesCleared: activeDuty.wavesCleared,
      totalKills: activeDuty.totalKills,
      hullPct: activeDuty.hullPct,
      lowestHullPct: activeDuty.lowestHullPct,
      hullCritical: activeDuty.hullPct <= SPACE_DUTY_LIMITS.hullCriticalThresholdPct,
      cumulativeCredits: activeDuty.cumulativeCredits,
      cumulativeXp: activeDuty.cumulativeXp,
      streak: activeDuty.streak,
      streakBonusPct,
      streakMultiplier,
      acceptedAtMs: activeDuty.acceptedAtMs,
      lastWaveAtMs: activeDuty.lastWaveAtMs,
      elapsedMs: activeDuty.elapsedMs,
      waveHistory: activeDuty.waveHistory.map((w) => ({ ...w })),
    };
  }

  function getSnapshot(nowMs) {
    const resolvedNow = readClock(nowMs);
    if (activeDuty && status === 'active') {
      updateElapsed(resolvedNow);
    }
    const trackerStats = tracker.getStats();
    return deepFreeze({
      status,
      selectedMissionType,
      selectedZoneId,
      missionCatalog: SPACE_DUTY_MISSION_CATALOG,
      zones: [...SWG_HYPERSPACE_ZONES],
      tierTable: SPACE_DUTY_TIER_TABLE,
      activeDuty: buildActiveDutySnapshot(),
      payoutHistory: payoutHistory.map((entry) => ({ ...entry })),
      totals: { ...totals },
      nowMs: resolvedNow,
      wireIntegration: {
        opcodes: STATIC_WIRE_METADATA.opcodes,
        owners: STATIC_WIRE_METADATA.owners,
        trackerStats: {
          applied: trackerStats.applied,
          staleTransforms: trackerStats.staleTransforms,
          ignored: trackerStats.ignored,
        },
      },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    const list = Array.from(subscribers);
    for (let i = 0; i < list.length; i += 1) {
      try {
        list[i](snap);
      } catch {
        // Isolate subscriber errors so runtime state transitions always complete.
      }
    }
  }

  function pushHistory(record) {
    payoutHistory.unshift(record);
    if (payoutHistory.length > maxHistory) {
      payoutHistory.length = maxHistory;
    }
  }

  function selectMissionType(type) {
    if (!isSafeKey(type) || !MISSION_BY_KEY.has(type)) {
      return fail('invalid_mission_type', 'Mission type must be a valid JTL space duty type.');
    }
    selectedMissionType = type;
    notify();
    return Object.freeze({ ok: true, selectedMissionType });
  }

  function acceptDuty(zoneId, tier) {
    if (status === 'active' && activeDuty) {
      return fail('duty_active', 'An active duty mission is already in progress.');
    }
    if (!isSafeKey(zoneId) || !HYPERSPACE_ZONE_SET.has(zoneId)) {
      return fail('invalid_zone', 'Zone must be a valid SWG hyperspace zone.');
    }
    if (!isFiniteNumber(tier) || !Number.isInteger(tier)) {
      return fail('invalid_tier', 'Tier must be a finite integer between 1 and 5.');
    }
    if (tier < SPACE_DUTY_LIMITS.minTier || tier > SPACE_DUTY_LIMITS.maxTier) {
      return fail('invalid_tier', 'Tier must be between 1 and 5.');
    }

    const nowMs = readClock();
    dutySeq += 1;
    selectedZoneId = zoneId;
    status = 'active';
    activeDuty = {
      dutyId: `duty_${dutySeq}`,
      missionType: selectedMissionType,
      zoneId,
      startingTier: tier,
      currentTier: tier,
      peakTier: tier,
      waveNo: 0,
      wavesCleared: 0,
      totalKills: 0,
      hullPct: 100,
      lowestHullPct: 100,
      cumulativeCredits: 0,
      cumulativeXp: 0,
      streak: 0,
      acceptedAtMs: nowMs,
      lastWaveAtMs: null,
      elapsedMs: 0,
      waveHistory: [],
    };
    totals.dutiesAccepted += 1;
    if (tier > totals.bestTier) totals.bestTier = tier;

    notify();
    return Object.freeze({
      ok: true,
      dutyId: activeDuty.dutyId,
      missionType: activeDuty.missionType,
      zoneId: activeDuty.zoneId,
      tier: activeDuty.startingTier,
      acceptedAtMs: activeDuty.acceptedAtMs,
    });
  }

  function recordWaveCleared(waveNo, kills, credits) {
    if (status !== 'active' || !activeDuty) {
      return fail('no_active_duty', 'No active space duty mission.');
    }
    if (!isFiniteNumber(waveNo) || !Number.isInteger(waveNo)) {
      return fail('invalid_wave', 'Wave number must be a finite positive integer.');
    }
    if (waveNo < 1 || waveNo > SPACE_DUTY_LIMITS.maxWaveNo) {
      return fail('invalid_wave', `Wave number must be between 1 and ${SPACE_DUTY_LIMITS.maxWaveNo}.`);
    }
    if (waveNo <= activeDuty.waveNo) {
      return fail('stale_wave', 'Wave number must exceed the last cleared wave.');
    }
    if (!isFiniteNumber(kills) || kills < 0) {
      return fail('invalid_kills', 'Kills must be a finite non-negative number.');
    }
    if (credits !== undefined && (!isFiniteNumber(credits) || credits < 0)) {
      return fail('invalid_credits', 'Credits must be a finite non-negative number.');
    }

    const nextStreak = Math.min(SPACE_DUTY_LIMITS.maxStreak, activeDuty.streak + 1);
    const payout = computeDutyPayout({
      missionType: activeDuty.missionType,
      startingTier: activeDuty.startingTier,
      waveNo,
      kills,
      credits,
      streak: nextStreak,
    });
    if (!payout) {
      return fail('payout_error', 'Failed to compute wave payout.');
    }

    const nowMs = readClock();
    updateElapsed(nowMs);

    activeDuty.waveNo = waveNo;
    activeDuty.wavesCleared += 1;
    activeDuty.currentTier = payout.effectiveTier;
    if (payout.effectiveTier > activeDuty.peakTier) {
      activeDuty.peakTier = payout.effectiveTier;
    }
    activeDuty.totalKills += payout.kills;
    activeDuty.cumulativeCredits += payout.waveCredits;
    activeDuty.cumulativeXp += payout.waveXp;
    activeDuty.streak = nextStreak;
    activeDuty.lastWaveAtMs = nowMs;

    const waveEntry = {
      waveNo,
      tier: payout.effectiveTier,
      kills: payout.kills,
      baseCredits: payout.baseCredits,
      waveCredits: payout.waveCredits,
      waveXp: payout.waveXp,
      streak: payout.streak,
      streakBonusPct: payout.streakBonusPct,
      streakMultiplier: payout.streakMultiplier,
      creditMultiplier: payout.creditMultiplier,
      waveMultiplier: payout.waveMultiplier,
      clearedAtMs: nowMs,
    };
    activeDuty.waveHistory.push(waveEntry);
    if (activeDuty.waveHistory.length > SPACE_DUTY_LIMITS.maxWaveHistory) {
      activeDuty.waveHistory.shift();
    }

    totals.wavesCleared += 1;
    totals.totalKills += payout.kills;
    if (nextStreak > totals.bestStreak) totals.bestStreak = nextStreak;
    if (payout.effectiveTier > totals.bestTier) totals.bestTier = payout.effectiveTier;
    if (waveNo > totals.bestWave) totals.bestWave = waveNo;

    notify();
    return Object.freeze({
      ok: true,
      waveNo,
      effectiveTier: payout.effectiveTier,
      kills: payout.kills,
      waveCredits: payout.waveCredits,
      waveXp: payout.waveXp,
      cumulativeCredits: activeDuty.cumulativeCredits,
      cumulativeXp: activeDuty.cumulativeXp,
      streak: payout.streak,
      streakBonusPct: payout.streakBonusPct,
      streakMultiplier: payout.streakMultiplier,
    });
  }

  function recordShipDamage(hullPct) {
    if (status !== 'active' || !activeDuty) {
      return fail('no_active_duty', 'No active space duty mission.');
    }
    if (!isFiniteNumber(hullPct) || hullPct < 0 || hullPct > 100) {
      return fail('invalid_hull', 'Hull percentage must be a finite number between 0 and 100.');
    }

    const nowMs = readClock();
    updateElapsed(nowMs);
    const clampedHull = round2(hullPct);
    activeDuty.hullPct = clampedHull;
    if (clampedHull < activeDuty.lowestHullPct) {
      activeDuty.lowestHullPct = clampedHull;
    }

    if (clampedHull <= 0) {
      const forfeitedCredits = activeDuty.cumulativeCredits;
      const retainedXp = Math.round(activeDuty.cumulativeXp * SPACE_DUTY_LIMITS.failureXpRetentionRatio);
      const spec = MISSION_BY_KEY.get(activeDuty.missionType);
      const historyRecord = {
        dutyId: activeDuty.dutyId,
        outcome: 'failed',
        missionType: activeDuty.missionType,
        missionLabel: spec ? spec.label : activeDuty.missionType,
        zoneId: activeDuty.zoneId,
        startingTier: activeDuty.startingTier,
        peakTier: activeDuty.peakTier,
        wavesCleared: activeDuty.wavesCleared,
        totalKills: activeDuty.totalKills,
        creditsEarned: 0,
        forfeitedCredits,
        xpEarned: retainedXp,
        streakAtEnd: activeDuty.streak,
        lowestHullPct: activeDuty.lowestHullPct,
        durationMs: activeDuty.elapsedMs,
        acceptedAtMs: activeDuty.acceptedAtMs,
        endedAtMs: nowMs,
      };
      activeDuty.streak = 0;
      status = 'failed';
      totals.failureCount += 1;
      totals.forfeitedCredits += forfeitedCredits;
      totals.bankedXp += retainedXp;
      pushHistory(historyRecord);

      notify();
      return Object.freeze({
        ok: true,
        hullPct: 0,
        hullCritical: true,
        failed: true,
        forfeitedCredits,
        retainedXp,
      });
    }

    const hullCritical = clampedHull <= SPACE_DUTY_LIMITS.hullCriticalThresholdPct;
    notify();
    return Object.freeze({
      ok: true,
      hullPct: clampedHull,
      hullCritical,
      failed: false,
    });
  }

  function abortDuty() {
    if (status !== 'active' || !activeDuty) {
      return fail('no_active_duty', 'No active space duty mission to abort.');
    }

    const nowMs = readClock();
    updateElapsed(nowMs);
    const creditsEarned = activeDuty.cumulativeCredits;
    const xpEarned = activeDuty.cumulativeXp;
    const spec = MISSION_BY_KEY.get(activeDuty.missionType);
    const historyRecord = {
      dutyId: activeDuty.dutyId,
      outcome: 'aborted',
      missionType: activeDuty.missionType,
      missionLabel: spec ? spec.label : activeDuty.missionType,
      zoneId: activeDuty.zoneId,
      startingTier: activeDuty.startingTier,
      peakTier: activeDuty.peakTier,
      wavesCleared: activeDuty.wavesCleared,
      totalKills: activeDuty.totalKills,
      creditsEarned,
      forfeitedCredits: 0,
      xpEarned,
      streakAtEnd: activeDuty.streak,
      lowestHullPct: activeDuty.lowestHullPct,
      durationMs: activeDuty.elapsedMs,
      acceptedAtMs: activeDuty.acceptedAtMs,
      endedAtMs: nowMs,
    };

    activeDuty.streak = 0;
    status = 'aborted';
    totals.abortCount += 1;
    totals.bankedCredits += creditsEarned;
    totals.bankedXp += xpEarned;
    pushHistory(historyRecord);

    notify();
    return Object.freeze({
      ok: true,
      outcome: 'aborted',
      creditsEarned,
      xpEarned,
      wavesCleared: historyRecord.wavesCleared,
      durationMs: historyRecord.durationMs,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs) || nowMs < 0) {
      return fail('invalid_time', 'Clock timestamp must be a finite non-negative number.');
    }
    const resolved = readClock(nowMs);
    if (activeDuty && status === 'active') {
      updateElapsed(resolved);
    }
    notify();
    return Object.freeze({
      ok: true,
      nowMs: resolved,
      elapsedMs: activeDuty ? activeDuty.elapsedMs : 0,
      status,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function.');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber limit (${maxSubscribers}) reached.`);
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
    selectedMissionType = (
      typeof options.initialMissionType === 'string' &&
      isSafeKey(options.initialMissionType) &&
      MISSION_BY_KEY.has(options.initialMissionType)
    )
      ? options.initialMissionType
      : SPACE_DUTY_MISSION_TYPES[0];

    selectedZoneId = (
      typeof options.initialZoneId === 'string' &&
      isSafeKey(options.initialZoneId) &&
      HYPERSPACE_ZONE_SET.has(options.initialZoneId)
    )
      ? options.initialZoneId
      : SWG_HYPERSPACE_ZONES[0];

    status = 'idle';
    activeDuty = null;
    payoutHistory = [];
    dutySeq = 0;
    lastNowMs = null;
    tracker.reset();
    totals = {
      dutiesAccepted: 0,
      wavesCleared: 0,
      totalKills: 0,
      bankedCredits: 0,
      bankedXp: 0,
      forfeitedCredits: 0,
      abortCount: 0,
      failureCount: 0,
      bestStreak: 0,
      bestTier: 0,
      bestWave: 0,
    };
    notify();
    return getSnapshot();
  }

  return Object.freeze({
    selectMissionType,
    acceptDuty,
    recordWaveCleared,
    recordShipDamage,
    abortDuty,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

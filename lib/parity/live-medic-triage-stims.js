// Live Medic Triage, Wounds/Battle-Fatigue & Stimpack Inventory runtime.
// Pure, zero-host-path, browser/Node-safe ESM wired directly to lib/parity/
// rules and UI mediator models. Deterministic with an injectable clock.

import {
  CREATURE_STATES,
  POSTURES,
  computeHamPoolState,
  decodeStateBitmask,
} from './combat-state-rules.js';
import { getParityCoverageSummary } from './index.js';
import { HudCooldownTracker, SAFE_KEY_RE } from './ui-mediators.js';

export const MEDIC_TRIAGE_LIMITS = Object.freeze({
  maxPatients: 64,
  maxStimpacks: 64,
  maxLogEntries: 128,
  maxBattleFatigue: 1000,
  maxShock: 1000,
  defaultPoolMax: 1000,
  defaultReviveSicknessMs: 60_000,
  defaultStimCooldownMs: 10_000,
  defaultGlobalCooldownMs: 1_500,
  maxChargesCap: 999,
  maxLabelLength: 64,
  maxLogMessageLength: 160,
});

export const HAM_POOLS = Object.freeze(['health', 'action', 'mind']);

export const STIMPACK_KINDS = Object.freeze([
  'heal',
  'wound',
  'poison_cure',
  'disease_cure',
  'revive',
]);

const HAM_POOL_SET = new Set(HAM_POOLS);
const STIMPACK_KIND_SET = new Set(STIMPACK_KINDS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const POISON_STATE_BIT = 1n << BigInt(CREATURE_STATES.Poisoned);
const DISEASE_STATE_BIT = 1n << BigInt(CREATURE_STATES.Diseased);
const REVIVE_POOL_RESTORE_RATIO = 0.25;
const GLOBAL_COOLDOWN_GROUP = 'medic_global';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function sanitizeText(value, maxLen = MEDIC_TRIAGE_LIMITS.maxLabelLength) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(CONTROL_AND_BIDI_RE, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeFinite(value) {
  return isFiniteNumber(value) && value >= 0;
}

function isPositiveFinite(value) {
  return isFiniteNumber(value) && value > 0;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function toCap(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return clamp(Math.trunc(value), min, max);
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

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function makePoolState(raw, fallbackMax) {
  const max = isNonNegativeFinite(raw?.max) ? raw.max : fallbackMax;
  const wounds = isNonNegativeFinite(raw?.wounds) ? Math.min(max, raw.wounds) : 0;
  const effectiveMax = Math.max(0, max - wounds);
  const current = isNonNegativeFinite(raw?.current)
    ? Math.min(effectiveMax, raw.current)
    : effectiveMax;
  return { current, max, wounds };
}

function validatePoolInput(raw) {
  if (raw === undefined) return { ok: true };
  if (!isPlainObject(raw)) return { ok: false, error: 'pool must be an object' };
  for (const field of ['current', 'max', 'wounds']) {
    if (Object.hasOwn(raw, field) && raw[field] !== undefined) {
      if (!isNonNegativeFinite(raw[field])) {
        return { ok: false, error: `pool.${field} must be a non-negative finite number` };
      }
    }
  }
  return { ok: true };
}

function computeHealEfficiency(battleFatigue, maxBattleFatigue) {
  if (maxBattleFatigue <= 0) return 1;
  const ratio = clamp(battleFatigue / maxBattleFatigue, 0, 1);
  return round2(Math.max(0.1, 1 - ratio * 0.9));
}

function classifySeverityTier(score, minEffectiveRatio, incapacitated) {
  if (incapacitated || minEffectiveRatio <= 0.25 || score >= 75) return 'critical';
  if (minEffectiveRatio <= 0.5 || score >= 45) return 'high';
  if (score >= 15) return 'moderate';
  return 'stable';
}

function parseStateMask(input) {
  if (input === undefined || input === null) return 0n;
  try {
    return decodeStateBitmask(input).raw;
  } catch {
    return null;
  }
}

export function createMedicTriageStimsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const maxPatients = toCap(options.maxPatients, MEDIC_TRIAGE_LIMITS.maxPatients, 1, 512);
  const maxStimpacks = toCap(options.maxStimpacks, MEDIC_TRIAGE_LIMITS.maxStimpacks, 1, 512);
  const maxLogEntries = toCap(options.maxLogEntries, MEDIC_TRIAGE_LIMITS.maxLogEntries, 1, 1024);
  const maxBattleFatigue = isPositiveFinite(options.maxBattleFatigue)
    ? options.maxBattleFatigue
    : MEDIC_TRIAGE_LIMITS.maxBattleFatigue;
  const maxShock = isPositiveFinite(options.maxShock)
    ? options.maxShock
    : MEDIC_TRIAGE_LIMITS.maxShock;
  const defaultPoolMax = isPositiveFinite(options.defaultPoolMax)
    ? options.defaultPoolMax
    : MEDIC_TRIAGE_LIMITS.defaultPoolMax;
  const reviveSicknessMs = isNonNegativeFinite(options.reviveSicknessMs)
    ? options.reviveSicknessMs
    : MEDIC_TRIAGE_LIMITS.defaultReviveSicknessMs;
  const globalCooldownMs = isNonNegativeFinite(options.globalCooldownMs)
    ? options.globalCooldownMs
    : MEDIC_TRIAGE_LIMITS.defaultGlobalCooldownMs;

  let lastNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;
  let seq = 0;
  let logSeq = 0;
  let selectedPatientId = null;

  const patients = new Map();
  const stimpacks = new Map();
  const treatmentLog = [];
  const subscribers = new Set();
  const totals = {
    totalHealed: 0,
    totalWoundsHealed: 0,
    totalCures: 0,
    totalRevives: 0,
  };

  function readNow(explicitNowMs) {
    let candidate = lastNowMs;
    if (explicitNowMs !== undefined) {
      if (isFiniteNumber(explicitNowMs)) {
        candidate = explicitNowMs;
      }
    } else if (clockFn) {
      const fromClock = clockFn();
      if (isFiniteNumber(fromClock)) {
        candidate = fromClock;
      }
    }
    if (candidate < lastNowMs) return lastNowMs;
    lastNowMs = candidate;
    return lastNowMs;
  }

  let cooldownTracker = new HudCooldownTracker({
    maxEntries: Math.max(64, maxStimpacks + 8),
    globalGroup: GLOBAL_COOLDOWN_GROUP,
    clock: () => lastNowMs,
  });

  function pushLog(entry) {
    logSeq += 1;
    const record = {
      id: logSeq,
      nowMs: entry.nowMs,
      action: entry.action,
      patientId: entry.patientId,
      stimId: entry.stimId ?? null,
      pool: entry.pool ?? null,
      amount: isFiniteNumber(entry.amount) ? entry.amount : 0,
      overheal: isFiniteNumber(entry.overheal) ? entry.overheal : 0,
      summary: sanitizeText(entry.summary ?? '', MEDIC_TRIAGE_LIMITS.maxLogMessageLength),
    };
    treatmentLog.push(record);
    while (treatmentLog.length > maxLogEntries) {
      treatmentLog.shift();
    }
  }

  function snapshotPatient(patient, nowMs) {
    const health = computeHamPoolState(
      patient.pools.health.current,
      patient.pools.health.max,
      patient.pools.health.wounds,
    );
    const action = computeHamPoolState(
      patient.pools.action.current,
      patient.pools.action.max,
      patient.pools.action.wounds,
    );
    const mind = computeHamPoolState(
      patient.pools.mind.current,
      patient.pools.mind.max,
      patient.pools.mind.wounds,
    );

    const minEffectiveRatio = Math.min(health.effectiveRatio, action.effectiveRatio, mind.effectiveRatio);
    const avgEffectiveRatio = (health.effectiveRatio + action.effectiveRatio + mind.effectiveRatio) / 3;
    const totalWounds = health.wounds + action.wounds + mind.wounds;
    const totalMax = health.max + action.max + mind.max;
    const woundRatio = totalMax > 0 ? Math.min(1, totalWounds / totalMax) : 0;
    const shockRatio = clamp(patient.shock / maxShock, 0, 1);
    const fatigueRatio = clamp(patient.battleFatigue / maxBattleFatigue, 0, 1);

    const reviveSicknessRemainingMs =
      patient.reviveSicknessUntilMs !== null && patient.reviveSicknessUntilMs > nowMs
        ? patient.reviveSicknessUntilMs - nowMs
        : 0;
    const reviveSicknessActive = reviveSicknessRemainingMs > 0;
    const isDead = patient.posture === POSTURES.Dead;
    const isIncapacitated =
      !isDead && (patient.incapacitated || health.incapacitated || action.incapacitated || mind.incapacitated);

    const severityRaw =
      (1 - minEffectiveRatio) * 60 +
      (1 - avgEffectiveRatio) * 20 +
      woundRatio * 20 +
      Math.max(fatigueRatio, shockRatio) * 15 +
      (patient.poisoned ? 12 : 0) +
      (patient.diseased ? 10 : 0) +
      (reviveSicknessActive ? 8 : 0) +
      (isIncapacitated || isDead ? 100 : 0);
    const severityScore = round2(severityRaw);
    const severityTier = classifySeverityTier(severityScore, minEffectiveRatio, isIncapacitated || isDead);
    const healEfficiency = computeHealEfficiency(patient.battleFatigue, maxBattleFatigue);

    return {
      id: patient.id,
      name: patient.name,
      role: patient.role,
      posture: patient.posture,
      dead: isDead,
      incapacitated: isIncapacitated,
      pools: {
        health,
        action,
        mind,
      },
      totalWounds,
      woundRatio: round2(woundRatio),
      shock: patient.shock,
      shockRatio: round2(shockRatio),
      battleFatigue: patient.battleFatigue,
      fatigueRatio: round2(fatigueRatio),
      healEfficiency,
      poisoned: patient.poisoned,
      poisonStacks: patient.poisonStacks,
      diseased: patient.diseased,
      diseaseStacks: patient.diseaseStacks,
      stateMask: patient.stateMask.toString(),
      reviveSicknessActive,
      reviveSicknessRemainingMs,
      minEffectiveRatio: round2(minEffectiveRatio),
      avgEffectiveRatio: round2(avgEffectiveRatio),
      severityScore,
      severityTier,
      updatedAtMs: patient.updatedAtMs,
    };
  }

  function snapshotStimpack(stim, nowMs) {
    const cd = cooldownTracker.getEffectiveState(stim.cooldownGroup, {
      includeGlobal: true,
      now: nowMs,
    });
    return {
      id: stim.id,
      name: stim.name,
      kind: stim.kind,
      pool: stim.pool,
      power: stim.power,
      charges: stim.charges,
      maxCharges: stim.maxCharges,
      poisonCureCharges: stim.poisonCureCharges,
      diseaseCureCharges: stim.diseaseCureCharges,
      cooldownMs: stim.cooldownMs,
      cooldownGroup: stim.cooldownGroup,
      ready: cd.ready,
      activeCooldown: cd.active,
      remainingCooldownMs: cd.remainingMs,
      remainingFraction: cd.remainingFraction,
      blockedByGlobal: cd.blockedByGlobal,
      blockingGroup: cd.blockingGroup,
    };
  }

  function buildSnapshot(explicitNowMs) {
    const nowMs = readNow(explicitNowMs);
    const queue = [];
    for (const patient of patients.values()) {
      queue.push(snapshotPatient(patient, nowMs));
    }
    queue.sort((a, b) => {
      if (a.incapacitated !== b.incapacitated) return a.incapacitated ? -1 : 1;
      if (a.dead !== b.dead) return a.dead ? -1 : 1;
      if (b.severityScore !== a.severityScore) return b.severityScore - a.severityScore;
      if (a.minEffectiveRatio !== b.minEffectiveRatio) return a.minEffectiveRatio - b.minEffectiveRatio;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    const patientsById = Object.create(null);
    let criticalPatients = 0;
    let incapacitatedPatients = 0;
    let poisonedPatients = 0;
    let diseasedPatients = 0;
    let reviveSickPatients = 0;
    for (const p of queue) {
      patientsById[p.id] = p;
      if (p.severityTier === 'critical') criticalPatients += 1;
      if (p.incapacitated) incapacitatedPatients += 1;
      if (p.poisoned) poisonedPatients += 1;
      if (p.diseased) diseasedPatients += 1;
      if (p.reviveSicknessActive) reviveSickPatients += 1;
    }

    const stimList = [];
    let totalCharges = 0;
    let totalPoisonCureCharges = 0;
    let totalDiseaseCureCharges = 0;
    for (const stim of stimpacks.values()) {
      const s = snapshotStimpack(stim, nowMs);
      stimList.push(s);
      totalCharges += s.charges;
      totalPoisonCureCharges += s.poisonCureCharges;
      totalDiseaseCureCharges += s.diseaseCureCharges;
    }
    stimList.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const gcdState = cooldownTracker.getState(GLOBAL_COOLDOWN_GROUP, { now: nowMs });
    const selectedPatient =
      selectedPatientId && Object.hasOwn(patientsById, selectedPatientId)
        ? patientsById[selectedPatientId]
        : null;

    return deepFreeze({
      seq,
      nowMs,
      selectedPatientId: selectedPatient ? selectedPatient.id : null,
      selectedPatient,
      triageQueue: queue,
      patientsById,
      stimpacks: stimList,
      globalCooldown: {
        active: gcdState.active,
        ready: gcdState.ready,
        durationMs: gcdState.durationMs,
        remainingMs: gcdState.remainingMs,
        remainingFraction: gcdState.remainingFraction,
      },
      treatmentLog: treatmentLog.map((entry) => ({ ...entry })),
      totals: {
        patients: queue.length,
        criticalPatients,
        incapacitatedPatients,
        poisonedPatients,
        diseasedPatients,
        reviveSickPatients,
        stimpacks: stimList.length,
        totalCharges,
        totalPoisonCureCharges,
        totalDiseaseCureCharges,
        totalHealed: totals.totalHealed,
        totalWoundsHealed: totals.totalWoundsHealed,
        totalCures: totals.totalCures,
        totalRevives: totals.totalRevives,
        logCount: treatmentLog.length,
      },
      parityCoverage: getParityCoverageSummary(),
    });
  }

  function emit(nowMs) {
    seq += 1;
    const snap = buildSnapshot(nowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
    return snap;
  }

  function upsertPatient(input, { silent = false } = {}) {
    if (!isPlainObject(input)) return fail('invalid_patient', 'patient must be an object');
    if (!isSafeKey(input.id)) return fail('invalid_key', 'invalid patient id');

    const isUpdate = patients.has(input.id);
    if (!isUpdate && patients.size >= maxPatients) {
      return fail('patient_cap_reached', `patient cap (${maxPatients}) reached`);
    }

    if (Object.hasOwn(input, 'shock') && input.shock !== undefined && !isNonNegativeFinite(input.shock)) {
      return fail('invalid_number', 'shock must be a non-negative finite number');
    }
    if (
      Object.hasOwn(input, 'battleFatigue') &&
      input.battleFatigue !== undefined &&
      !isNonNegativeFinite(input.battleFatigue)
    ) {
      return fail('invalid_number', 'battleFatigue must be a non-negative finite number');
    }
    if (
      Object.hasOwn(input, 'poisonStacks') &&
      input.poisonStacks !== undefined &&
      !isNonNegativeFinite(input.poisonStacks)
    ) {
      return fail('invalid_number', 'poisonStacks must be a non-negative finite number');
    }
    if (
      Object.hasOwn(input, 'diseaseStacks') &&
      input.diseaseStacks !== undefined &&
      !isNonNegativeFinite(input.diseaseStacks)
    ) {
      return fail('invalid_number', 'diseaseStacks must be a non-negative finite number');
    }
    if (
      Object.hasOwn(input, 'reviveSicknessRemainingMs') &&
      input.reviveSicknessRemainingMs !== undefined &&
      !isNonNegativeFinite(input.reviveSicknessRemainingMs)
    ) {
      return fail('invalid_number', 'reviveSicknessRemainingMs must be a non-negative finite number');
    }
    if (
      Object.hasOwn(input, 'reviveSicknessUntilMs') &&
      input.reviveSicknessUntilMs !== undefined &&
      input.reviveSicknessUntilMs !== null &&
      !isFiniteNumber(input.reviveSicknessUntilMs)
    ) {
      return fail('invalid_number', 'reviveSicknessUntilMs must be a finite number or null');
    }

    if (input.pools !== undefined && !isPlainObject(input.pools)) {
      return fail('invalid_pools', 'pools must be an object');
    }
    for (const poolName of HAM_POOLS) {
      const check = validatePoolInput(input.pools?.[poolName]);
      if (!check.ok) return fail('invalid_number', `${poolName}: ${check.error}`);
    }

    const parsedMask =
      Object.hasOwn(input, 'stateMask') && input.stateMask !== undefined
        ? parseStateMask(input.stateMask)
        : null;
    if (Object.hasOwn(input, 'stateMask') && input.stateMask !== undefined && parsedMask === null) {
      return fail('invalid_state_mask', 'stateMask must be a valid uint64 bitmask');
    }

    const nowMs = readNow();
    const prev = patients.get(input.id);

    const pools = {
      health: input.pools?.health !== undefined
        ? makePoolState({ ...(prev?.pools.health ?? {}), ...input.pools.health }, defaultPoolMax)
        : prev
          ? { ...prev.pools.health }
          : makePoolState(undefined, defaultPoolMax),
      action: input.pools?.action !== undefined
        ? makePoolState({ ...(prev?.pools.action ?? {}), ...input.pools.action }, defaultPoolMax)
        : prev
          ? { ...prev.pools.action }
          : makePoolState(undefined, defaultPoolMax),
      mind: input.pools?.mind !== undefined
        ? makePoolState({ ...(prev?.pools.mind ?? {}), ...input.pools.mind }, defaultPoolMax)
        : prev
          ? { ...prev.pools.mind }
          : makePoolState(undefined, defaultPoolMax),
    };

    const shock = input.shock !== undefined ? clamp(input.shock, 0, maxShock) : prev?.shock ?? 0;
    const battleFatigue =
      input.battleFatigue !== undefined
        ? clamp(input.battleFatigue, 0, maxBattleFatigue)
        : prev?.battleFatigue ?? 0;

    let stateMask = parsedMask !== null ? parsedMask : prev?.stateMask ?? 0n;
    const hasPoisonBit = (stateMask & POISON_STATE_BIT) !== 0n;
    const hasDiseaseBit = (stateMask & DISEASE_STATE_BIT) !== 0n;

    const poisoned =
      input.poisoned !== undefined
        ? Boolean(input.poisoned)
        : parsedMask !== null
          ? hasPoisonBit
          : prev?.poisoned ?? false;
    const diseased =
      input.diseased !== undefined
        ? Boolean(input.diseased)
        : parsedMask !== null
          ? hasDiseaseBit
          : prev?.diseased ?? false;

    stateMask = poisoned ? stateMask | POISON_STATE_BIT : stateMask & ~POISON_STATE_BIT;
    stateMask = diseased ? stateMask | DISEASE_STATE_BIT : stateMask & ~DISEASE_STATE_BIT;

    const poisonStacks =
      input.poisonStacks !== undefined
        ? Math.trunc(input.poisonStacks)
        : poisoned
          ? Math.max(1, prev?.poisonStacks ?? 1)
          : 0;
    const diseaseStacks =
      input.diseaseStacks !== undefined
        ? Math.trunc(input.diseaseStacks)
        : diseased
          ? Math.max(1, prev?.diseaseStacks ?? 1)
          : 0;

    const posture =
      Number.isInteger(input.posture) && input.posture >= 0 && input.posture < POSTURES.NumberOfPostures
        ? input.posture
        : prev?.posture ?? POSTURES.Upright;

    const hamIncap = HAM_POOLS.some((name) => {
      const p = pools[name];
      return computeHamPoolState(p.current, p.max, p.wounds).incapacitated;
    });
    const incapacitated =
      posture !== POSTURES.Dead &&
      (input.incapacitated === true || posture === POSTURES.Incapacitated || hamIncap);

    let reviveSicknessUntilMs = prev?.reviveSicknessUntilMs ?? null;
    if (Object.hasOwn(input, 'reviveSicknessUntilMs')) {
      reviveSicknessUntilMs = input.reviveSicknessUntilMs;
    } else if (Object.hasOwn(input, 'reviveSicknessRemainingMs')) {
      reviveSicknessUntilMs =
        input.reviveSicknessRemainingMs > 0 ? nowMs + input.reviveSicknessRemainingMs : null;
    }

    const record = {
      id: input.id,
      name: input.name !== undefined ? sanitizeText(input.name) || input.id : prev?.name ?? input.id,
      role: input.role !== undefined ? sanitizeText(input.role, 32) || 'player' : prev?.role ?? 'player',
      pools,
      shock,
      battleFatigue,
      poisoned,
      poisonStacks: poisoned ? poisonStacks : 0,
      diseased,
      diseaseStacks: diseased ? diseaseStacks : 0,
      stateMask,
      posture: incapacitated ? POSTURES.Incapacitated : posture,
      incapacitated,
      reviveSicknessUntilMs,
      updatedAtMs: nowMs,
    };

    patients.set(record.id, record);
    if (selectedPatientId === null) {
      selectedPatientId = record.id;
    }

    const patientSnap = snapshotPatient(record, nowMs);
    if (!silent) emit(nowMs);
    return deepFreeze({ ok: true, patient: patientSnap });
  }

  function selectPatient(id) {
    if (id === null) {
      selectedPatientId = null;
      emit(readNow());
      return deepFreeze({ ok: true, selectedPatientId: null });
    }
    if (!isSafeKey(id)) return fail('invalid_key', 'invalid patient id');
    if (!patients.has(id)) return fail('patient_not_found', `patient '${id}' not found`);
    selectedPatientId = id;
    emit(readNow());
    return deepFreeze({ ok: true, selectedPatientId: id });
  }

  function addStimpack(input, { silent = false } = {}) {
    if (!isPlainObject(input)) return fail('invalid_stimpack', 'stimpack must be an object');
    if (!isSafeKey(input.id)) return fail('invalid_key', 'invalid stimpack id');

    const isUpdate = stimpacks.has(input.id);
    if (!isUpdate && stimpacks.size >= maxStimpacks) {
      return fail('stimpack_cap_reached', `stimpack cap (${maxStimpacks}) reached`);
    }

    const kind = input.kind !== undefined ? input.kind : 'heal';
    if (typeof kind !== 'string' || !STIMPACK_KIND_SET.has(kind)) {
      return fail('invalid_stim_kind', `unsupported stimpack kind '${String(kind)}'`);
    }

    for (const field of ['power', 'charges', 'maxCharges', 'cooldownMs', 'poisonCureCharges', 'diseaseCureCharges']) {
      if (Object.hasOwn(input, field) && input[field] !== undefined) {
        if (!isNonNegativeFinite(input[field])) {
          return fail('invalid_number', `${field} must be a non-negative finite number`);
        }
      }
    }

    const defaultPool = kind === 'heal' ? 'health' : 'all';
    const rawPool = input.pool !== undefined ? input.pool : defaultPool;
    if (rawPool !== 'all' && !HAM_POOL_SET.has(rawPool)) {
      return fail('invalid_pool', `unsupported pool '${String(rawPool)}'`);
    }

    const cooldownGroup =
      input.cooldownGroup !== undefined ? input.cooldownGroup : `stim_${input.id}`;
    if (!isSafeKey(cooldownGroup)) {
      return fail('invalid_key', 'invalid cooldownGroup');
    }

    const rawCharges = input.charges !== undefined ? Math.trunc(input.charges) : 5;
    const rawMaxCharges =
      input.maxCharges !== undefined ? Math.max(1, Math.trunc(input.maxCharges)) : Math.max(1, rawCharges);
    const maxCharges = clamp(rawMaxCharges, 1, MEDIC_TRIAGE_LIMITS.maxChargesCap);
    const charges = clamp(rawCharges, 0, maxCharges);

    const poisonCureCharges =
      input.poisonCureCharges !== undefined
        ? clamp(Math.trunc(input.poisonCureCharges), 0, MEDIC_TRIAGE_LIMITS.maxChargesCap)
        : kind === 'poison_cure'
          ? charges
          : 0;
    const diseaseCureCharges =
      input.diseaseCureCharges !== undefined
        ? clamp(Math.trunc(input.diseaseCureCharges), 0, MEDIC_TRIAGE_LIMITS.maxChargesCap)
        : kind === 'disease_cure'
          ? charges
          : 0;

    const record = {
      id: input.id,
      name: sanitizeText(input.name ?? input.id) || input.id,
      kind,
      pool: rawPool,
      power: input.power !== undefined ? input.power : kind === 'heal' ? 250 : kind === 'wound' ? 100 : 0,
      charges,
      maxCharges,
      poisonCureCharges,
      diseaseCureCharges,
      cooldownMs:
        input.cooldownMs !== undefined ? input.cooldownMs : MEDIC_TRIAGE_LIMITS.defaultStimCooldownMs,
      cooldownGroup,
    };

    stimpacks.set(record.id, record);
    const snap = snapshotStimpack(record, readNow());
    if (!silent) emit(lastNowMs);
    return deepFreeze({ ok: true, stimpack: snap });
  }

  function applyRevive(patientId, { stimId = null, skipEmit = false } = {}) {
    if (!isSafeKey(patientId)) return fail('invalid_key', 'invalid patient id');
    const patient = patients.get(patientId);
    if (!patient) return fail('patient_not_found', `patient '${patientId}' not found`);

    const nowMs = readNow();
    if (patient.posture === POSTURES.Dead) {
      return fail('patient_dead', 'dead patients cannot be revived directly');
    }
    const snapBefore = snapshotPatient(patient, nowMs);
    if (!snapBefore.incapacitated) {
      return fail('not_incapacitated', 'patient is not incapacitated');
    }

    let restoredTotal = 0;
    for (const poolName of HAM_POOLS) {
      const pool = patient.pools[poolName];
      let ham = computeHamPoolState(pool.current, pool.max, pool.wounds);
      if (ham.effectiveMax <= 0 && pool.max > 0) {
        // Relieve 1 wound so the revived patient can stand with a positive effective pool.
        pool.wounds = Math.max(0, pool.max - 1);
        ham = computeHamPoolState(pool.current, pool.max, pool.wounds);
      }
      if (ham.effectiveMax > 0) {
        const target = Math.max(pool.current, Math.max(1, Math.round(ham.effectiveMax * REVIVE_POOL_RESTORE_RATIO)));
        const nextCurrent = Math.min(ham.effectiveMax, target);
        restoredTotal += Math.max(0, nextCurrent - pool.current);
        pool.current = nextCurrent;
      }
    }

    patient.incapacitated = false;
    patient.posture = POSTURES.Upright;
    patient.reviveSicknessUntilMs = reviveSicknessMs > 0 ? nowMs + reviveSicknessMs : null;
    patient.updatedAtMs = nowMs;

    totals.totalHealed += restoredTotal;
    totals.totalRevives += 1;
    pushLog({
      nowMs,
      action: 'revive',
      patientId,
      stimId,
      pool: 'all',
      amount: restoredTotal,
      summary: `Revived ${patient.name} (+${restoredTotal} HAM, ${Math.round(reviveSicknessMs / 1000)}s sickness)`,
    });

    const patientSnap = snapshotPatient(patient, nowMs);
    if (!skipEmit) emit(nowMs);
    return deepFreeze({
      ok: true,
      patientId,
      stimId,
      nowMs,
      restoredTotal,
      reviveSicknessUntilMs: patient.reviveSicknessUntilMs,
      reviveSicknessRemainingMs: patientSnap.reviveSicknessRemainingMs,
      patient: patientSnap,
    });
  }

  function tendWound(patientId, poolName, amount) {
    if (!isSafeKey(patientId)) return fail('invalid_key', 'invalid patient id');
    const patient = patients.get(patientId);
    if (!patient) return fail('patient_not_found', `patient '${patientId}' not found`);
    if (typeof poolName !== 'string' || !HAM_POOL_SET.has(poolName)) {
      return fail('invalid_pool', `unsupported pool '${String(poolName)}'`);
    }
    if (!isPositiveFinite(amount)) {
      return fail('invalid_number', 'wound tend amount must be a positive finite number');
    }

    const nowMs = readNow();
    const pool = patient.pools[poolName];
    const woundsHealed = Math.min(pool.wounds, amount);
    pool.wounds = Math.max(0, pool.wounds - woundsHealed);
    patient.updatedAtMs = nowMs;

    const poolState = computeHamPoolState(pool.current, pool.max, pool.wounds);
    totals.totalWoundsHealed += woundsHealed;
    pushLog({
      nowMs,
      action: 'tend_wound',
      patientId,
      pool: poolName,
      amount: woundsHealed,
      summary: `Tended ${woundsHealed} ${poolName} wound(s) on ${patient.name}`,
    });

    const patientSnap = snapshotPatient(patient, nowMs);
    emit(nowMs);
    return deepFreeze({
      ok: true,
      patientId,
      pool: poolName,
      requested: amount,
      woundsHealed,
      remainingWounds: pool.wounds,
      poolState,
      patient: patientSnap,
    });
  }

  function applyStim(patientId, stimId) {
    if (!isSafeKey(patientId)) return fail('invalid_key', 'invalid patient id');
    if (!isSafeKey(stimId)) return fail('invalid_key', 'invalid stimpack id');

    const patient = patients.get(patientId);
    if (!patient) return fail('patient_not_found', `patient '${patientId}' not found`);
    const stim = stimpacks.get(stimId);
    if (!stim) return fail('stimpack_not_found', `stimpack '${stimId}' not found`);

    const nowMs = readNow();
    const cd = cooldownTracker.getEffectiveState(stim.cooldownGroup, {
      includeGlobal: true,
      now: nowMs,
    });
    if (!cd.ready) {
      return fail('on_cooldown', `stimpack '${stimId}' is on cooldown`, {
        remainingMs: cd.remainingMs,
        blockedByGlobal: cd.blockedByGlobal,
        blockingGroup: cd.blockingGroup,
      });
    }

    if (stim.kind === 'poison_cure') {
      if (stim.poisonCureCharges <= 0 && stim.charges <= 0) {
        return fail('no_charges', `stimpack '${stimId}' has no poison cure charges`);
      }
      if (stim.poisonCureCharges > 0) stim.poisonCureCharges -= 1;
      if (stim.charges > 0) stim.charges -= 1;
      const wasPoisoned = patient.poisoned;
      patient.poisoned = false;
      patient.poisonStacks = 0;
      patient.stateMask = patient.stateMask & ~POISON_STATE_BIT;
      patient.updatedAtMs = nowMs;
      totals.totalCures += wasPoisoned ? 1 : 0;

      cooldownTracker.start(stim.cooldownGroup, stim.cooldownMs, {
        now: nowMs,
        globalDurationMs: globalCooldownMs > 0 ? globalCooldownMs : undefined,
      });
      pushLog({
        nowMs,
        action: 'poison_cure',
        patientId,
        stimId,
        amount: wasPoisoned ? 1 : 0,
        summary: wasPoisoned
          ? `Cured poison on ${patient.name} with ${stim.name}`
          : `Used ${stim.name} on ${patient.name} (no active poison)`,
      });
      const patientSnap = snapshotPatient(patient, nowMs);
      const stimSnap = snapshotStimpack(stim, nowMs);
      emit(nowMs);
      return deepFreeze({
        ok: true,
        patientId,
        stimId,
        kind: stim.kind,
        cured: wasPoisoned,
        remainingCharges: stim.charges,
        remainingPoisonCureCharges: stim.poisonCureCharges,
        patient: patientSnap,
        stimpack: stimSnap,
      });
    }

    if (stim.kind === 'disease_cure') {
      if (stim.diseaseCureCharges <= 0 && stim.charges <= 0) {
        return fail('no_charges', `stimpack '${stimId}' has no disease cure charges`);
      }
      if (stim.diseaseCureCharges > 0) stim.diseaseCureCharges -= 1;
      if (stim.charges > 0) stim.charges -= 1;
      const wasDiseased = patient.diseased;
      patient.diseased = false;
      patient.diseaseStacks = 0;
      patient.stateMask = patient.stateMask & ~DISEASE_STATE_BIT;
      patient.updatedAtMs = nowMs;
      totals.totalCures += wasDiseased ? 1 : 0;

      cooldownTracker.start(stim.cooldownGroup, stim.cooldownMs, {
        now: nowMs,
        globalDurationMs: globalCooldownMs > 0 ? globalCooldownMs : undefined,
      });
      pushLog({
        nowMs,
        action: 'disease_cure',
        patientId,
        stimId,
        amount: wasDiseased ? 1 : 0,
        summary: wasDiseased
          ? `Cured disease on ${patient.name} with ${stim.name}`
          : `Used ${stim.name} on ${patient.name} (no active disease)`,
      });
      const patientSnap = snapshotPatient(patient, nowMs);
      const stimSnap = snapshotStimpack(stim, nowMs);
      emit(nowMs);
      return deepFreeze({
        ok: true,
        patientId,
        stimId,
        kind: stim.kind,
        cured: wasDiseased,
        remainingCharges: stim.charges,
        remainingDiseaseCureCharges: stim.diseaseCureCharges,
        patient: patientSnap,
        stimpack: stimSnap,
      });
    }

    if (stim.charges <= 0) {
      return fail('no_charges', `stimpack '${stimId}' has no charges remaining`);
    }

    if (stim.kind === 'revive') {
      const revived = applyRevive(patientId, { stimId, skipEmit: true });
      if (!revived.ok) return revived;
      stim.charges -= 1;
      cooldownTracker.start(stim.cooldownGroup, stim.cooldownMs, {
        now: nowMs,
        globalDurationMs: globalCooldownMs > 0 ? globalCooldownMs : undefined,
      });
      const stimSnap = snapshotStimpack(stim, nowMs);
      emit(nowMs);
      return deepFreeze({
        ...revived,
        kind: stim.kind,
        remainingCharges: stim.charges,
        stimpack: stimSnap,
      });
    }

    const targetPools = stim.pool === 'all' ? HAM_POOLS : [stim.pool];

    if (stim.kind === 'wound') {
      let healedWounds = 0;
      for (const poolName of targetPools) {
        const pool = patient.pools[poolName];
        const delta = Math.min(pool.wounds, stim.power);
        pool.wounds = Math.max(0, pool.wounds - delta);
        healedWounds += delta;
      }
      stim.charges -= 1;
      patient.updatedAtMs = nowMs;
      totals.totalWoundsHealed += healedWounds;
      cooldownTracker.start(stim.cooldownGroup, stim.cooldownMs, {
        now: nowMs,
        globalDurationMs: globalCooldownMs > 0 ? globalCooldownMs : undefined,
      });
      pushLog({
        nowMs,
        action: 'stim_wound',
        patientId,
        stimId,
        pool: stim.pool,
        amount: healedWounds,
        summary: `Applied ${stim.name} to ${patient.name} (-${healedWounds} wounds)`,
      });
      const patientSnap = snapshotPatient(patient, nowMs);
      const stimSnap = snapshotStimpack(stim, nowMs);
      emit(nowMs);
      return deepFreeze({
        ok: true,
        patientId,
        stimId,
        kind: stim.kind,
        pool: stim.pool,
        woundsHealed: healedWounds,
        remainingCharges: stim.charges,
        patient: patientSnap,
        stimpack: stimSnap,
      });
    }

    // Default kind: 'heal'
    if (patient.posture === POSTURES.Dead) {
      return fail('patient_dead', 'cannot heal a dead patient');
    }
    const beforeSnap = snapshotPatient(patient, nowMs);
    if (beforeSnap.incapacitated) {
      return fail('patient_incapacitated', 'patient is incapacitated; revive required before healing');
    }

    const efficiency = computeHealEfficiency(patient.battleFatigue, maxBattleFatigue);
    const effectivePower = Math.max(0, Math.round(stim.power * efficiency));
    let totalApplied = 0;
    let totalOverheal = 0;
    for (const poolName of targetPools) {
      const pool = patient.pools[poolName];
      const ham = computeHamPoolState(pool.current, pool.max, pool.wounds);
      const missing = Math.max(0, ham.effectiveMax - ham.clampedCurrent);
      const applied = Math.min(missing, effectivePower);
      pool.current = ham.clampedCurrent + applied;
      totalApplied += applied;
      totalOverheal += Math.max(0, effectivePower - applied);
    }

    stim.charges -= 1;
    patient.updatedAtMs = nowMs;
    totals.totalHealed += totalApplied;
    cooldownTracker.start(stim.cooldownGroup, stim.cooldownMs, {
      now: nowMs,
      globalDurationMs: globalCooldownMs > 0 ? globalCooldownMs : undefined,
    });
    pushLog({
      nowMs,
      action: 'stim_heal',
      patientId,
      stimId,
      pool: stim.pool,
      amount: totalApplied,
      overheal: totalOverheal,
      summary: `Healed ${patient.name} +${totalApplied} (${stim.pool}) via ${stim.name}`,
    });

    const patientSnap = snapshotPatient(patient, nowMs);
    const stimSnap = snapshotStimpack(stim, nowMs);
    emit(nowMs);
    return deepFreeze({
      ok: true,
      patientId,
      stimId,
      kind: stim.kind,
      pool: stim.pool,
      healEfficiency: efficiency,
      effectivePower,
      healed: totalApplied,
      overheal: totalOverheal,
      remainingCharges: stim.charges,
      patient: patientSnap,
      stimpack: stimSnap,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_now', 'tick(nowMs) requires a finite number');
    }
    const t = readNow(nowMs);
    const expiredCooldowns = cooldownTracker.prune(t);
    let expiredReviveSickness = 0;
    for (const patient of patients.values()) {
      if (patient.reviveSicknessUntilMs !== null && t >= patient.reviveSicknessUntilMs) {
        patient.reviveSicknessUntilMs = null;
        patient.updatedAtMs = t;
        expiredReviveSickness += 1;
      }
    }
    const snapshot = expiredReviveSickness > 0 || expiredCooldowns > 0 ? emit(t) : buildSnapshot(t);
    return deepFreeze({
      ok: true,
      nowMs: t,
      expiredReviveSickness,
      expiredCooldowns,
      snapshot,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    patients.clear();
    stimpacks.clear();
    treatmentLog.length = 0;
    cooldownTracker = new HudCooldownTracker({
      maxEntries: Math.max(64, maxStimpacks + 8),
      globalGroup: GLOBAL_COOLDOWN_GROUP,
      clock: () => lastNowMs,
    });
    totals.totalHealed = 0;
    totals.totalWoundsHealed = 0;
    totals.totalCures = 0;
    totals.totalRevives = 0;
    selectedPatientId = null;
    logSeq = 0;
    return emit(lastNowMs);
  }

  if (Array.isArray(options.patients)) {
    for (const p of options.patients) upsertPatient(p, { silent: true });
  }
  if (Array.isArray(options.stimpacks)) {
    for (const s of options.stimpacks) addStimpack(s, { silent: true });
  }

  return Object.freeze({
    upsertPatient,
    selectPatient,
    addStimpack,
    applyStim,
    tendWound,
    applyRevive,
    tick,
    getSnapshot: (nowMs) => buildSnapshot(nowMs),
    subscribe,
    reset,
  });
}

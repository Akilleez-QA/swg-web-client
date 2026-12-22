// Classic SWG Source Entertainer Stage Props, Effects & Flourish Cue Scheduler.
// Wired to existing parity modules in lib/parity/:
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE, sanitizeMacroText)
//   - lib/parity/index.js (getParityCoverageSummary, UI_MEDIATOR_MODEL_NAMES)
//   - lib/parity/live-entertainer-band.js (ENTERTAINER_BAND_LIMITS, CANTINA_VENUES, PERFORMANCE_TYPES)
//
// Pure browser ES module:
//   - Zero node:* imports
//   - Zero Node byte-array globals
//   - Zero non-deterministic RNG
//   - Zero wall-clock fallback (injectable opts.clock or explicit initialNowMs starting at 0)
//   - Strictly monotonic tick(nowMs) and deep-frozen snapshots

import { getParityCoverageSummary, UI_MEDIATOR_MODEL_NAMES } from './index.js';
import {
  CANTINA_VENUES,
  ENTERTAINER_BAND_LIMITS,
  PERFORMANCE_TYPES,
} from './live-entertainer-band.js';
import { SAFE_KEY_RE, sanitizeMacroText } from './ui-mediators.js';

export const STAGE_BOUNDS = Object.freeze({
  minX: -12,
  maxX: 12,
  minY: -8,
  maxY: 8,
  minZ: 0,
  maxZ: 6,
});

export const STAGE_LIMITS = Object.freeze({
  maxProps: 24,
  maxPropsCap: 64,
  maxActiveEffects: 16,
  maxActiveEffectsCap: 64,
  maxEffectHistory: 32,
  maxCues: 48,
  maxCuesCap: 128,
  maxCueHistory: 32,
  maxSubscribers: 64,
  minTempoBpm: 40,
  maxTempoBpm: 240,
  defaultTempoBpm: 120,
  maxBeatOffset: 1024,
  maxCueOffsetMs: 3_600_000,
  minEffectDurationMs: 100,
  maxEffectDurationMs: 60_000,
  minIntensity: 0.1,
  maxIntensity: 2,
  maxHypeScore: 100,
  maxPropHypeBonus: 30,
  defaultHypeDecayPerSec: 0.5,
  maxHypeDecayPerSec: 20,
  maxLabelLength: 48,
  maxShowNameLength: ENTERTAINER_BAND_LIMITS.maxPerformanceNameLength,
  maxVenueLength: ENTERTAINER_BAND_LIMITS.maxVenueNameLength,
  maxColorLength: 24,
  flourishSlots: ENTERTAINER_BAND_LIMITS.flourishSlots,
});

export const STAGE_PROP_CATALOG = Object.freeze([
  Object.freeze({
    type: 'spotlight',
    label: 'Stage Spotlight',
    category: 'lighting',
    hypeBonus: 3,
    defaultColor: 'amber',
    footprint: Object.freeze({ width: 1, depth: 1 }),
  }),
  Object.freeze({
    type: 'holoprojector',
    label: 'Holoprojector',
    category: 'visual',
    hypeBonus: 5,
    defaultColor: 'cyan',
    footprint: Object.freeze({ width: 1.5, depth: 1.5 }),
  }),
  Object.freeze({
    type: 'fog_machine',
    label: 'Fog Machine',
    category: 'atmosphere',
    hypeBonus: 4,
    defaultColor: 'silver',
    footprint: Object.freeze({ width: 1, depth: 1 }),
  }),
  Object.freeze({
    type: 'banner',
    label: 'Cantina Banner',
    category: 'decor',
    hypeBonus: 2,
    defaultColor: 'crimson',
    footprint: Object.freeze({ width: 2, depth: 0.5 }),
  }),
  Object.freeze({
    type: 'speaker_stack',
    label: 'Speaker Stack',
    category: 'audio',
    hypeBonus: 4,
    defaultColor: 'graphite',
    footprint: Object.freeze({ width: 1.5, depth: 1 }),
  }),
  Object.freeze({
    type: 'dancer_pad',
    label: 'Dancer Pad',
    category: 'platform',
    hypeBonus: 5,
    defaultColor: 'violet',
    footprint: Object.freeze({ width: 2.5, depth: 2.5 }),
  }),
]);

export const STAGE_EFFECT_CATALOG = Object.freeze([
  Object.freeze({
    type: 'color_wash',
    label: 'Color Wash',
    durationMs: 4000,
    cooldownMs: 3000,
    hypeGain: 6,
    defaultColor: 'magenta',
  }),
  Object.freeze({
    type: 'confetti',
    label: 'Confetti Burst',
    durationMs: 3500,
    cooldownMs: 5000,
    hypeGain: 10,
    defaultColor: 'gold',
  }),
  Object.freeze({
    type: 'smoke_burst',
    label: 'Smoke Burst',
    durationMs: 3000,
    cooldownMs: 4000,
    hypeGain: 7,
    defaultColor: 'white',
  }),
  Object.freeze({
    type: 'laser_sweep',
    label: 'Laser Sweep',
    durationMs: 4500,
    cooldownMs: 6000,
    hypeGain: 12,
    defaultColor: 'emerald',
  }),
  Object.freeze({
    type: 'firework_spark',
    label: 'Firework Spark',
    durationMs: 2500,
    cooldownMs: 8000,
    hypeGain: 15,
    defaultColor: 'orange',
  }),
]);

export const STAGE_CUE_KINDS = Object.freeze(['flourish', 'effect', 'callout']);

export const STAGE_HYPE_TIERS = Object.freeze([
  Object.freeze({ min: 85, label: 'Encore' }),
  Object.freeze({ min: 65, label: 'Electric' }),
  Object.freeze({ min: 40, label: 'Lively' }),
  Object.freeze({ min: 15, label: 'Warming Up' }),
  Object.freeze({ min: 0, label: 'Quiet' }),
]);

export const STAGE_VENUES = CANTINA_VENUES;
export const STAGE_PERFORMANCE_TYPES = PERFORMANCE_TYPES;

const PROP_BY_TYPE = new Map(STAGE_PROP_CATALOG.map((entry) => [entry.type, entry]));
const EFFECT_BY_TYPE = new Map(STAGE_EFFECT_CATALOG.map((entry) => [entry.type, entry]));
const CUE_KIND_SET = new Set(STAGE_CUE_KINDS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function clamp(value, min, max) {
  if (!isFiniteNumber(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function toBoundInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function normalizeRotation(degrees) {
  const modded = degrees % 360;
  return round2(modded < 0 ? modded + 360 : modded);
}

function isForbiddenKey(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value.trim());
}

function normalizeSafeKey(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    return String(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function cleanLabel(input, maxLength, fallback = '') {
  if (input === undefined || input === null) return fallback;
  if (typeof input !== 'string' || isForbiddenKey(input)) return null;
  const sanitized = sanitizeMacroText(input, maxLength);
  if (!sanitized || isForbiddenKey(sanitized)) return null;
  return sanitized;
}

function deepFreeze(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function computeBeatDurationMs(tempoBpm) {
  return round2(60_000 / tempoBpm);
}

function resolveHypeTier(score) {
  for (let i = 0; i < STAGE_HYPE_TIERS.length; i += 1) {
    if (score >= STAGE_HYPE_TIERS[i].min) return STAGE_HYPE_TIERS[i].label;
  }
  return 'Quiet';
}

function sortPendingCues(a, b) {
  if (a.scheduledAtMs !== b.scheduledAtMs) return a.scheduledAtMs - b.scheduledAtMs;
  return a.seq - b.seq;
}

function buildParityMeta() {
  const summary = getParityCoverageSummary();
  return deepFreeze({
    uiMediatorModels: summary.uiMediatorModels,
    hasBuffDisplayModel: UI_MEDIATOR_MODEL_NAMES.includes('BuffDisplayModel'),
    flourishSlots: STAGE_LIMITS.flourishSlots,
    supportedPerformanceTypes: PERFORMANCE_TYPES,
  });
}

const PARITY_META = buildParityMeta();

export function createEntertainerPropsStageRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;

  const initialNowMs = isFiniteNumber(options.initialNowMs) && options.initialNowMs >= 0
    ? options.initialNowMs
    : 0;

  const maxProps = toBoundInt(options.maxProps, STAGE_LIMITS.maxProps, 1, STAGE_LIMITS.maxPropsCap);
  const maxActiveEffects = toBoundInt(
    options.maxActiveEffects,
    STAGE_LIMITS.maxActiveEffects,
    1,
    STAGE_LIMITS.maxActiveEffectsCap,
  );
  const maxCues = toBoundInt(options.maxCues, STAGE_LIMITS.maxCues, 1, STAGE_LIMITS.maxCuesCap);
  const maxSubscribers = toBoundInt(options.maxSubscribers, STAGE_LIMITS.maxSubscribers, 1, 256);
  const hypeDecayPerSec = isFiniteNumber(options.hypeDecayPerSec)
    ? clamp(options.hypeDecayPerSec, 0, STAGE_LIMITS.maxHypeDecayPerSec)
    : STAGE_LIMITS.defaultHypeDecayPerSec;

  const initialTempo = isFiniteNumber(options.tempoBpm) && options.tempoBpm > 0
    ? clamp(options.tempoBpm, STAGE_LIMITS.minTempoBpm, STAGE_LIMITS.maxTempoBpm)
    : STAGE_LIMITS.defaultTempoBpm;

  const initialVenue = cleanLabel(options.venue, STAGE_LIMITS.maxVenueLength, CANTINA_VENUES[0])
    ?? CANTINA_VENUES[0];

  const subscribers = new Set();

  let seq = 0;
  let propSeq = 0;
  let effectSeq = 0;
  let cueSeq = 0;
  let currentNowMs = resolveInitialClock();
  let venue = initialVenue;
  let tempoBpm = initialTempo;
  let showActive = false;
  let showName = '';
  let showType = PERFORMANCE_TYPES[0];
  let showStartedAtMs = null;
  let showElapsedMs = 0;
  let props = new Map();
  let activeEffects = [];
  let effectCooldowns = new Map();
  let effectHistory = [];
  let cues = new Map();
  let cueHistory = [];
  let executedCueCount = 0;
  let cancelledCueCount = 0;
  let showHype = 0;
  let peakHype = 0;

  function resolveInitialClock() {
    if (clockFn) {
      const val = clockFn();
      if (isFiniteNumber(val) && val >= 0) return val;
    }
    return initialNowMs;
  }

  function advanceClock() {
    if (!clockFn) return currentNowMs;
    const raw = clockFn();
    if (isFiniteNumber(raw) && raw >= currentNowMs) {
      currentNowMs = raw;
    }
    return currentNowMs;
  }

  function computePropHypeBonus() {
    let total = 0;
    for (const prop of props.values()) {
      total += prop.hypeBonus;
    }
    return round2(Math.min(STAGE_LIMITS.maxPropHypeBonus, total));
  }

  function computeHypeState() {
    const propBonus = computePropHypeBonus();
    const score = round2(clamp(propBonus + showHype, 0, STAGE_LIMITS.maxHypeScore));
    if (score > peakHype) peakHype = score;
    return {
      score,
      propBonus,
      showHype: round2(showHype),
      peakScore: round2(peakHype),
      tier: resolveHypeTier(score),
    };
  }

  function addShowHype(amount) {
    const maxShowHype = STAGE_LIMITS.maxHypeScore;
    showHype = round2(clamp(showHype + amount, 0, maxShowHype));
    const current = computeHypeState();
    return current;
  }

  function nextAutoId(prefix, map, getSeq, setSeq) {
    let n = getSeq();
    while (true) {
      n += 1;
      const candidate = `${prefix}_${n}`;
      if (!map.has(candidate)) {
        setSeq(n);
        return candidate;
      }
    }
  }

  function buildSnapshot(nowMs) {
    const evalNow = isFiniteNumber(nowMs) ? Math.max(currentNowMs, nowMs) : currentNowMs;
    const beatDurationMs = computeBeatDurationMs(tempoBpm);
    const evalShowElapsed = showActive && showStartedAtMs !== null
      ? Math.max(0, evalNow - showStartedAtMs)
      : showElapsedMs;
    const currentBeat = round2(evalShowElapsed / beatDurationMs);

    const propList = [...props.values()].map((p) => ({
      id: p.id,
      type: p.type,
      label: p.label,
      category: p.category,
      color: p.color,
      x: p.x,
      y: p.y,
      z: p.z,
      rotationDeg: p.rotationDeg,
      hypeBonus: p.hypeBonus,
      placedAtMs: p.placedAtMs,
    }));

    const activeList = activeEffects
      .filter((eff) => eff.expiresAtMs > evalNow)
      .map((eff) => ({
        id: eff.id,
        type: eff.type,
        label: eff.label,
        color: eff.color,
        intensity: eff.intensity,
        source: eff.source,
        startedAtMs: eff.startedAtMs,
        durationMs: eff.durationMs,
        expiresAtMs: eff.expiresAtMs,
        remainingMs: Math.max(0, round2(eff.expiresAtMs - evalNow)),
      }));

    const effectCooldownList = STAGE_EFFECT_CATALOG.map((def) => {
      const until = effectCooldowns.get(def.type) ?? 0;
      const remainingMs = Math.max(0, round2(until - evalNow));
      return {
        type: def.type,
        label: def.label,
        durationMs: def.durationMs,
        cooldownMs: def.cooldownMs,
        hypeGain: def.hypeGain,
        defaultColor: def.defaultColor,
        ready: remainingMs === 0,
        remainingMs,
        cooldownUntilMs: until,
      };
    });

    const cueList = [...cues.values()]
      .sort(sortPendingCues)
      .map((cue) => ({
        id: cue.id,
        seq: cue.seq,
        label: cue.label,
        kind: cue.kind,
        scheduleMode: cue.scheduleMode,
        beatOffset: cue.beatOffset,
        atMs: cue.atMs,
        scheduledAtMs: cue.scheduledAtMs,
        flourishSlot: cue.flourishSlot,
        effectType: cue.effectType,
        status: cue.status,
        createdAtMs: cue.createdAtMs,
        executedAtMs: cue.executedAtMs,
        cancelledAtMs: cue.cancelledAtMs,
        triggeredEffectId: cue.triggeredEffectId,
        effectSkippedReason: cue.effectSkippedReason,
        dueInMs: cue.status === 'pending' && showActive
          ? Math.max(0, round2(cue.scheduledAtMs - evalShowElapsed))
          : null,
      }));

    const pendingCueCount = cueList.filter((cue) => cue.status === 'pending').length;
    const hype = computeHypeState();

    return deepFreeze({
      seq,
      nowMs: evalNow,
      venue,
      show: {
        active: showActive,
        name: showName,
        type: showType,
        tempoBpm,
        beatDurationMs,
        startedAtMs: showStartedAtMs,
        elapsedMs: round2(evalShowElapsed),
        currentBeat,
      },
      hype,
      props: propList,
      propCount: propList.length,
      effects: {
        active: activeList,
        activeCount: activeList.length,
        cooldowns: effectCooldownList,
        history: effectHistory.map((item) => ({ ...item })),
      },
      cues: {
        items: cueList,
        totalCount: cueList.length,
        pendingCount: pendingCueCount,
        executedCount: executedCueCount,
        cancelledCount: cancelledCueCount,
        history: cueHistory.map((item) => ({ ...item })),
      },
      limits: {
        maxProps,
        maxActiveEffects,
        maxCues,
        minTempoBpm: STAGE_LIMITS.minTempoBpm,
        maxTempoBpm: STAGE_LIMITS.maxTempoBpm,
        bounds: STAGE_BOUNDS,
      },
      parity: PARITY_META,
    });
  }

  function notifySubscribers(snap) {
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
  }

  function emit() {
    seq += 1;
    const snap = buildSnapshot(currentNowMs);
    notifySubscribers(snap);
    return snap;
  }

  function findOldestNonPendingCueId() {
    let evictCueId = null;
    let evictTs = Infinity;
    let evictSeq = Infinity;
    for (const [existingId, existing] of cues.entries()) {
      if (existing.status !== 'pending') {
        const ts = existing.executedAtMs ?? existing.cancelledAtMs ?? existing.createdAtMs;
        if (ts < evictTs || (ts === evictTs && existing.seq < evictSeq)) {
          evictTs = ts;
          evictSeq = existing.seq;
          evictCueId = existingId;
        }
      }
    }
    return evictCueId;
  }

  function placeProp(spec) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      return fail('invalid_prop', 'Prop specification must be an object');
    }
    const rawType = spec.type ?? spec.propType;
    if (typeof rawType !== 'string' || isForbiddenKey(rawType)) {
      return fail('invalid_prop_type', 'Prop type must be a valid stage prop identifier');
    }
    const normType = rawType.trim().toLowerCase();
    const def = PROP_BY_TYPE.get(normType);
    if (!def) {
      return fail('unknown_prop_type', `Unknown stage prop type: ${sanitizeMacroText(normType, 32)}`);
    }

    let propId;
    if (spec.id !== undefined) {
      propId = normalizeSafeKey(spec.id);
      if (!propId) {
        return fail('invalid_prop_id', 'Prop id must be a safe key without prototype names');
      }
    } else {
      propId = nextAutoId('prop', props, () => propSeq, (v) => { propSeq = v; });
    }

    const exists = props.has(propId);
    if (!exists && props.size >= maxProps) {
      return fail('stage_full', `Stage cannot hold more than ${maxProps} props`, { maxProps });
    }

    const rawX = spec.x !== undefined ? spec.x : 0;
    const rawY = spec.y !== undefined ? spec.y : 0;
    const rawZ = spec.z !== undefined ? spec.z : 0;
    const rawRot = spec.rotationDeg !== undefined ? spec.rotationDeg : 0;
    if (!isFiniteNumber(rawX) || !isFiniteNumber(rawY) || !isFiniteNumber(rawZ) || !isFiniteNumber(rawRot)) {
      return fail('invalid_coordinates', 'Prop coordinates and rotationDeg must be finite numbers');
    }

    const label = cleanLabel(spec.label, STAGE_LIMITS.maxLabelLength, def.label);
    if (!label) {
      return fail('invalid_label', 'Prop label must be a safe non-empty string');
    }
    const color = cleanLabel(spec.color, STAGE_LIMITS.maxColorLength, def.defaultColor);
    if (!color) {
      return fail('invalid_color', 'Prop color must be a safe non-empty string');
    }

    const now = advanceClock();
    const record = {
      id: propId,
      type: def.type,
      label,
      category: def.category,
      color,
      x: round2(clamp(rawX, STAGE_BOUNDS.minX, STAGE_BOUNDS.maxX)),
      y: round2(clamp(rawY, STAGE_BOUNDS.minY, STAGE_BOUNDS.maxY)),
      z: round2(clamp(rawZ, STAGE_BOUNDS.minZ, STAGE_BOUNDS.maxZ)),
      rotationDeg: normalizeRotation(rawRot),
      hypeBonus: def.hypeBonus,
      placedAtMs: now,
    };
    props.set(propId, record);
    const snap = emit();
    return deepFreeze({
      ok: true,
      replaced: exists,
      prop: { ...record },
      propCount: props.size,
      hype: snap.hype,
    });
  }

  function removeProp(propId) {
    const cleanId = normalizeSafeKey(propId);
    if (!cleanId) {
      return fail('invalid_prop_id', 'Prop id must be a safe key without prototype names');
    }
    advanceClock();
    const removed = props.delete(cleanId);
    if (!removed) {
      return fail('prop_not_found', `Stage prop not found: ${cleanId}`);
    }
    const snap = emit();
    return deepFreeze({
      ok: true,
      removed: true,
      id: cleanId,
      propCount: props.size,
      hype: snap.hype,
    });
  }

  function triggerEffectInternal(normType, optObj, now, defaultSource) {
    const def = EFFECT_BY_TYPE.get(normType);
    if (!def) {
      return fail('unknown_effect', `Unknown stage effect type: ${sanitizeMacroText(normType, 32)}`);
    }

    const until = effectCooldowns.get(def.type) ?? 0;
    if (now < until) {
      return fail('cooldown', `Effect ${def.type} is on cooldown`, {
        effectType: def.type,
        remainingMs: round2(until - now),
        cooldownUntilMs: until,
      });
    }

    const rawIntensity = optObj.intensity !== undefined ? optObj.intensity : 1;
    if (!isFiniteNumber(rawIntensity) || rawIntensity <= 0) {
      return fail('invalid_intensity', 'Effect intensity must be a positive finite number');
    }
    const intensity = round2(clamp(rawIntensity, STAGE_LIMITS.minIntensity, STAGE_LIMITS.maxIntensity));

    const rawDuration = optObj.durationMs !== undefined ? optObj.durationMs : def.durationMs;
    if (!isFiniteNumber(rawDuration) || rawDuration <= 0) {
      return fail('invalid_duration', 'Effect durationMs must be a positive finite number');
    }
    const durationMs = Math.round(clamp(rawDuration, STAGE_LIMITS.minEffectDurationMs, STAGE_LIMITS.maxEffectDurationMs));

    const color = cleanLabel(optObj.color, STAGE_LIMITS.maxColorLength, def.defaultColor);
    if (!color) {
      return fail('invalid_color', 'Effect color must be a safe non-empty string');
    }
    const source = cleanLabel(optObj.source, STAGE_LIMITS.maxLabelLength, defaultSource);
    if (!source) {
      return fail('invalid_source', 'Effect source must be a safe non-empty string');
    }

    // Prune already-expired entries before enforcing active cap.
    activeEffects = activeEffects.filter((eff) => eff.expiresAtMs > now);

    effectSeq += 1;
    const effectId = `fx_${effectSeq}`;
    const cooldownUntilMs = now + def.cooldownMs;
    const expiresAtMs = now + durationMs;
    effectCooldowns.set(def.type, cooldownUntilMs);

    const record = {
      id: effectId,
      type: def.type,
      label: def.label,
      color,
      intensity,
      source,
      startedAtMs: now,
      durationMs,
      expiresAtMs,
      remainingMs: durationMs,
    };
    activeEffects.push(record);
    if (activeEffects.length > maxActiveEffects) {
      activeEffects.splice(0, activeEffects.length - maxActiveEffects);
    }

    effectHistory.push({
      id: effectId,
      type: def.type,
      label: def.label,
      color,
      intensity,
      source,
      startedAtMs: now,
      durationMs,
    });
    if (effectHistory.length > STAGE_LIMITS.maxEffectHistory) {
      effectHistory.splice(0, effectHistory.length - STAGE_LIMITS.maxEffectHistory);
    }

    const hypeGain = round2(def.hypeGain * intensity);
    const hype = addShowHype(hypeGain);

    return { ok: true, effect: record, cooldownUntilMs, hypeGain, hype };
  }

  function triggerEffect(effectType, spec = {}) {
    if (typeof effectType !== 'string' || isForbiddenKey(effectType)) {
      return fail('invalid_effect_type', 'Effect type must be a valid stage effect identifier');
    }
    if (spec !== undefined && spec !== null && (typeof spec !== 'object' || Array.isArray(spec))) {
      return fail('invalid_effect_options', 'Effect options must be an object');
    }
    const normType = effectType.trim().toLowerCase();
    const optObj = spec && typeof spec === 'object' ? spec : {};
    const now = advanceClock();
    const res = triggerEffectInternal(normType, optObj, now, 'manual');
    if (!res.ok) return res;
    emit();
    return deepFreeze({
      ok: true,
      effect: { ...res.effect },
      cooldownUntilMs: res.cooldownUntilMs,
      hypeGain: res.hypeGain,
      hype: res.hype,
    });
  }

  function queueCue(spec) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      return fail('invalid_cue', 'Cue specification must be an object');
    }
    let evictCueId = null;
    if (cues.size >= maxCues) {
      evictCueId = findOldestNonPendingCueId();
      if (evictCueId === null) {
        return fail('cue_limit_reached', `Cue timeline cannot exceed ${maxCues} cues`, { maxCues });
      }
    }

    let cueId;
    if (spec.id !== undefined) {
      cueId = normalizeSafeKey(spec.id);
      if (!cueId) {
        return fail('invalid_cue_id', 'Cue id must be a safe key without prototype names');
      }
      if (cues.has(cueId)) {
        return fail('duplicate_cue_id', `Cue id already exists: ${cueId}`);
      }
    } else {
      cueId = nextAutoId('cue', cues, () => cueSeq, (v) => { cueSeq = v; });
    }

    let flourishSlot = null;
    if (spec.flourishSlot !== undefined && spec.flourishSlot !== null) {
      if (
        typeof spec.flourishSlot !== 'number'
        || !Number.isInteger(spec.flourishSlot)
        || spec.flourishSlot < 1
        || spec.flourishSlot > STAGE_LIMITS.flourishSlots
      ) {
        return fail(
          'invalid_flourish_slot',
          `flourishSlot must be an integer between 1 and ${STAGE_LIMITS.flourishSlots}`,
        );
      }
      flourishSlot = spec.flourishSlot;
    }

    let effectType = null;
    if (spec.effectType !== undefined && spec.effectType !== null && spec.effectType !== '') {
      if (typeof spec.effectType !== 'string' || isForbiddenKey(spec.effectType)) {
        return fail('invalid_effect_type', 'Cue effectType must be a valid stage effect identifier');
      }
      const normEff = spec.effectType.trim().toLowerCase();
      if (!EFFECT_BY_TYPE.has(normEff)) {
        return fail('unknown_effect', `Unknown stage effect type: ${sanitizeMacroText(normEff, 32)}`);
      }
      effectType = normEff;
    }

    let kind;
    if (spec.kind !== undefined && spec.kind !== null) {
      if (typeof spec.kind !== 'string' || isForbiddenKey(spec.kind)) {
        return fail('invalid_cue_kind', 'Cue kind must be flourish, effect, or callout');
      }
      const normKind = spec.kind.trim().toLowerCase();
      if (!CUE_KIND_SET.has(normKind)) {
        return fail('invalid_cue_kind', 'Cue kind must be flourish, effect, or callout');
      }
      kind = normKind;
    } else if (flourishSlot !== null) {
      kind = 'flourish';
    } else if (effectType !== null) {
      kind = 'effect';
    } else {
      kind = 'callout';
    }

    const defaultLabel = flourishSlot !== null
      ? `Flourish F${flourishSlot}`
      : (effectType ? EFFECT_BY_TYPE.get(effectType).label : 'Stage Cue');
    const label = cleanLabel(spec.label, STAGE_LIMITS.maxLabelLength, defaultLabel);
    if (!label) {
      return fail('invalid_label', 'Cue label must be a safe non-empty string');
    }

    const beatDurationMs = computeBeatDurationMs(tempoBpm);
    let scheduleMode;
    let beatOffset = null;
    let atMs = null;
    let scheduledAtMs;

    if (spec.beatOffset !== undefined && spec.beatOffset !== null) {
      if (!isFiniteNumber(spec.beatOffset) || spec.beatOffset < 0 || spec.beatOffset > STAGE_LIMITS.maxBeatOffset) {
        return fail(
          'invalid_beat_offset',
          `beatOffset must be a finite number between 0 and ${STAGE_LIMITS.maxBeatOffset}`,
        );
      }
      scheduleMode = 'beat';
      beatOffset = round2(spec.beatOffset);
      scheduledAtMs = round2(beatOffset * beatDurationMs);
    } else if (spec.atMs !== undefined && spec.atMs !== null) {
      if (!isFiniteNumber(spec.atMs) || spec.atMs < 0 || spec.atMs > STAGE_LIMITS.maxCueOffsetMs) {
        return fail(
          'invalid_at_ms',
          `atMs must be a finite number between 0 and ${STAGE_LIMITS.maxCueOffsetMs}`,
        );
      }
      scheduleMode = 'time';
      atMs = round2(spec.atMs);
      scheduledAtMs = atMs;
    } else {
      scheduleMode = 'time';
      atMs = showActive ? round2(showElapsedMs) : 0;
      scheduledAtMs = atMs;
    }

    const now = advanceClock();
    if (spec.id !== undefined) {
      cueSeq += 1;
    }
    const record = {
      id: cueId,
      seq: cueSeq,
      label,
      kind,
      scheduleMode,
      beatOffset,
      atMs,
      scheduledAtMs,
      flourishSlot,
      effectType,
      status: 'pending',
      createdAtMs: now,
      executedAtMs: null,
      cancelledAtMs: null,
      triggeredEffectId: null,
      effectSkippedReason: null,
    };
    if (evictCueId !== null) {
      cues.delete(evictCueId);
    }
    cues.set(cueId, record);
    emit();
    return deepFreeze({
      ok: true,
      cue: { ...record },
      pendingCount: [...cues.values()].filter((c) => c.status === 'pending').length,
    });
  }

  function cancelCue(cueId) {
    const cleanId = normalizeSafeKey(cueId);
    if (!cleanId) {
      return fail('invalid_cue_id', 'Cue id must be a safe key without prototype names');
    }
    const cue = cues.get(cleanId);
    if (!cue) {
      return fail('cue_not_found', `Cue not found: ${cleanId}`);
    }
    if (cue.status !== 'pending') {
      return fail('cue_not_pending', `Cue ${cleanId} is already ${cue.status}`, { status: cue.status });
    }
    const now = advanceClock();
    cue.status = 'cancelled';
    cue.cancelledAtMs = now;
    cancelledCueCount += 1;
    emit();
    return deepFreeze({
      ok: true,
      cancelled: true,
      cue: { ...cue },
    });
  }

  function setTempoBpm(bpm) {
    if (!isFiniteNumber(bpm) || bpm <= 0) {
      return fail('invalid_tempo', 'tempoBpm must be a positive finite number');
    }
    const clampedBpm = round2(clamp(bpm, STAGE_LIMITS.minTempoBpm, STAGE_LIMITS.maxTempoBpm));
    const clamped = clampedBpm !== bpm;
    tempoBpm = clampedBpm;
    const beatDurationMs = computeBeatDurationMs(tempoBpm);

    let rescheduledCues = 0;
    for (const cue of cues.values()) {
      if (cue.status === 'pending' && cue.scheduleMode === 'beat' && cue.beatOffset !== null) {
        cue.scheduledAtMs = round2(cue.beatOffset * beatDurationMs);
        rescheduledCues += 1;
      }
    }

    advanceClock();
    emit();
    return deepFreeze({
      ok: true,
      tempoBpm,
      beatDurationMs,
      clamped,
      rescheduledCues,
    });
  }

  function startShow(spec = {}) {
    if (spec !== undefined && spec !== null && (typeof spec !== 'object' || Array.isArray(spec))) {
      return fail('invalid_show_options', 'startShow options must be an object');
    }
    const optObj = spec && typeof spec === 'object' ? spec : {};

    if (optObj.tempoBpm !== undefined) {
      if (!isFiniteNumber(optObj.tempoBpm) || optObj.tempoBpm <= 0) {
        return fail('invalid_tempo', 'tempoBpm must be a positive finite number');
      }
      tempoBpm = round2(clamp(optObj.tempoBpm, STAGE_LIMITS.minTempoBpm, STAGE_LIMITS.maxTempoBpm));
      const beatDurationMs = computeBeatDurationMs(tempoBpm);
      for (const cue of cues.values()) {
        if (cue.status === 'pending' && cue.scheduleMode === 'beat' && cue.beatOffset !== null) {
          cue.scheduledAtMs = round2(cue.beatOffset * beatDurationMs);
        }
      }
    }

    if (optObj.name !== undefined) {
      const cleanName = cleanLabel(optObj.name, STAGE_LIMITS.maxShowNameLength, '');
      if (cleanName === null) {
        return fail('invalid_name', 'Show name must be a safe string');
      }
      showName = cleanName;
    } else if (!showName) {
      showName = 'Cantina Showcase';
    }

    if (optObj.type !== undefined) {
      if (typeof optObj.type !== 'string' || !PERFORMANCE_TYPES.includes(optObj.type.trim().toLowerCase())) {
        return fail('invalid_type', 'Show type must be "music" or "dance"');
      }
      showType = optObj.type.trim().toLowerCase();
    }

    if (optObj.venue !== undefined) {
      const cleanVenue = cleanLabel(optObj.venue, STAGE_LIMITS.maxVenueLength, null);
      if (!cleanVenue) {
        return fail('invalid_venue', 'Venue must be a safe non-empty string');
      }
      venue = cleanVenue;
    }

    const now = advanceClock();
    showActive = true;
    showStartedAtMs = now;
    showElapsedMs = 0;

    const snap = emit();
    return deepFreeze({
      ok: true,
      show: snap.show,
      venue: snap.venue,
    });
  }

  function stopShow() {
    const now = advanceClock();
    const wasActive = showActive;
    if (showActive && showStartedAtMs !== null) {
      showElapsedMs = round2(Math.max(0, now - showStartedAtMs));
    }
    showActive = false;
    const snap = emit();
    return deepFreeze({
      ok: true,
      stopped: wasActive,
      show: snap.show,
      hype: snap.hype,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite timestamp');
    }
    if (nowMs < currentNowMs) {
      return deepFreeze({
        ok: true,
        skipped: true,
        nowMs: currentNowMs,
        deltaMs: 0,
        expiredEffects: [],
        executedCues: [],
        hype: computeHypeState(),
      });
    }

    const deltaMs = round2(nowMs - currentNowMs);
    currentNowMs = nowMs;

    let changed = false;

    // 1. Decay dynamic show hype monotonically over elapsed time before new boosts.
    if (deltaMs > 0 && showHype > 0 && hypeDecayPerSec > 0) {
      const decay = (deltaMs / 1000) * hypeDecayPerSec;
      const nextHype = round2(Math.max(0, showHype - decay));
      if (nextHype !== showHype) {
        showHype = nextHype;
        changed = true;
      }
    }

    // 2. Expire finished active effects.
    const expiredEffects = [];
    const remainingEffects = [];
    for (let i = 0; i < activeEffects.length; i += 1) {
      const eff = activeEffects[i];
      if (eff.expiresAtMs <= nowMs) {
        expiredEffects.push({ id: eff.id, type: eff.type, expiredAtMs: nowMs });
        changed = true;
      } else {
        eff.remainingMs = round2(eff.expiresAtMs - nowMs);
        remainingEffects.push(eff);
      }
    }
    activeEffects = remainingEffects;

    // 3. Advance show clock and execute due pending cues deterministically.
    const executedCues = [];
    if (showActive && showStartedAtMs !== null) {
      showElapsedMs = round2(Math.max(0, nowMs - showStartedAtMs));
      const due = [...cues.values()]
        .filter((cue) => cue.status === 'pending' && cue.scheduledAtMs <= showElapsedMs)
        .sort(sortPendingCues);

      for (let i = 0; i < due.length; i += 1) {
        const cue = due[i];
        cue.status = 'executed';
        cue.executedAtMs = nowMs;
        executedCueCount += 1;
        changed = true;

        const baseGain = cue.kind === 'flourish' ? 4 : (cue.kind === 'effect' ? 3 : 2);
        addShowHype(baseGain);

        if (cue.effectType) {
          const effRes = triggerEffectInternal(cue.effectType, {}, nowMs, `cue:${cue.id}`);
          if (effRes.ok) {
            cue.triggeredEffectId = effRes.effect.id;
          } else {
            cue.effectSkippedReason = effRes.code;
          }
        }

        const entry = {
          id: cue.id,
          label: cue.label,
          kind: cue.kind,
          flourishSlot: cue.flourishSlot,
          effectType: cue.effectType,
          scheduledAtMs: cue.scheduledAtMs,
          executedAtMs: nowMs,
          triggeredEffectId: cue.triggeredEffectId,
          effectSkippedReason: cue.effectSkippedReason,
        };
        executedCues.push(entry);
        cueHistory.push(entry);
        if (cueHistory.length > STAGE_LIMITS.maxCueHistory) {
          cueHistory.splice(0, cueHistory.length - STAGE_LIMITS.maxCueHistory);
        }
      }
    }

    const hype = computeHypeState();
    if (changed || (showActive && deltaMs > 0)) {
      emit();
    }

    return deepFreeze({
      ok: true,
      skipped: false,
      nowMs,
      deltaMs,
      expiredEffects,
      executedCues,
      hype,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Maximum subscriber count (${maxSubscribers}) exceeded`);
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
    seq = 0;
    propSeq = 0;
    effectSeq = 0;
    cueSeq = 0;
    currentNowMs = resolveInitialClock();
    venue = initialVenue;
    tempoBpm = initialTempo;
    showActive = false;
    showName = '';
    showType = PERFORMANCE_TYPES[0];
    showStartedAtMs = null;
    showElapsedMs = 0;
    props = new Map();
    activeEffects = [];
    effectCooldowns = new Map();
    effectHistory = [];
    cues = new Map();
    cueHistory = [];
    executedCueCount = 0;
    cancelledCueCount = 0;
    showHype = 0;
    peakHype = 0;

    const snap = buildSnapshot(currentNowMs);
    notifySubscribers(snap);
    return snap;
  }

  return Object.freeze({
    placeProp,
    removeProp,
    triggerEffect,
    queueCue,
    cancelCue,
    setTempoBpm,
    startShow,
    stopShow,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

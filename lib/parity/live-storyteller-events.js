// Live Storyteller Props, Event Spawner & Choreography Director runtime.
// Pure, zero-host-path ESM (no node:* imports, no Buffer, no Node-only globals).
// Reuses existing lib/parity exports:
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/combat-messages.js (CombatEffectTracker, COMBAT_MESSAGE_NAMES)
//   - lib/parity/controller-wave7.js (CONTROLLER_WAVE7_CODES)
//   - lib/parity/environment-messages.js (ENVIRONMENT_OPCODES)
//   - lib/parity/index.js (getParityWireOwner, getParityControllerOwner)

import { SAFE_KEY_RE } from './ui-mediators.js';
import { CombatEffectTracker, COMBAT_MESSAGE_NAMES } from './combat-messages.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import { ENVIRONMENT_OPCODES } from './environment-messages.js';
import { getParityWireOwner, getParityControllerOwner } from './index.js';

export const STORYTELLER_PHASES = Object.freeze([
  'draft',
  'active',
  'paused',
  'ended',
]);

export const STORYTELLER_PHASE_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['active', 'ended']),
  active: Object.freeze(['paused', 'ended']),
  paused: Object.freeze(['active', 'ended']),
  ended: Object.freeze([]),
});

export const STORYTELLER_DEFAULT_COSTS = Object.freeze({
  event: 5,
  prop: 1,
  actor: 3,
  effect: 2,
});

export const STORYTELLER_LIMITS = Object.freeze({
  maxEvents: 16,
  maxPropsPerEvent: 64,
  maxActorsPerEvent: 32,
  maxEffectsPerEvent: 64,
  maxTotalEntities: 256,
  minRadius: 1,
  maxRadius: 512,
  defaultRadius: 50,
  minTtlMs: 1,
  maxTtlMs: 86_400_000,
  defaultEventTtlMs: 3_600_000,
  defaultEffectTtlMs: 10_000,
  defaultTokenBudget: 100,
  maxTokenBudget: 10_000,
  maxTokenCost: 1_000,
  maxSubscribers: 64,
  maxChoreographyLog: 128,
  maxTokenLedger: 128,
  maxLabelLength: 80,
  maxTemplateLength: 160,
  maxPlanetLength: 48,
});

const EFFECT_MESSAGE_NAMES = Object.freeze(
  COMBAT_MESSAGE_NAMES.filter((name) =>
    name === 'PlayClientEffectObjectMessage' ||
    name === 'PlayClientEffectLocMessage' ||
    name === 'PlayClientEventLocMessage' ||
    name === 'PlayMusicMessage',
  ),
);

export const STORYTELLER_PROTOCOL_REFS = Object.freeze({
  tokenControllerCode: CONTROLLER_WAVE7_CODES.CM_getTokenForObject,
  tokenControllerOwner: getParityControllerOwner(CONTROLLER_WAVE7_CODES.CM_getTokenForObject),
  serverTimeOpcode: ENVIRONMENT_OPCODES.ServerTimeMessage,
  serverWeatherOpcode: ENVIRONMENT_OPCODES.ServerWeatherMessage,
  serverTimeOwner: getParityWireOwner('ServerTimeMessage'),
  effectMessages: EFFECT_MESSAGE_NAMES,
  effectOwners: Object.freeze(
    Object.fromEntries(EFFECT_MESSAGE_NAMES.map((name) => [name, getParityWireOwner(name)])),
  ),
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_EFFECT_TYPES = new Set(['loc', 'object', 'event', 'music']);
const ALLOWED_ACTOR_ROLES = new Set(['npc', 'hostile', 'neutral', 'entertainer', 'vendor', 'boss']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const DISTANCE_EPSILON = 1e-6;
const MAX_COORDINATE_ABS = 16_384;
const DEFAULT_PROP_TEMPLATE = 'object/tangible/storyteller/prop_stage_marker.iff';
const DEFAULT_ACTOR_TEMPLATE = 'object/mobile/storyteller/npc_extra.iff';
const DEFAULT_EFFECT_NAME = 'clienteffect/storyteller_spark.cef';
const DEFAULT_PLANET = 'tatooine';

function ok(data) {
  return Object.freeze({ ok: true, ...data });
}

function fail(error, message, extra = null) {
  return Object.freeze(extra ? { ok: false, error, message, ...extra } : { ok: false, error, message });
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(value) {
  if (!value || typeof value !== 'object') return false;
  const names = Object.getOwnPropertyNames(value);
  for (const name of names) {
    if (FORBIDDEN_KEYS.has(name)) return true;
  }
  return false;
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampInt(value, fallback, min, max) {
  if (!isFiniteNumber(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function sanitizeText(value, maxLen, fallback = '') {
  if (typeof value !== 'string') {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, maxLen);
    if (typeof value === 'boolean') return String(value);
    return fallback;
  }
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeTemplatePath(value, fallback) {
  const cleaned = sanitizeText(value, STORYTELLER_LIMITS.maxTemplateLength, fallback);
  if (!cleaned || cleaned.includes('..') || FORBIDDEN_KEYS.has(cleaned)) return fallback;
  return cleaned;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) deepFreeze(value[i]);
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function validateVector(raw, fallback = null) {
  if (raw === undefined || raw === null) {
    return fallback ? { x: fallback.x, y: fallback.y, z: fallback.z } : null;
  }
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) return null;
  const x = raw.x === undefined ? 0 : raw.x;
  const y = raw.y === undefined ? 0 : raw.y;
  const z = raw.z === undefined ? 0 : raw.z;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  if (
    Math.abs(x) > MAX_COORDINATE_ABS ||
    Math.abs(y) > MAX_COORDINATE_ABS ||
    Math.abs(z) > MAX_COORDINATE_ABS
  ) {
    return null;
  }
  return { x, y, z };
}

function validateMetadata(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: {} };
  if (!isPlainObject(raw) || hasForbiddenOwnKey(raw)) {
    return { ok: false, error: 'forbidden-key' };
  }
  const out = {};
  const entries = Object.entries(raw);
  if (entries.length > 16) return { ok: false, error: 'metadata-limit' };
  for (const [k, v] of entries) {
    if (!isSafeKey(k)) return { ok: false, error: 'forbidden-key' };
    if (typeof v === 'string') {
      out[k] = sanitizeText(v, 120, '');
    } else if (typeof v === 'number') {
      if (!Number.isFinite(v)) return { ok: false, error: 'non-finite' };
      out[k] = v;
    } else if (typeof v === 'boolean') {
      out[k] = v;
    } else if (v === null) {
      out[k] = null;
    } else {
      return { ok: false, error: 'invalid-metadata-value' };
    }
  }
  return { ok: true, value: out };
}

function distance3D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function isObjectIdLike(value) {
  if (typeof value === 'bigint') return value >= 0n;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0;
  if (typeof value === 'string') return /^\d{1,20}$/.test(value);
  return false;
}

function normalizeObjectIdString(value) {
  if (value === undefined || value === null || value === '') return '0';
  if (!isObjectIdLike(value)) return null;
  return String(value);
}

function clonePosition(pos) {
  return { x: pos.x, y: pos.y, z: pos.z };
}

function computeRemainingMs(entity, phase, refNowMs) {
  if (entity.expiresAtMs === null) {
    return entity.remainingTtlMs !== undefined ? entity.remainingTtlMs : null;
  }
  if (phase === 'paused') {
    return entity.remainingTtlMs !== undefined ? entity.remainingTtlMs : Math.max(0, entity.expiresAtMs - refNowMs);
  }
  if (phase === 'ended') return 0;
  return Math.max(0, entity.expiresAtMs - refNowMs);
}

export function createStorytellerEventsRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};

  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;

  const maxRadius = clampInt(options.maxRadius, STORYTELLER_LIMITS.maxRadius, 1, 2048);
  const rawMinRadius = isFiniteNumber(options.minRadius) && options.minRadius > 0
    ? options.minRadius
    : STORYTELLER_LIMITS.minRadius;
  const minRadius = Math.min(rawMinRadius, maxRadius);
  const defaultRadius = Math.min(
    maxRadius,
    Math.max(minRadius, clampInt(options.defaultRadius, STORYTELLER_LIMITS.defaultRadius, 1, 2048)),
  );

  const limits = Object.freeze({
    maxEvents: clampInt(options.maxEvents, STORYTELLER_LIMITS.maxEvents, 1, 128),
    maxPropsPerEvent: clampInt(options.maxPropsPerEvent, STORYTELLER_LIMITS.maxPropsPerEvent, 1, 512),
    maxActorsPerEvent: clampInt(options.maxActorsPerEvent, STORYTELLER_LIMITS.maxActorsPerEvent, 1, 256),
    maxEffectsPerEvent: clampInt(options.maxEffectsPerEvent, STORYTELLER_LIMITS.maxEffectsPerEvent, 1, 512),
    maxTotalEntities: clampInt(options.maxTotalEntities, STORYTELLER_LIMITS.maxTotalEntities, 1, 2048),
    minRadius,
    maxRadius,
    defaultRadius,
    defaultEventTtlMs: clampInt(options.defaultEventTtlMs, STORYTELLER_LIMITS.defaultEventTtlMs, STORYTELLER_LIMITS.minTtlMs, STORYTELLER_LIMITS.maxTtlMs),
    defaultEffectTtlMs: clampInt(options.defaultEffectTtlMs, STORYTELLER_LIMITS.defaultEffectTtlMs, STORYTELLER_LIMITS.minTtlMs, STORYTELLER_LIMITS.maxTtlMs),
    maxSubscribers: clampInt(options.maxSubscribers, STORYTELLER_LIMITS.maxSubscribers, 1, 256),
    maxChoreographyLog: clampInt(options.maxChoreographyLog, STORYTELLER_LIMITS.maxChoreographyLog, 8, 1024),
    maxTokenLedger: clampInt(options.maxTokenLedger, STORYTELLER_LIMITS.maxTokenLedger, 8, 1024),
  });

  const costInput = isPlainObject(options.costs) && !hasForbiddenOwnKey(options.costs) ? options.costs : {};
  const costs = Object.freeze({
    event: clampInt(costInput.event, STORYTELLER_DEFAULT_COSTS.event, 0, STORYTELLER_LIMITS.maxTokenCost),
    prop: clampInt(costInput.prop, STORYTELLER_DEFAULT_COSTS.prop, 0, STORYTELLER_LIMITS.maxTokenCost),
    actor: clampInt(costInput.actor, STORYTELLER_DEFAULT_COSTS.actor, 0, STORYTELLER_LIMITS.maxTokenCost),
    effect: clampInt(costInput.effect, STORYTELLER_DEFAULT_COSTS.effect, 0, STORYTELLER_LIMITS.maxTokenCost),
  });

  const initialBudget = clampInt(
    options.tokenBudget,
    STORYTELLER_LIMITS.defaultTokenBudget,
    0,
    STORYTELLER_LIMITS.maxTokenBudget,
  );
  const refundOnRemove = Boolean(options.refundOnRemove);

  const effectTracker = new CombatEffectTracker({
    maxEffects: Math.max(16, Math.min(2048, limits.maxTotalEntities)),
  });

  let lastNowMs = initialNowMs;
  let nextEventSeq = 1;
  let nextEntitySeq = 1;
  let nextLedgerSeq = 1;
  let nextLogSeq = 1;
  let tokensSpent = 0;
  let expiredEventsCount = 0;
  let expiredEntitiesCount = 0;

  const events = new Map();
  const subscribers = new Set();
  const tokenLedger = [];
  const choreographyLog = [];

  function capTimestamp(value) {
    return value > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : value;
  }

  function readClockNow() {
    if (clockFn) {
      const sampled = capTimestamp(clockFn());
      if (isFiniteNumber(sampled)) {
        if (sampled > lastNowMs) lastNowMs = sampled;
        return lastNowMs;
      }
    }
    return lastNowMs;
  }

  function resolveSnapshotNow(explicitNowMs) {
    if (explicitNowMs === undefined) return readClockNow();
    if (!isFiniteNumber(explicitNowMs)) return null;
    const capped = capTimestamp(explicitNowMs);
    return capped < lastNowMs ? lastNowMs : capped;
  }

  function pushLedger(entry) {
    tokenLedger.push({
      seq: nextLedgerSeq++,
      ...entry,
    });
    while (tokenLedger.length > limits.maxTokenLedger) {
      tokenLedger.shift();
    }
  }

  function pushChoreography(action, eventId, label, timestampMs, details = null) {
    const item = {
      seq: nextLogSeq++,
      action,
      eventId,
      label: sanitizeText(label, STORYTELLER_LIMITS.maxLabelLength, action),
      timestampMs,
    };
    if (details) item.details = details;
    choreographyLog.push(item);
    while (choreographyLog.length > limits.maxChoreographyLog) {
      choreographyLog.shift();
    }
  }

  function totalEntityCount() {
    let total = 0;
    for (const ev of events.values()) {
      total += ev.props.size + ev.actors.size + ev.effects.size;
    }
    return total;
  }

  function resolveCost(rawCost, defaultCost) {
    if (rawCost === undefined) return { ok: true, value: defaultCost };
    if (!isFiniteNumber(rawCost) || !Number.isInteger(rawCost) || rawCost < 0 || rawCost > STORYTELLER_LIMITS.maxTokenCost) {
      return { ok: false, error: 'invalid-token-cost' };
    }
    return { ok: true, value: rawCost };
  }

  function resolveTtl(rawTtl, defaultTtl) {
    if (rawTtl === undefined) return { ok: true, value: defaultTtl };
    if (rawTtl === null) return { ok: true, value: null };
    if (!isFiniteNumber(rawTtl) || rawTtl < STORYTELLER_LIMITS.minTtlMs || rawTtl > STORYTELLER_LIMITS.maxTtlMs) {
      return { ok: false, error: 'invalid-ttl' };
    }
    return { ok: true, value: rawTtl };
  }

  function canAfford(event, cost) {
    const globalRemaining = initialBudget - tokensSpent;
    if (cost > globalRemaining) {
      return {
        ok: false,
        error: 'insufficient-tokens',
        message: `Need ${cost} token(s), ${globalRemaining} remaining in global budget`,
      };
    }
    if (event && event.tokenBudget !== null) {
      const eventRemaining = event.tokenBudget - event.tokensSpent;
      if (cost > eventRemaining) {
        return {
          ok: false,
          error: 'event-budget-exceeded',
          message: `Need ${cost} token(s), ${eventRemaining} remaining in event budget`,
        };
      }
    }
    return { ok: true };
  }

  function chargeTokens(kind, event, entityId, cost, nowMs) {
    if (cost === 0) return;
    tokensSpent += cost;
    if (event) event.tokensSpent += cost;
    pushLedger({
      kind,
      direction: 'charge',
      eventId: event ? event.id : null,
      entityId: entityId ?? null,
      amount: cost,
      balanceAfter: initialBudget - tokensSpent,
      timestampMs: nowMs,
    });
  }

  function refundTokens(kind, event, entityId, cost, nowMs) {
    if (!refundOnRemove || cost <= 0) return;
    tokensSpent = Math.max(0, tokensSpent - cost);
    if (event) event.tokensSpent = Math.max(0, event.tokensSpent - cost);
    pushLedger({
      kind,
      direction: 'refund',
      eventId: event ? event.id : null,
      entityId: entityId ?? null,
      amount: cost,
      balanceAfter: initialBudget - tokensSpent,
      timestampMs: nowMs,
    });
  }

  function stopTrackerEffect(entity) {
    if (entity.effectType === 'object' && entity.targetObjectId) {
      effectTracker.apply({
        type: 'StopClientEffectObjectByLabelMessage',
        objectId: entity.targetObjectId,
        label: entity.id,
        softTerminate: false,
      });
    }
  }

  function clearEventEntities(event, nowMs = lastNowMs) {
    for (const prop of event.props.values()) {
      refundTokens(prop.kind, event, prop.id, prop.tokenCost, nowMs);
    }
    for (const actor of event.actors.values()) {
      refundTokens(actor.kind, event, actor.id, actor.tokenCost, nowMs);
    }
    for (const eff of event.effects.values()) {
      stopTrackerEffect(eff);
      refundTokens(eff.kind, event, eff.id, eff.tokenCost, nowMs);
    }
    event.props.clear();
    event.actors.clear();
    event.effects.clear();
  }

  function buildEntitySnapshot(entity, phase, refNowMs) {
    const remainingMs = computeRemainingMs(entity, phase, refNowMs);
    const expired = phase === 'ended' || (entity.expiresAtMs !== null && phase === 'active' && refNowMs >= entity.expiresAtMs);
    const base = {
      id: entity.id,
      eventId: entity.eventId,
      kind: entity.kind,
      label: entity.label,
      position: clonePosition(entity.position),
      distanceFromCenter: entity.distanceFromCenter,
      tokenCost: entity.tokenCost,
      createdAtMs: entity.createdAtMs,
      ttlMs: entity.ttlMs,
      expiresAtMs: entity.expiresAtMs,
      remainingMs,
      expired,
      choreographyCue: entity.choreographyCue,
      metadata: { ...entity.metadata },
    };
    if (entity.kind === 'prop') {
      base.template = entity.template;
      base.yaw = entity.yaw;
      base.scale = entity.scale;
    } else if (entity.kind === 'actor') {
      base.template = entity.template;
      base.role = entity.role;
      base.faction = entity.faction;
      base.behavior = entity.behavior;
      base.yaw = entity.yaw;
    } else if (entity.kind === 'effect') {
      base.effectName = entity.effectName;
      base.effectType = entity.effectType;
      base.targetObjectId = entity.targetObjectId;
    }
    return base;
  }

  function buildSnapshot(refNowMs) {
    const phaseCounts = { draft: 0, active: 0, paused: 0, ended: 0 };
    const eventSnapshots = [];
    let propsTotal = 0;
    let actorsTotal = 0;
    let effectsTotal = 0;

    for (const ev of events.values()) {
      phaseCounts[ev.phase] += 1;
      const props = [];
      for (const p of ev.props.values()) props.push(buildEntitySnapshot(p, ev.phase, refNowMs));
      const actors = [];
      for (const a of ev.actors.values()) actors.push(buildEntitySnapshot(a, ev.phase, refNowMs));
      const effects = [];
      for (const ef of ev.effects.values()) effects.push(buildEntitySnapshot(ef, ev.phase, refNowMs));

      propsTotal += props.length;
      actorsTotal += actors.length;
      effectsTotal += effects.length;

      let remainingMs = null;
      if (ev.phase === 'ended') {
        remainingMs = 0;
      } else if (ev.phase === 'paused') {
        remainingMs = ev.remainingTtlMs;
      } else if (ev.expiresAtMs !== null) {
        remainingMs = Math.max(0, ev.expiresAtMs - refNowMs);
      } else {
        remainingMs = ev.ttlMs;
      }

      eventSnapshots.push({
        id: ev.id,
        title: ev.title,
        planet: ev.planet,
        phase: ev.phase,
        center: clonePosition(ev.center),
        radius: ev.radius,
        tokenBudget: ev.tokenBudget,
        tokensSpent: ev.tokensSpent,
        tokensRemaining: ev.tokenBudget === null ? null : Math.max(0, ev.tokenBudget - ev.tokensSpent),
        createdAtMs: ev.createdAtMs,
        startedAtMs: ev.startedAtMs,
        pausedAtMs: ev.pausedAtMs,
        endedAtMs: ev.endedAtMs,
        ttlMs: ev.ttlMs,
        expiresAtMs: ev.expiresAtMs,
        remainingMs,
        props,
        actors,
        effects,
        entityCount: props.length + actors.length + effects.length,
        metadata: { ...ev.metadata },
      });
    }

    const combatSnap = effectTracker.getSnapshot();
    const snapshot = {
      nowMs: refNowMs,
      phaseCounts,
      budget: {
        total: initialBudget,
        spent: tokensSpent,
        remaining: Math.max(0, initialBudget - tokensSpent),
        refundOnRemove,
        ledger: tokenLedger.map((entry) => ({ ...entry })),
      },
      limits: { ...limits },
      costs: { ...costs },
      protocolRefs: {
        tokenControllerCode: STORYTELLER_PROTOCOL_REFS.tokenControllerCode,
        tokenControllerOwner: STORYTELLER_PROTOCOL_REFS.tokenControllerOwner,
        serverTimeOpcode: STORYTELLER_PROTOCOL_REFS.serverTimeOpcode,
        serverWeatherOpcode: STORYTELLER_PROTOCOL_REFS.serverWeatherOpcode,
        serverTimeOwner: STORYTELLER_PROTOCOL_REFS.serverTimeOwner,
        effectMessages: [...STORYTELLER_PROTOCOL_REFS.effectMessages],
        effectOwners: { ...STORYTELLER_PROTOCOL_REFS.effectOwners },
      },
      events: eventSnapshots,
      totalEntities: propsTotal + actorsTotal + effectsTotal,
      totals: {
        events: events.size,
        props: propsTotal,
        actors: actorsTotal,
        effects: effectsTotal,
        expiredEvents: expiredEventsCount,
        expiredEntities: expiredEntitiesCount,
      },
      activeCombatEffects: combatSnap.effects,
      activeMusic: combatSnap.music,
      choreographyLog: choreographyLog.map((entry) => ({
        ...entry,
        ...(entry.details ? { details: { ...entry.details } } : {}),
      })),
    };

    return deepFreeze(snapshot);
  }

  function emit(refNowMs = lastNowMs) {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(refNowMs);
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so all listeners still receive state updates.
      }
    }
  }

  function resolveEntityPosition(event, rawPos) {
    const pos = validateVector(rawPos, event.center);
    if (!pos) {
      return { ok: false, error: 'invalid-position', message: 'Position must contain finite x/y/z coordinates' };
    }
    const distance = distance3D(event.center, pos);
    if (!Number.isFinite(distance) || distance > event.radius + DISTANCE_EPSILON) {
      return {
        ok: false,
        error: 'out-of-bounds',
        message: `Position distance ${distance.toFixed(2)} exceeds event radius ${event.radius}`,
        distance,
        maxRadius: event.radius,
      };
    }
    return { ok: true, position: pos, distance };
  }

  function generateEventId() {
    while (true) {
      const candidate = `evt_${nextEventSeq++}`;
      if (!events.has(candidate)) return candidate;
    }
  }

  function generateEntityId(event, prefix) {
    while (true) {
      const candidate = `${prefix}_${nextEntitySeq++}`;
      if (!event.props.has(candidate) && !event.actors.has(candidate) && !event.effects.has(candidate)) {
        return candidate;
      }
    }
  }

  function createEvent(spec = {}) {
    if (!isPlainObject(spec) || hasForbiddenOwnKey(spec)) {
      return fail('invalid-spec', 'Event spec must be a safe plain object');
    }
    let evictId = null;
    if (events.size >= limits.maxEvents) {
      let oldestEndedAt = Infinity;
      for (const [evId, ev] of events) {
        if (ev.phase === 'ended') {
          const endedAt = ev.endedAtMs ?? ev.createdAtMs;
          if (evictId === null || endedAt < oldestEndedAt) {
            evictId = evId;
            oldestEndedAt = endedAt;
          }
        }
      }
      if (evictId === null) {
        return fail('event-limit', `Maximum event count (${limits.maxEvents}) reached`);
      }
    }

    let id;
    if (spec.id !== undefined) {
      if (!isSafeKey(spec.id)) {
        return fail('forbidden-key', 'Invalid or forbidden event id');
      }
      if (events.has(spec.id)) {
        return fail('duplicate-event-id', `Event id "${spec.id}" already exists`);
      }
      id = spec.id;
    } else {
      id = generateEventId();
    }

    const phase = spec.phase === undefined ? 'draft' : spec.phase;
    if (phase !== 'draft' && phase !== 'active') {
      return fail('invalid-phase', `Events must start in "draft" or "active", got "${String(phase)}"`);
    }

    const center = validateVector(spec.center, { x: 0, y: 0, z: 0 });
    if (!center) {
      return fail('invalid-position', 'Event center must contain finite x/y/z coordinates');
    }

    const radius = spec.radius === undefined ? limits.defaultRadius : spec.radius;
    if (!isFiniteNumber(radius) || radius < limits.minRadius || radius > limits.maxRadius) {
      return fail(
        'invalid-radius',
        `Event radius must be a finite number in [${limits.minRadius}, ${limits.maxRadius}]`,
      );
    }

    const ttlRes = resolveTtl(spec.ttlMs, limits.defaultEventTtlMs);
    if (!ttlRes.ok) {
      return fail(ttlRes.error, 'Event ttlMs must be null or a finite positive duration in bounds');
    }

    let eventTokenBudget = null;
    if (spec.tokenBudget !== undefined && spec.tokenBudget !== null) {
      if (
        !isFiniteNumber(spec.tokenBudget) ||
        !Number.isInteger(spec.tokenBudget) ||
        spec.tokenBudget < 0 ||
        spec.tokenBudget > STORYTELLER_LIMITS.maxTokenBudget
      ) {
        return fail('invalid-token-budget', 'Event tokenBudget must be a non-negative finite integer');
      }
      eventTokenBudget = spec.tokenBudget;
    }

    const costRes = resolveCost(spec.tokenCost, costs.event);
    if (!costRes.ok) {
      return fail(costRes.error, 'Event tokenCost must be a non-negative finite integer');
    }

    const metaRes = validateMetadata(spec.metadata);
    if (!metaRes.ok) {
      return fail(metaRes.error, 'Event metadata contains invalid or forbidden keys/values');
    }

    const mockBudgetOwner = eventTokenBudget === null ? null : { tokenBudget: eventTokenBudget, tokensSpent: 0 };
    const afford = canAfford(mockBudgetOwner, costRes.value);
    if (!afford.ok) {
      return fail(afford.error, afford.message);
    }

    const rawSpecNow = isFiniteNumber(spec.nowMs) ? capTimestamp(spec.nowMs) : NaN;
    const nowMs = isFiniteNumber(rawSpecNow) && rawSpecNow >= lastNowMs ? rawSpecNow : readClockNow();
    if (nowMs > lastNowMs) lastNowMs = nowMs;

    const title = sanitizeText(spec.title, STORYTELLER_LIMITS.maxLabelLength, `Storyteller Event ${id}`);
    const planet = sanitizeText(spec.planet, STORYTELLER_LIMITS.maxPlanetLength, DEFAULT_PLANET);

    const event = {
      id,
      title,
      planet,
      phase,
      center,
      radius,
      tokenBudget: eventTokenBudget,
      tokensSpent: 0,
      createdAtMs: nowMs,
      startedAtMs: phase === 'active' ? nowMs : null,
      pausedAtMs: null,
      endedAtMs: null,
      ttlMs: ttlRes.value,
      remainingTtlMs: ttlRes.value,
      expiresAtMs: phase === 'active' && ttlRes.value !== null ? capTimestamp(nowMs + ttlRes.value) : null,
      props: new Map(),
      actors: new Map(),
      effects: new Map(),
      metadata: metaRes.value,
    };

    if (evictId !== null) {
      events.delete(evictId);
    }
    events.set(id, event);
    chargeTokens('event', event, id, costRes.value, nowMs);
    pushChoreography('event-created', id, title, nowMs, { phase, radius });
    emit(nowMs);

    return ok({
      eventId: id,
      event: deepFreeze(buildSnapshot(nowMs).events.find((e) => e.id === id)),
    });
  }

  function placeProp(eventId, prop = {}) {
    if (!isSafeKey(eventId)) return fail('forbidden-key', 'Invalid or forbidden eventId');
    const event = events.get(eventId);
    if (!event) return fail('event-not-found', `Event "${eventId}" not found`);
    if (event.phase !== 'draft' && event.phase !== 'active') {
      return fail('event-not-editable', `Cannot place prop while event phase is "${event.phase}"`);
    }
    if (!isPlainObject(prop) || hasForbiddenOwnKey(prop)) {
      return fail('invalid-prop', 'Prop spec must be a safe plain object');
    }
    if (event.props.size >= limits.maxPropsPerEvent) {
      return fail('prop-limit', `Event "${eventId}" reached maxPropsPerEvent (${limits.maxPropsPerEvent})`);
    }
    if (totalEntityCount() >= limits.maxTotalEntities) {
      return fail('entity-limit', `Runtime reached maxTotalEntities (${limits.maxTotalEntities})`);
    }

    let id;
    if (prop.id !== undefined) {
      if (!isSafeKey(prop.id)) return fail('forbidden-key', 'Invalid or forbidden prop id');
      if (event.props.has(prop.id) || event.actors.has(prop.id) || event.effects.has(prop.id)) {
        return fail('duplicate-entity-id', `Entity id "${prop.id}" already exists in event "${eventId}"`);
      }
      id = prop.id;
    } else {
      id = generateEntityId(event, 'prop');
    }

    const posRes = resolveEntityPosition(event, prop.position);
    if (!posRes.ok) return fail(posRes.error, posRes.message, posRes.distance !== undefined ? { distance: posRes.distance, maxRadius: posRes.maxRadius } : null);

    const yaw = prop.yaw === undefined ? 0 : prop.yaw;
    const scale = prop.scale === undefined ? 1 : prop.scale;
    if (!isFiniteNumber(yaw)) return fail('non-finite', 'Prop yaw must be a finite number');
    if (!isFiniteNumber(scale) || scale <= 0 || scale > 32) {
      return fail('invalid-scale', 'Prop scale must be a finite number in (0, 32]');
    }

    const ttlRes = resolveTtl(prop.ttlMs, null);
    if (!ttlRes.ok) return fail(ttlRes.error, 'Prop ttlMs must be null or a finite positive duration in bounds');

    const costRes = resolveCost(prop.tokenCost, costs.prop);
    if (!costRes.ok) return fail(costRes.error, 'Prop tokenCost must be a non-negative finite integer');

    const metaRes = validateMetadata(prop.metadata);
    if (!metaRes.ok) return fail(metaRes.error, 'Prop metadata contains invalid or forbidden keys/values');

    const afford = canAfford(event, costRes.value);
    if (!afford.ok) return fail(afford.error, afford.message);

    const nowMs = readClockNow();
    const label = sanitizeText(prop.label, STORYTELLER_LIMITS.maxLabelLength, `Prop ${id}`);
    const template = sanitizeTemplatePath(prop.template, DEFAULT_PROP_TEMPLATE);
    const choreographyCue = prop.choreographyCue !== undefined
      ? sanitizeText(prop.choreographyCue, STORYTELLER_LIMITS.maxLabelLength, '') || null
      : null;

    const entity = {
      id,
      eventId,
      kind: 'prop',
      label,
      template,
      position: posRes.position,
      yaw,
      scale,
      distanceFromCenter: posRes.distance,
      tokenCost: costRes.value,
      createdAtMs: nowMs,
      ttlMs: ttlRes.value,
      remainingTtlMs: ttlRes.value,
      expiresAtMs: event.phase === 'active' && ttlRes.value !== null ? nowMs + ttlRes.value : null,
      choreographyCue,
      metadata: metaRes.value,
    };

    event.props.set(id, entity);
    chargeTokens('prop', event, id, costRes.value, nowMs);
    pushChoreography('prop-placed', eventId, label, nowMs, { entityId: id, template });
    emit(nowMs);

    return ok({
      entityId: id,
      entity: deepFreeze(buildEntitySnapshot(entity, event.phase, nowMs)),
    });
  }

  function spawnActor(eventId, actor = {}) {
    if (!isSafeKey(eventId)) return fail('forbidden-key', 'Invalid or forbidden eventId');
    const event = events.get(eventId);
    if (!event) return fail('event-not-found', `Event "${eventId}" not found`);
    if (event.phase !== 'draft' && event.phase !== 'active') {
      return fail('event-not-editable', `Cannot spawn actor while event phase is "${event.phase}"`);
    }
    if (!isPlainObject(actor) || hasForbiddenOwnKey(actor)) {
      return fail('invalid-actor', 'Actor spec must be a safe plain object');
    }
    if (event.actors.size >= limits.maxActorsPerEvent) {
      return fail('actor-limit', `Event "${eventId}" reached maxActorsPerEvent (${limits.maxActorsPerEvent})`);
    }
    if (totalEntityCount() >= limits.maxTotalEntities) {
      return fail('entity-limit', `Runtime reached maxTotalEntities (${limits.maxTotalEntities})`);
    }

    let id;
    if (actor.id !== undefined) {
      if (!isSafeKey(actor.id)) return fail('forbidden-key', 'Invalid or forbidden actor id');
      if (event.props.has(actor.id) || event.actors.has(actor.id) || event.effects.has(actor.id)) {
        return fail('duplicate-entity-id', `Entity id "${actor.id}" already exists in event "${eventId}"`);
      }
      id = actor.id;
    } else {
      id = generateEntityId(event, 'npc');
    }

    const posRes = resolveEntityPosition(event, actor.position);
    if (!posRes.ok) return fail(posRes.error, posRes.message, posRes.distance !== undefined ? { distance: posRes.distance, maxRadius: posRes.maxRadius } : null);

    const yaw = actor.yaw === undefined ? 0 : actor.yaw;
    if (!isFiniteNumber(yaw)) return fail('non-finite', 'Actor yaw must be a finite number');

    const ttlRes = resolveTtl(actor.ttlMs, null);
    if (!ttlRes.ok) return fail(ttlRes.error, 'Actor ttlMs must be null or a finite positive duration in bounds');

    const costRes = resolveCost(actor.tokenCost, costs.actor);
    if (!costRes.ok) return fail(costRes.error, 'Actor tokenCost must be a non-negative finite integer');

    const metaRes = validateMetadata(actor.metadata);
    if (!metaRes.ok) return fail(metaRes.error, 'Actor metadata contains invalid or forbidden keys/values');

    const role = actor.role === undefined ? 'npc' : String(actor.role).toLowerCase();
    if (!ALLOWED_ACTOR_ROLES.has(role)) {
      return fail('invalid-role', `Unsupported actor role "${role}"`);
    }

    const afford = canAfford(event, costRes.value);
    if (!afford.ok) return fail(afford.error, afford.message);

    const nowMs = readClockNow();
    const label = sanitizeText(actor.label, STORYTELLER_LIMITS.maxLabelLength, `NPC ${id}`);
    const template = sanitizeTemplatePath(actor.template, DEFAULT_ACTOR_TEMPLATE);
    const faction = sanitizeText(actor.faction, 32, 'neutral');
    const behavior = sanitizeText(actor.behavior, 32, 'idle');
    const choreographyCue = actor.choreographyCue !== undefined
      ? sanitizeText(actor.choreographyCue, STORYTELLER_LIMITS.maxLabelLength, '') || null
      : null;

    const entity = {
      id,
      eventId,
      kind: 'actor',
      label,
      template,
      role,
      faction,
      behavior,
      position: posRes.position,
      yaw,
      distanceFromCenter: posRes.distance,
      tokenCost: costRes.value,
      createdAtMs: nowMs,
      ttlMs: ttlRes.value,
      remainingTtlMs: ttlRes.value,
      expiresAtMs: event.phase === 'active' && ttlRes.value !== null ? nowMs + ttlRes.value : null,
      choreographyCue,
      metadata: metaRes.value,
    };

    event.actors.set(id, entity);
    chargeTokens('actor', event, id, costRes.value, nowMs);
    pushChoreography('actor-spawned', eventId, label, nowMs, { entityId: id, role, behavior });
    emit(nowMs);

    return ok({
      entityId: id,
      entity: deepFreeze(buildEntitySnapshot(entity, event.phase, nowMs)),
    });
  }

  function triggerEffect(eventId, effect = {}) {
    if (!isSafeKey(eventId)) return fail('forbidden-key', 'Invalid or forbidden eventId');
    const event = events.get(eventId);
    if (!event) return fail('event-not-found', `Event "${eventId}" not found`);
    if (event.phase !== 'active') {
      return fail('event-not-active', `Cannot trigger effect while event phase is "${event.phase}"`);
    }
    if (!isPlainObject(effect) || hasForbiddenOwnKey(effect)) {
      return fail('invalid-effect', 'Effect spec must be a safe plain object');
    }
    if (event.effects.size >= limits.maxEffectsPerEvent) {
      return fail('effect-limit', `Event "${eventId}" reached maxEffectsPerEvent (${limits.maxEffectsPerEvent})`);
    }
    if (totalEntityCount() >= limits.maxTotalEntities) {
      return fail('entity-limit', `Runtime reached maxTotalEntities (${limits.maxTotalEntities})`);
    }

    let id;
    if (effect.id !== undefined) {
      if (!isSafeKey(effect.id)) return fail('forbidden-key', 'Invalid or forbidden effect id');
      if (event.props.has(effect.id) || event.actors.has(effect.id) || event.effects.has(effect.id)) {
        return fail('duplicate-entity-id', `Entity id "${effect.id}" already exists in event "${eventId}"`);
      }
      id = effect.id;
    } else {
      id = generateEntityId(event, 'fx');
    }

    const effectType = effect.effectType === undefined ? 'loc' : String(effect.effectType).toLowerCase();
    if (!ALLOWED_EFFECT_TYPES.has(effectType)) {
      return fail('invalid-effect-type', `Unsupported effectType "${effectType}"`);
    }

    const posRes = resolveEntityPosition(event, effect.position);
    if (!posRes.ok) return fail(posRes.error, posRes.message, posRes.distance !== undefined ? { distance: posRes.distance, maxRadius: posRes.maxRadius } : null);

    const ttlRes = resolveTtl(effect.ttlMs, limits.defaultEffectTtlMs);
    if (!ttlRes.ok) return fail(ttlRes.error, 'Effect ttlMs must be null or a finite positive duration in bounds');

    const costRes = resolveCost(effect.tokenCost, costs.effect);
    if (!costRes.ok) return fail(costRes.error, 'Effect tokenCost must be a non-negative finite integer');

    const metaRes = validateMetadata(effect.metadata);
    if (!metaRes.ok) return fail(metaRes.error, 'Effect metadata contains invalid or forbidden keys/values');

    const targetObjectId = normalizeObjectIdString(effect.targetObjectId);
    if (targetObjectId === null) {
      return fail('invalid-object-id', 'targetObjectId must be a non-negative integer or digit string');
    }

    const afford = canAfford(event, costRes.value);
    if (!afford.ok) return fail(afford.error, afford.message);

    const nowMs = readClockNow();
    const label = sanitizeText(effect.label, STORYTELLER_LIMITS.maxLabelLength, `Effect ${id}`);
    const effectName = sanitizeTemplatePath(effect.effectName, DEFAULT_EFFECT_NAME);
    const choreographyCue = effect.choreographyCue !== undefined
      ? sanitizeText(effect.choreographyCue, STORYTELLER_LIMITS.maxLabelLength, '') || null
      : null;

    const entity = {
      id,
      eventId,
      kind: 'effect',
      label,
      effectName,
      effectType,
      targetObjectId,
      position: posRes.position,
      distanceFromCenter: posRes.distance,
      tokenCost: costRes.value,
      createdAtMs: nowMs,
      ttlMs: ttlRes.value,
      remainingTtlMs: ttlRes.value,
      expiresAtMs: ttlRes.value !== null ? nowMs + ttlRes.value : null,
      choreographyCue,
      metadata: metaRes.value,
    };

    if (effectType === 'object') {
      effectTracker.apply({
        type: 'PlayClientEffectObjectMessage',
        effectName,
        hardpoint: sanitizeText(effect.hardpoint, 32, 'root'),
        objectId: targetObjectId,
        label: id,
      });
    } else if (effectType === 'music') {
      effectTracker.apply({
        type: 'PlayMusicMessage',
        musicName: effectName,
        sourceObjId: targetObjectId,
        playType: 0,
        loop: Boolean(effect.loop),
      });
    } else if (effectType === 'event') {
      effectTracker.apply({
        type: 'PlayClientEventLocMessage',
        sourceName: label,
        eventName: effectName,
        planet: event.planet,
        location: clonePosition(posRes.position),
        cell: '0',
        terrainDelta: 0,
      });
    } else {
      effectTracker.apply({
        type: 'PlayClientEffectLocMessage',
        effectName,
        planet: event.planet,
        location: clonePosition(posRes.position),
        cell: '0',
        terrainDelta: 0,
        label: id,
      });
    }

    event.effects.set(id, entity);
    chargeTokens('effect', event, id, costRes.value, nowMs);
    pushChoreography('effect-triggered', eventId, label, nowMs, { entityId: id, effectName, effectType });
    emit(nowMs);

    return ok({
      entityId: id,
      entity: deepFreeze(buildEntitySnapshot(entity, event.phase, nowMs)),
    });
  }

  function applyPhaseStartTtl(map, nowMs) {
    for (const item of map.values()) {
      if (item.remainingTtlMs !== null && item.remainingTtlMs !== undefined) {
        item.expiresAtMs = nowMs + item.remainingTtlMs;
      } else {
        item.expiresAtMs = null;
      }
    }
  }

  function freezeMapTtl(map, nowMs) {
    for (const item of map.values()) {
      if (item.expiresAtMs !== null) {
        item.remainingTtlMs = Math.max(0, item.expiresAtMs - nowMs);
      }
    }
  }

  function setEventPhase(eventId, phase) {
    if (!isSafeKey(eventId)) return fail('forbidden-key', 'Invalid or forbidden eventId');
    const event = events.get(eventId);
    if (!event) return fail('event-not-found', `Event "${eventId}" not found`);
    if (!STORYTELLER_PHASES.includes(phase)) {
      return fail('invalid-phase', `Unknown storyteller phase "${String(phase)}"`);
    }
    const allowed = STORYTELLER_PHASE_TRANSITIONS[event.phase] ?? [];
    if (!allowed.includes(phase)) {
      return fail(
        'invalid-phase-transition',
        `Cannot transition event "${eventId}" from "${event.phase}" to "${phase}"`,
      );
    }

    const nowMs = readClockNow();
    const prevPhase = event.phase;
    event.phase = phase;

    if (phase === 'active') {
      if (event.startedAtMs === null) event.startedAtMs = nowMs;
      event.pausedAtMs = null;
      event.expiresAtMs = event.remainingTtlMs !== null ? nowMs + event.remainingTtlMs : null;
      applyPhaseStartTtl(event.props, nowMs);
      applyPhaseStartTtl(event.actors, nowMs);
      applyPhaseStartTtl(event.effects, nowMs);
    } else if (phase === 'paused') {
      event.pausedAtMs = nowMs;
      if (event.expiresAtMs !== null) {
        event.remainingTtlMs = Math.max(0, event.expiresAtMs - nowMs);
      }
      freezeMapTtl(event.props, nowMs);
      freezeMapTtl(event.actors, nowMs);
      freezeMapTtl(event.effects, nowMs);
    } else if (phase === 'ended') {
      event.endedAtMs = nowMs;
      event.remainingTtlMs = 0;
      event.expiresAtMs = nowMs;
      clearEventEntities(event, nowMs);
    }

    pushChoreography('phase-changed', eventId, `${prevPhase} -> ${phase}`, nowMs, {
      from: prevPhase,
      to: phase,
    });
    emit(nowMs);

    return ok({
      eventId,
      from: prevPhase,
      phase,
    });
  }

  function removeEntity(eventId, entityId) {
    if (!isSafeKey(eventId) || !isSafeKey(entityId)) {
      return fail('forbidden-key', 'Invalid or forbidden eventId/entityId');
    }
    const event = events.get(eventId);
    if (!event) return fail('event-not-found', `Event "${eventId}" not found`);

    let map = null;
    let entity = null;
    if (event.props.has(entityId)) {
      map = event.props;
      entity = event.props.get(entityId);
    } else if (event.actors.has(entityId)) {
      map = event.actors;
      entity = event.actors.get(entityId);
    } else if (event.effects.has(entityId)) {
      map = event.effects;
      entity = event.effects.get(entityId);
    }

    if (!map || !entity) {
      return fail('entity-not-found', `Entity "${entityId}" not found in event "${eventId}"`);
    }

    const nowMs = readClockNow();
    map.delete(entityId);
    if (entity.kind === 'effect') {
      stopTrackerEffect(entity);
    }
    refundTokens(entity.kind, event, entityId, entity.tokenCost, nowMs);
    pushChoreography('entity-removed', eventId, entity.label, nowMs, {
      entityId,
      kind: entity.kind,
    });
    emit(nowMs);

    return ok({ eventId, entityId, kind: entity.kind });
  }

  function closeEvent(eventId) {
    if (!isSafeKey(eventId)) return fail('forbidden-key', 'Invalid or forbidden eventId');
    const event = events.get(eventId);
    if (!event) return fail('event-not-found', `Event "${eventId}" not found`);
    if (event.phase === 'ended') {
      return fail('already-ended', `Event "${eventId}" is already ended`);
    }
    return setEventPhase(eventId, 'ended');
  }

  function expireMap(event, map, nowMs, expiredIds) {
    for (const [id, item] of map) {
      if (item.expiresAtMs !== null && nowMs >= item.expiresAtMs) {
        map.delete(id);
        if (item.kind === 'effect') {
          stopTrackerEffect(item);
        }
        refundTokens(item.kind, event, id, item.tokenCost, nowMs);
        expiredEntitiesCount += 1;
        expiredIds.push(id);
        pushChoreography('entity-expired', event.id, item.label, nowMs, {
          entityId: id,
          kind: item.kind,
        });
      }
    }
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid-now-ms', 'tick(nowMs) requires a finite number');
    }
    const cappedNow = capTimestamp(nowMs);
    const effectiveNow = cappedNow < lastNowMs ? lastNowMs : cappedNow;
    lastNowMs = effectiveNow;

    const expiredEvents = [];
    const expiredEntities = [];
    let activeEvents = 0;

    for (const event of events.values()) {
      if (event.phase !== 'active') continue;
      if (event.expiresAtMs !== null && effectiveNow >= event.expiresAtMs) {
        event.phase = 'ended';
        event.endedAtMs = effectiveNow;
        event.remainingTtlMs = 0;
        const removedCount = event.props.size + event.actors.size + event.effects.size;
        clearEventEntities(event, effectiveNow);
        expiredEventsCount += 1;
        expiredEntitiesCount += removedCount;
        expiredEvents.push(event.id);
        pushChoreography('event-expired', event.id, event.title, effectiveNow, {
          removedEntities: removedCount,
        });
        continue;
      }

      expireMap(event, event.props, effectiveNow, expiredEntities);
      expireMap(event, event.actors, effectiveNow, expiredEntities);
      expireMap(event, event.effects, effectiveNow, expiredEntities);
      activeEvents += 1;
    }

    if (expiredEvents.length > 0 || expiredEntities.length > 0) {
      emit(effectiveNow);
    }

    return ok({
      nowMs: effectiveNow,
      expiredCount: expiredEvents.length + expiredEntities.length,
      expiredEvents: Object.freeze(expiredEvents),
      expiredEntities: Object.freeze(expiredEntities),
      activeEvents,
    });
  }

  function getSnapshot(explicitNowMs) {
    const refNowMs = resolveSnapshotNow(explicitNowMs);
    return buildSnapshot(refNowMs === null ? lastNowMs : refNowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= limits.maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError(`Maximum subscriber count (${limits.maxSubscribers}) reached`);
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
    events.clear();
    effectTracker.clear();
    tokenLedger.length = 0;
    choreographyLog.length = 0;
    tokensSpent = 0;
    expiredEventsCount = 0;
    expiredEntitiesCount = 0;
    nextEventSeq = 1;
    nextEntitySeq = 1;
    nextLedgerSeq = 1;
    nextLogSeq = 1;
    lastNowMs = initialNowMs;
    const nowMs = readClockNow();
    emit(nowMs);
    return ok({ nowMs });
  }

  return Object.freeze({
    createEvent,
    placeProp,
    spawnActor,
    setEventPhase,
    triggerEffect,
    tick,
    removeEntity,
    closeEvent,
    getSnapshot,
    subscribe,
    reset,
  });
}

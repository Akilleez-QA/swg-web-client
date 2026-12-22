// Live Battlefield GCW Invasion, Phase Objectives & Siege Turrets runtime.
// Pure, zero-host-path, browser/Node-safe ESM (no node:* imports, no binary globals, no DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/combat-state-rules.js (PVP_FACTIONS, isAlignedFaction)
//   - lib/parity/ui-mediators.js       (SAFE_KEY_RE)
//   - lib/parity/index.js              (PARITY_WIRE_MESSAGE_NAMES, getParityCoverageSummary)

import { PARITY_WIRE_MESSAGE_NAMES, getParityCoverageSummary } from './index.js';
import { PVP_FACTIONS, isAlignedFaction } from './combat-state-rules.js';
import { SAFE_KEY_RE } from './ui-mediators.js';

export { PVP_FACTIONS, SAFE_KEY_RE, isAlignedFaction };

export const GCW_INVASION_PHASES = Object.freeze([
  'idle',
  'construction',
  'combat',
  'general',
  'cooling_down',
]);

export const GCW_INVASION_CITIES = Object.freeze([
  Object.freeze({
    id: 'bestine',
    name: 'Bestine',
    planet: 'tatooine',
    defaultDefender: 'imperial',
  }),
  Object.freeze({
    id: 'dearic',
    name: 'Dearic',
    planet: 'talus',
    defaultDefender: 'rebel',
  }),
  Object.freeze({
    id: 'keren',
    name: 'Keren',
    planet: 'naboo',
    defaultDefender: 'rebel',
  }),
]);

export const GCW_DEFENSE_KINDS = Object.freeze({
  turret: Object.freeze({
    kind: 'turret',
    label: 'Siege Turret',
    maxHp: 1500,
    cost: 250,
  }),
  barricade: Object.freeze({
    kind: 'barricade',
    label: 'Barricade',
    maxHp: 2500,
    cost: 150,
  }),
  pylon: Object.freeze({
    kind: 'pylon',
    label: 'Power Pylon',
    maxHp: 1000,
    cost: 200,
  }),
});

export const GCW_INVASION_LIMITS = Object.freeze({
  maxDefenses: 32,
  maxSubscribers: 64,
  maxEventLog: 64,
  maxCapturePointsPerAction: 10_000,
  maxDamagePerHit: 50_000,
  maxCoordMagnitude: 16_384,
  maxLabelLength: 64,
  defaultVictoryThreshold: 1000,
  phaseDurationsMs: Object.freeze({
    idle: 0,
    construction: 30 * 60 * 1000,
    combat: 45 * 60 * 1000,
    general: 15 * 60 * 1000,
    cooling_down: 60 * 60 * 1000,
  }),
});

const COVERAGE_SUMMARY = getParityCoverageSummary();

export const GCW_PARITY_WIRED = Object.freeze({
  combatStateRules: true,
  uiMediators: true,
  parityIndex: true,
  wireMessageCount: PARITY_WIRE_MESSAGE_NAMES.length,
  objectTags: COVERAGE_SUMMARY.objectTags,
  uiMediatorModels: COVERAGE_SUMMARY.uiMediatorModels,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const MAX_TICKS_PER_CALL = 5;
const MAX_PHASE_DURATION_MS = 7 * 24 * 3600_000;
const MAX_SAFE_TIMESTAMP_MS = Number.MAX_SAFE_INTEGER;

function capTimestampMs(value) {
  return Math.min(MAX_SAFE_TIMESTAMP_MS, value);
}

function safePhaseEndMs(atMs, durationMs) {
  const sum = atMs + durationMs;
  return Number.isFinite(sum) ? Math.min(MAX_SAFE_TIMESTAMP_MS, sum) : MAX_SAFE_TIMESTAMP_MS;
}

const PHASE_NEXT = Object.freeze({
  construction: 'combat',
  combat: 'general',
  general: 'cooling_down',
  cooling_down: 'idle',
});

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function isSafeCityKey(value) {
  if (typeof value !== 'string') return false;
  if (FORBIDDEN_KEYS.has(value) || FORBIDDEN_KEYS.has(value.toLowerCase())) return false;
  return SAFE_KEY_RE.test(value);
}

function sanitizeLabel(input, fallback = '', maxLen = GCW_INVASION_LIMITS.maxLabelLength) {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(CONTROL_CHAR_RE, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function normalizeFaction(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !isAlignedFaction(input)) return null;
    return input === PVP_FACTIONS.Imperial
      ? { name: 'imperial', crc: PVP_FACTIONS.Imperial }
      : { name: 'rebel', crc: PVP_FACTIONS.Rebel };
  }
  if (typeof input === 'string') {
    if (FORBIDDEN_KEYS.has(input)) return null;
    const lowered = input.trim().toLowerCase();
    if (lowered === 'imperial') return { name: 'imperial', crc: PVP_FACTIONS.Imperial };
    if (lowered === 'rebel') return { name: 'rebel', crc: PVP_FACTIONS.Rebel };
  }
  return null;
}

function opposingFactionName(name) {
  return name === 'imperial' ? 'rebel' : 'imperial';
}

function normalizePositiveCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function resolvePhaseDurations(override) {
  const base = GCW_INVASION_LIMITS.phaseDurationsMs;
  if (!override || typeof override !== 'object') return base;
  const out = { idle: 0 };
  for (const phase of ['construction', 'combat', 'general', 'cooling_down']) {
    const raw = Object.hasOwn(override, phase) ? override[phase] : undefined;
    out[phase] =
      typeof raw === 'number' && Number.isFinite(raw) && raw > 0
        ? Math.min(MAX_PHASE_DURATION_MS, Math.trunc(raw))
        : base[phase];
  }
  return Object.freeze(out);
}

function buildCityRegistry(rawCities) {
  const registry = new Map();
  const source = Array.isArray(rawCities) && rawCities.length > 0 ? rawCities : GCW_INVASION_CITIES;
  for (const entry of source) {
    if (!entry || typeof entry !== 'object') continue;
    const rawId = Object.hasOwn(entry, 'id') ? entry.id : null;
    if (!isSafeCityKey(rawId)) continue;
    const id = rawId.toLowerCase();
    if (registry.has(id)) continue;
    const rawDef = Object.hasOwn(entry, 'defaultDefender') ? entry.defaultDefender : 'imperial';
    const defFaction = normalizeFaction(rawDef)?.name ?? 'imperial';
    const name = sanitizeLabel(
      Object.hasOwn(entry, 'name') ? entry.name : id,
      id,
      GCW_INVASION_LIMITS.maxLabelLength,
    );
    const planet = sanitizeLabel(
      Object.hasOwn(entry, 'planet') ? entry.planet : 'tatooine',
      'tatooine',
      32,
    ).toLowerCase();
    registry.set(id, Object.freeze({ id, name, planet, defaultDefender: defFaction }));
  }
  if (registry.size === 0) {
    for (const entry of GCW_INVASION_CITIES) {
      registry.set(entry.id, entry);
    }
  }
  return registry;
}

function makeCityState(meta) {
  return {
    meta,
    phase: 'idle',
    invasionId: 0,
    attacker: null,
    defender: null,
    winner: null,
    lastWinner: null,
    phaseStartedAtMs: null,
    phaseEndsAtMs: null,
    scores: {
      imperial: 0,
      rebel: 0,
    },
    defenses: new Map(),
    nextDefenseSeq: 1,
    events: [],
  };
}

function cloneDefense(d) {
  return {
    id: d.id,
    kind: d.kind,
    label: d.label,
    faction: d.faction,
    hp: d.hp,
    maxHp: d.maxHp,
    hpRatio: d.maxHp > 0 ? Math.max(0, Math.min(1, d.hp / d.maxHp)) : 0,
    status: d.status,
    pos: { x: d.pos.x, y: d.pos.y, z: d.pos.z },
    deployedAtMs: d.deployedAtMs,
    destroyedAtMs: d.destroyedAtMs,
  };
}

function defaultNowMs() {
  return 0;
}

export function createGcwInvasionSiegeRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : defaultNowMs;
  const maxDefenses = normalizePositiveCap(
    options.maxDefenses,
    GCW_INVASION_LIMITS.maxDefenses,
    1,
    128,
  );
  const maxSubscribers = normalizePositiveCap(
    options.maxSubscribers,
    GCW_INVASION_LIMITS.maxSubscribers,
    1,
    256,
  );
  const maxEventLog = normalizePositiveCap(
    options.maxEventLog,
    GCW_INVASION_LIMITS.maxEventLog,
    1,
    256,
  );
  const victoryThreshold = normalizePositiveCap(
    options.victoryThreshold,
    GCW_INVASION_LIMITS.defaultVictoryThreshold,
    10,
    1_000_000,
  );
  const phaseDurationsMs = resolvePhaseDurations(options.phaseDurationsMs);

  const cityRegistry = buildCityRegistry(options.cities);
  const cityStates = new Map();
  for (const [id, meta] of cityRegistry.entries()) {
    cityStates.set(id, makeCityState(meta));
  }

  let selectedCityId = cityRegistry.keys().next().value;
  if (
    Object.hasOwn(options, 'initialCity') &&
    isSafeCityKey(options.initialCity) &&
    cityStates.has(options.initialCity.toLowerCase())
  ) {
    selectedCityId = options.initialCity.toLowerCase();
  }

  let currentNowMs =
    typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? capTimestampMs(options.nowMs)
      : (() => {
          const raw = clockFn();
          return typeof raw === 'number' && Number.isFinite(raw) ? capTimestampMs(raw) : 0;
        })();

  const subscribers = new Set();
  let eventSeq = 1;

  function readClockMonotonic() {
    const raw = clockFn();
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      const capped = capTimestampMs(raw);
      if (capped > currentNowMs) currentNowMs = capped;
    }
    return currentNowMs;
  }

  function currentCity() {
    return cityStates.get(selectedCityId);
  }

  function pushEvent(cityState, type, message, atMs) {
    const safeMsg = sanitizeLabel(message, type, 160);
    cityState.events.push({
      id: `evt_${eventSeq}`,
      seq: eventSeq,
      type,
      message: safeMsg,
      phase: cityState.phase,
      atMs,
    });
    eventSeq += 1;
    while (cityState.events.length > maxEventLog) {
      cityState.events.shift();
    }
  }

  function resolveTimerWinner(cityState) {
    if (cityState.winner) return cityState.winner;
    if (!cityState.attacker || !cityState.defender) return null;
    const atk = cityState.scores[cityState.attacker] ?? 0;
    const def = cityState.scores[cityState.defender] ?? 0;
    // Tie goes to defender holding the city.
    return atk > def ? cityState.attacker : cityState.defender;
  }

  function buildSnapshot(atMsOverride) {
    const nowMs =
      typeof atMsOverride === 'number' && Number.isFinite(atMsOverride)
        ? capTimestampMs(atMsOverride)
        : currentNowMs;
    const cityState = currentCity();
    const { meta } = cityState;
    const phaseDurationMs = phaseDurationsMs[cityState.phase] ?? 0;
    const phaseRemainingMs =
      cityState.phaseEndsAtMs !== null
        ? Math.max(0, cityState.phaseEndsAtMs - nowMs)
        : 0;
    const phaseProgressRatio =
      phaseDurationMs > 0 && cityState.phaseEndsAtMs !== null
        ? Math.max(0, Math.min(1, 1 - phaseRemainingMs / phaseDurationMs))
        : 0;

    const defenses = [];
    const byKind = { turret: 0, barricade: 0, pylon: 0 };
    let online = 0;
    let damaged = 0;
    let destroyed = 0;
    for (const d of cityState.defenses.values()) {
      defenses.push(cloneDefense(d));
      if (Object.hasOwn(byKind, d.kind)) byKind[d.kind] += 1;
      if (d.status === 'online') online += 1;
      else if (d.status === 'damaged') damaged += 1;
      else if (d.status === 'destroyed') destroyed += 1;
    }

    const imperialPoints = cityState.scores.imperial;
    const rebelPoints = cityState.scores.rebel;
    const attackerFaction = cityState.attacker;
    const defenderFaction = cityState.defender;
    const attackerPoints = attackerFaction ? cityState.scores[attackerFaction] : 0;
    const defenderPoints = defenderFaction ? cityState.scores[defenderFaction] : 0;
    const leader =
      imperialPoints === rebelPoints
        ? 'tied'
        : imperialPoints > rebelPoints
          ? 'imperial'
          : 'rebel';

    const cities = [];
    for (const cs of cityStates.values()) {
      cities.push({
        id: cs.meta.id,
        name: cs.meta.name,
        planet: cs.meta.planet,
        defaultDefender: cs.meta.defaultDefender,
        phase: cs.phase,
        attacker: cs.attacker,
        defender: cs.defender,
        winner: cs.winner,
        defenseCount: cs.defenses.size,
      });
    }

    const events = cityState.events.map((evt) => ({
      id: evt.id,
      seq: evt.seq,
      type: evt.type,
      message: evt.message,
      phase: evt.phase,
      atMs: evt.atMs,
    }));

    return deepFreeze({
      selectedCity: meta.id,
      cities,
      invasion: {
        id: cityState.invasionId,
        city: meta.id,
        name: meta.name,
        planet: meta.planet,
        phase: cityState.phase,
        attacker: attackerFaction,
        defender: defenderFaction,
        winner: cityState.winner,
        lastWinner: cityState.lastWinner,
        phaseStartedAtMs: cityState.phaseStartedAtMs,
        phaseEndsAtMs: cityState.phaseEndsAtMs,
        phaseDurationMs,
        phaseRemainingMs,
        phaseProgressRatio,
      },
      defenses,
      defenseSummary: {
        total: defenses.length,
        online,
        damaged,
        destroyed,
        byKind,
        cap: maxDefenses,
      },
      scoreboard: {
        attackerFaction,
        defenderFaction,
        attackerPoints,
        defenderPoints,
        imperialPoints,
        rebelPoints,
        victoryThreshold,
        attackerRatio: Math.max(0, Math.min(1, attackerPoints / victoryThreshold)),
        defenderRatio: Math.max(0, Math.min(1, defenderPoints / victoryThreshold)),
        imperialRatio: Math.max(0, Math.min(1, imperialPoints / victoryThreshold)),
        rebelRatio: Math.max(0, Math.min(1, rebelPoints / victoryThreshold)),
        leader,
      },
      events,
      nowMs,
      limits: {
        maxDefenses,
        maxSubscribers,
        maxEventLog,
        maxCapturePointsPerAction: GCW_INVASION_LIMITS.maxCapturePointsPerAction,
        maxDamagePerHit: GCW_INVASION_LIMITS.maxDamagePerHit,
        maxCoordMagnitude: GCW_INVASION_LIMITS.maxCoordMagnitude,
        victoryThreshold,
        phaseDurationsMs,
      },
      parityWired: GCW_PARITY_WIRED,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not break runtime state progression.
      }
    }
  }

  function transitionPhase(cityState, nextPhase, atMs, reason) {
    const previousPhase = cityState.phase;
    cityState.phase = nextPhase;

    if (nextPhase === 'idle') {
      cityState.lastWinner = cityState.winner ?? cityState.lastWinner;
      cityState.attacker = null;
      cityState.defender = null;
      cityState.winner = null;
      cityState.phaseStartedAtMs = null;
      cityState.phaseEndsAtMs = null;
      cityState.scores.imperial = 0;
      cityState.scores.rebel = 0;
      cityState.defenses.clear();
      pushEvent(cityState, 'phase_change', `Invasion cycle reset to idle (${reason})`, atMs);
      return { previousPhase, phase: nextPhase, winner: cityState.lastWinner, atMs };
    }

    if (nextPhase === 'cooling_down') {
      const winner = resolveTimerWinner(cityState);
      cityState.winner = winner;
      cityState.lastWinner = winner;
      cityState.phaseStartedAtMs = atMs;
      cityState.phaseEndsAtMs = safePhaseEndMs(atMs, phaseDurationsMs.cooling_down);
      pushEvent(
        cityState,
        'phase_change',
        `Phase cooling_down started; winner: ${winner ?? 'none'} (${reason})`,
        atMs,
      );
      return { previousPhase, phase: nextPhase, winner, atMs };
    }

    cityState.phaseStartedAtMs = atMs;
    cityState.phaseEndsAtMs = safePhaseEndMs(atMs, phaseDurationsMs[nextPhase]);
    pushEvent(
      cityState,
      'phase_change',
      `Phase advanced from ${previousPhase} to ${nextPhase} (${reason})`,
      atMs,
    );
    return { previousPhase, phase: nextPhase, winner: cityState.winner, atMs };
  }

  function selectCity(city) {
    if (!isSafeCityKey(city)) {
      return fail('invalid_city', 'City key is invalid or forbidden');
    }
    const id = city.toLowerCase();
    if (!cityStates.has(id)) {
      return fail('unknown_city', `Unknown invasion city: ${id}`);
    }
    selectedCityId = id;
    const snapshot = buildSnapshot();
    notify();
    return Object.freeze({ ok: true, city: id, snapshot });
  }

  function startInvasion(city, attacker) {
    if (!isSafeCityKey(city)) {
      return fail('invalid_city', 'City key is invalid or forbidden');
    }
    const id = city.toLowerCase();
    const cityState = cityStates.get(id);
    if (!cityState) {
      return fail('unknown_city', `Unknown invasion city: ${id}`);
    }
    const atk = normalizeFaction(attacker);
    if (!atk) {
      return fail('invalid_faction', 'Attacker must be imperial or rebel');
    }
    if (cityState.phase !== 'idle') {
      return fail('invasion_active', `City ${id} is already in phase ${cityState.phase}`);
    }

    const now = readClockMonotonic();
    selectedCityId = id;
    cityState.invasionId += 1;
    cityState.phase = 'construction';
    cityState.attacker = atk.name;
    cityState.defender = opposingFactionName(atk.name);
    cityState.winner = null;
    cityState.phaseStartedAtMs = now;
    cityState.phaseEndsAtMs = safePhaseEndMs(now, phaseDurationsMs.construction);
    cityState.scores.imperial = 0;
    cityState.scores.rebel = 0;
    cityState.defenses.clear();
    cityState.nextDefenseSeq = 1;
    pushEvent(
      cityState,
      'invasion_started',
      `${atk.name} launched invasion on ${cityState.meta.name}`,
      now,
    );

    const snapshot = buildSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      city: id,
      invasionId: cityState.invasionId,
      phase: 'construction',
      attacker: cityState.attacker,
      defender: cityState.defender,
      snapshot,
    });
  }

  function advancePhase() {
    const cityState = currentCity();
    if (cityState.phase === 'idle') {
      return fail('invasion_idle', 'No active invasion to advance');
    }
    const nextPhase = PHASE_NEXT[cityState.phase];
    if (!nextPhase) {
      return fail('invalid_phase', `Cannot advance from phase ${cityState.phase}`);
    }
    const now = readClockMonotonic();
    const result = transitionPhase(cityState, nextPhase, now, 'manual');
    const snapshot = buildSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      previousPhase: result.previousPhase,
      phase: result.phase,
      winner: result.winner,
      snapshot,
    });
  }

  function deployDefense(kind, pos) {
    const cityState = currentCity();
    if (cityState.phase !== 'construction' && cityState.phase !== 'combat') {
      return fail(
        'invalid_phase',
        `Defenses can only be deployed during construction or combat (current: ${cityState.phase})`,
      );
    }
    if (!isSafeKey(kind)) {
      return fail('invalid_defense_kind', 'Defense kind is invalid or forbidden');
    }
    const normalizedKind = kind.toLowerCase();
    if (!Object.hasOwn(GCW_DEFENSE_KINDS, normalizedKind)) {
      return fail('invalid_defense_kind', `Unsupported defense kind: ${normalizedKind}`);
    }
    if (cityState.defenses.size >= maxDefenses) {
      return fail('defense_cap_reached', `Defense cap reached (${maxDefenses})`);
    }
    if (!pos || typeof pos !== 'object') {
      return fail('invalid_position', 'Position must be an object with finite x and y');
    }
    const rawX = Object.hasOwn(pos, 'x') ? pos.x : NaN;
    const rawY = Object.hasOwn(pos, 'y') ? pos.y : NaN;
    const rawZ = Object.hasOwn(pos, 'z') ? pos.z : 0;
    if (
      typeof rawX !== 'number' ||
      !Number.isFinite(rawX) ||
      typeof rawY !== 'number' ||
      !Number.isFinite(rawY) ||
      typeof rawZ !== 'number' ||
      !Number.isFinite(rawZ)
    ) {
      return fail('invalid_position', 'Defense coordinates must be finite numbers');
    }
    const maxCoord = GCW_INVASION_LIMITS.maxCoordMagnitude;
    if (Math.abs(rawX) > maxCoord || Math.abs(rawY) > maxCoord || Math.abs(rawZ) > maxCoord) {
      return fail('invalid_position', `Defense coordinates must be within [-${maxCoord}, ${maxCoord}]`);
    }

    const spec = GCW_DEFENSE_KINDS[normalizedKind];
    const factionOverride = Object.hasOwn(pos, 'faction') ? normalizeFaction(pos.faction) : null;
    const faction = factionOverride?.name ?? cityState.defender ?? cityState.meta.defaultDefender;
    const label = sanitizeLabel(
      Object.hasOwn(pos, 'label') ? pos.label : spec.label,
      spec.label,
      GCW_INVASION_LIMITS.maxLabelLength,
    );
    const now = readClockMonotonic();
    const id = `def_${cityState.nextDefenseSeq}`;
    cityState.nextDefenseSeq += 1;

    const entry = {
      id,
      kind: spec.kind,
      label,
      faction,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      status: 'online',
      pos: { x: rawX, y: rawY, z: rawZ },
      deployedAtMs: now,
      destroyedAtMs: null,
    };
    cityState.defenses.set(id, entry);
    pushEvent(cityState, 'defense_deployed', `Deployed ${label} (${id}) at (${rawX}, ${rawY})`, now);

    const snapshot = buildSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      defense: deepFreeze(cloneDefense(entry)),
      snapshot,
    });
  }

  function damageDefense(id, amount) {
    const cityState = currentCity();
    if (cityState.phase === 'idle' || cityState.phase === 'cooling_down') {
      return fail(
        'invalid_phase',
        `Defenses cannot be damaged during phase ${cityState.phase}`,
      );
    }
    if (!isSafeKey(id)) {
      return fail('invalid_defense_id', 'Defense id is invalid or forbidden');
    }
    const entry = cityState.defenses.get(id);
    if (!entry) {
      return fail('defense_not_found', `Defense not found: ${id}`);
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return fail('invalid_damage', 'Damage amount must be a positive finite number');
    }
    if (entry.hp <= 0) {
      return fail('already_destroyed', `Defense ${id} is already destroyed`);
    }

    const now = readClockMonotonic();
    const capped = Math.min(amount, GCW_INVASION_LIMITS.maxDamagePerHit);
    const prevHp = entry.hp;
    const nextHp = Math.max(0, prevHp - capped);
    const damageApplied = prevHp - nextHp;
    entry.hp = nextHp;
    if (nextHp === 0) {
      entry.status = 'destroyed';
      entry.destroyedAtMs = now;
      pushEvent(cityState, 'defense_destroyed', `${entry.label} (${id}) was destroyed`, now);
    } else if (nextHp < entry.maxHp) {
      entry.status = 'damaged';
      pushEvent(
        cityState,
        'defense_damaged',
        `${entry.label} (${id}) took ${damageApplied} damage (${nextHp}/${entry.maxHp} HP)`,
        now,
      );
    }

    const snapshot = buildSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      id,
      damageApplied,
      hp: entry.hp,
      maxHp: entry.maxHp,
      status: entry.status,
      destroyed: entry.hp === 0,
      snapshot,
    });
  }

  function recordCapturePoints(faction, pts) {
    const cityState = currentCity();
    if (cityState.phase !== 'combat' && cityState.phase !== 'general') {
      return fail(
        'invalid_phase',
        `Capture points can only be recorded during combat or general (current: ${cityState.phase})`,
      );
    }
    const normalized = normalizeFaction(faction);
    if (!normalized) {
      return fail('invalid_faction', 'Faction must be imperial or rebel');
    }
    if (typeof pts !== 'number' || !Number.isFinite(pts) || pts <= 0) {
      return fail('invalid_points', 'Capture points must be a positive finite number');
    }

    const now = readClockMonotonic();
    const pointsAdded = Math.min(pts, GCW_INVASION_LIMITS.maxCapturePointsPerAction);
    cityState.scores[normalized.name] += pointsAdded;
    const totalPoints = cityState.scores[normalized.name];
    let thresholdReached = false;

    pushEvent(
      cityState,
      'capture_points',
      `${normalized.name} captured ${pointsAdded} pts (total ${totalPoints}/${victoryThreshold})`,
      now,
    );

    if (totalPoints >= victoryThreshold && !cityState.winner) {
      thresholdReached = true;
      cityState.winner = normalized.name;
      transitionPhase(cityState, 'cooling_down', now, 'victory_threshold');
    }

    const snapshot = buildSnapshot();
    notify();
    return Object.freeze({
      ok: true,
      faction: normalized.name,
      pointsAdded,
      totalPoints,
      thresholdReached,
      winner: cityState.winner,
      phase: cityState.phase,
      snapshot,
    });
  }

  function tick(nowMs) {
    if (nowMs !== undefined) {
      if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
        return fail('invalid_time', 'tick timestamp must be a finite number');
      }
      const capped = capTimestampMs(nowMs);
      if (capped > currentNowMs) {
        currentNowMs = capped;
      }
    } else {
      readClockMonotonic();
    }

    const transitions = [];
    for (const cityState of cityStates.values()) {
      for (let i = 0; i < MAX_TICKS_PER_CALL; i += 1) {
        if (cityState.phase === 'idle' || cityState.phaseEndsAtMs === null) break;
        if (currentNowMs < cityState.phaseEndsAtMs) break;
        const nextPhase = PHASE_NEXT[cityState.phase];
        if (!nextPhase) break;
        const transitionAt = cityState.phaseEndsAtMs;
        transitions.push({
          city: cityState.meta.id,
          ...transitionPhase(cityState, nextPhase, transitionAt, 'timer'),
        });
      }
    }

    const snapshot = buildSnapshot();
    if (transitions.length > 0) {
      notify();
    }
    return Object.freeze({
      ok: true,
      nowMs: currentNowMs,
      transitions: deepFreeze(transitions),
      snapshot,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers) {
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
    for (const [id, meta] of cityRegistry.entries()) {
      cityStates.set(id, makeCityState(meta));
    }
    eventSeq = 1;
    const snapshot = buildSnapshot();
    notify();
    return Object.freeze({ ok: true, snapshot });
  }

  return Object.freeze({
    selectCity,
    startInvasion,
    advancePhase,
    deployDefense,
    damageDefense,
    recordCapturePoints,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

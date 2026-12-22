// Live Galactic Event Calendar, Guild/City Reminders & RSVP Roster runtime.
// Pure, zero-host-path ESM (browser/runtime-agnostic, no DOM or Node globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/ui-mediators-wave2.js (GroupPartyModel, SWG_GROUP_LIMITS)
//   - lib/parity/index.js (UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)

import { UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary } from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { GroupPartyModel, SWG_GROUP_LIMITS } from './ui-mediators-wave2.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const EVENT_CATEGORY_DEFS = Object.freeze([
  Object.freeze({
    id: 'guild_raid',
    label: 'Guild Raid',
    defaultDurationMs: 2 * HOUR_MS,
    defaultReminderLeadMs: 30 * MINUTE_MS,
    defaultPlanet: 'tatooine',
  }),
  Object.freeze({
    id: 'heroic_run',
    label: 'Heroic Run',
    defaultDurationMs: 90 * MINUTE_MS,
    defaultReminderLeadMs: 15 * MINUTE_MS,
    defaultPlanet: 'dathomir',
  }),
  Object.freeze({
    id: 'city_election',
    label: 'City Election',
    defaultDurationMs: HOUR_MS,
    defaultReminderLeadMs: 60 * MINUTE_MS,
    defaultPlanet: 'corellia',
  }),
  Object.freeze({
    id: 'cantina_night',
    label: 'Cantina Night',
    defaultDurationMs: 2 * HOUR_MS,
    defaultReminderLeadMs: 15 * MINUTE_MS,
    defaultPlanet: 'naboo',
  }),
  Object.freeze({
    id: 'pvp_base',
    label: 'PvP Base',
    defaultDurationMs: 2 * HOUR_MS,
    defaultReminderLeadMs: 30 * MINUTE_MS,
    defaultPlanet: 'lok',
  }),
  Object.freeze({
    id: 'space_sortie',
    label: 'Space Sortie',
    defaultDurationMs: 90 * MINUTE_MS,
    defaultReminderLeadMs: 20 * MINUTE_MS,
    defaultPlanet: 'deep_space',
  }),
]);

export const EVENT_CATEGORIES = Object.freeze([
  'all',
  ...EVENT_CATEGORY_DEFS.map((def) => def.id),
]);

export const RSVP_STATUSES = Object.freeze(['accepted', 'tentative', 'declined']);

export const EVENT_CADENCES = Object.freeze([
  'none',
  'daily',
  'weekly',
  'biweekly',
  'monthly',
]);

export const EVENT_CADENCE_INTERVAL_MS = Object.freeze({
  none: 0,
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
  biweekly: 14 * DAY_MS,
  monthly: 30 * DAY_MS,
});

export const EVENT_CALENDAR_LIMITS = Object.freeze({
  defaultMaxEvents: 64,
  maxAllowedEvents: 256,
  defaultMaxRsvpsPerEvent: 64,
  maxAllowedRsvpsPerEvent: 256,
  defaultMaxRemindersFired: 64,
  maxAllowedRemindersFired: 256,
  maxReminderLeadsPerEvent: 6,
  maxTitleLength: 80,
  maxDescriptionLength: 240,
  maxLocationLength: 80,
  maxPlanetLength: 32,
  maxPlayerNameLength: 48,
  maxProfessionLength: 32,
  minDurationMs: MINUTE_MS,
  maxDurationMs: 7 * DAY_MS,
  defaultDurationMs: HOUR_MS,
  maxReminderLeadMs: 7 * DAY_MS,
  defaultReminderLeadMs: 15 * MINUTE_MS,
  defaultWindowMs: 7 * DAY_MS,
  maxWindowMs: 365 * DAY_MS,
  maxSubscribers: 64,
  maxGroupPartySize: SWG_GROUP_LIMITS.maxSize,
});

export const GROUP_PARTY_MODEL_READY = Boolean(
  typeof GroupPartyModel === 'function' && UI_MEDIATOR_MODEL_NAMES.includes('GroupPartyModel'),
);

const PARITY_COVERAGE = getParityCoverageSummary();

export const DEFAULT_EVENT_PRESETS = Object.freeze([
  Object.freeze({
    id: 'krayt_graveyard_raid',
    title: 'Krayt Graveyard Guild Raid',
    category: 'guild_raid',
    planet: 'tatooine',
    location: 'Krayt Graveyard (-4630, -3420)',
    description: 'Full guild raid targeting ancient krayt dragons. Bring stims and buffs.',
    offsetMs: 4 * HOUR_MS,
    durationMs: 2 * HOUR_MS,
    cadence: 'weekly',
    reminderLeadsMs: Object.freeze([30 * MINUTE_MS, 10 * MINUTE_MS]),
  }),
  Object.freeze({
    id: 'axkva_min_heroic',
    title: 'Axkva Min Heroic Instance',
    category: 'heroic_run',
    planet: 'dathomir',
    location: 'Nightsister Stronghold',
    description: 'Eight-player heroic clear. Tank and medic slots open.',
    offsetMs: 90 * MINUTE_MS,
    durationMs: 90 * MINUTE_MS,
    cadence: 'daily',
    reminderLeadsMs: Object.freeze([15 * MINUTE_MS]),
  }),
  Object.freeze({
    id: 'coronet_city_election',
    title: 'City Election Town Hall',
    category: 'city_election',
    planet: 'corellia',
    location: 'City Hall Plaza',
    description: 'Mayoral candidate forum and tax-rate ballot briefing.',
    offsetMs: 24 * HOUR_MS,
    durationMs: HOUR_MS,
    cadence: 'weekly',
    reminderLeadsMs: Object.freeze([60 * MINUTE_MS]),
  }),
  Object.freeze({
    id: 'theed_cantina_night',
    title: 'Theed Cantina Buff Night',
    category: 'cantina_night',
    planet: 'naboo',
    location: 'Theed Cantina Stage',
    description: 'Social evening with live musicians, dancers, and entertainer buffs.',
    offsetMs: 3 * HOUR_MS,
    durationMs: 2 * HOUR_MS,
    cadence: 'daily',
    reminderLeadsMs: Object.freeze([15 * MINUTE_MS]),
  }),
  Object.freeze({
    id: 'lok_pvp_base_push',
    title: 'Lok Faction Base Defense',
    category: 'pvp_base',
    planet: 'lok',
    location: 'Outpost Base Perimeter',
    description: 'Coordinated base vulnerability window defense and slicing watch.',
    offsetMs: 8 * HOUR_MS,
    durationMs: 2 * HOUR_MS,
    cadence: 'biweekly',
    reminderLeadsMs: Object.freeze([30 * MINUTE_MS]),
  }),
  Object.freeze({
    id: 'deep_space_sortie',
    title: 'Deep Space Wing Sortie',
    category: 'space_sortie',
    planet: 'deep_space',
    location: 'Space Station Alpha Launch',
    description: 'Escort and interceptor patrol sweep across Deep Space sectors.',
    offsetMs: 6 * HOUR_MS,
    durationMs: 90 * MINUTE_MS,
    cadence: 'weekly',
    reminderLeadsMs: Object.freeze([20 * MINUTE_MS]),
  }),
]);

const CATEGORY_MAP = new Map(EVENT_CATEGORY_DEFS.map((def) => [def.id, def]));
const RSVP_STATUS_SET = new Set(RSVP_STATUSES);
const CADENCE_SET = new Set(EVENT_CADENCES);
const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function fail(code, error, extra = null) {
  return Object.freeze(extra ? { ok: false, code, error, ...extra } : { ok: false, code, error });
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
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
  const truncated = Math.trunc(value);
  if (truncated < min) return min;
  if (truncated > max) return max;
  return truncated;
}

function sanitizeText(input, maxLength) {
  if (input === null || input === undefined) return '';
  let raw = '';
  if (typeof input === 'string') raw = input;
  else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  } else {
    return '';
  }
  const cleaned = raw
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 80;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeLeads(rawLeads, rawSingleLead, fallbackLeadMs) {
  let source = [];
  if (rawLeads !== undefined) {
    if (!Array.isArray(rawLeads)) return { ok: false, error: 'reminderLeadsMs must be an array' };
    source = rawLeads;
  } else if (rawSingleLead !== undefined) {
    source = [rawSingleLead];
  } else {
    source = [fallbackLeadMs];
  }

  const dedup = new Set();
  for (const val of source) {
    if (!isFiniteNumber(val) || val < 0 || val > EVENT_CALENDAR_LIMITS.maxReminderLeadMs) {
      return { ok: false, error: 'Reminder lead must be a finite non-negative number within limits' };
    }
    dedup.add(Math.trunc(val));
  }
  if (dedup.size === 0) dedup.add(fallbackLeadMs);
  if (dedup.size > EVENT_CALENDAR_LIMITS.maxReminderLeadsPerEvent) {
    return {
      ok: false,
      error: `At most ${EVENT_CALENDAR_LIMITS.maxReminderLeadsPerEvent} reminder leads per event`,
    };
  }
  const sorted = [...dedup].sort((a, b) => b - a);
  return { ok: true, leads: sorted };
}

function clampSafeTimestamp(value) {
  const truncated = Math.trunc(value);
  if (truncated > Number.MAX_SAFE_INTEGER) return Number.MAX_SAFE_INTEGER;
  if (truncated < -Number.MAX_SAFE_INTEGER) return -Number.MAX_SAFE_INTEGER;
  return truncated;
}

function computeNextOccurrence(event, nowMs) {
  const safeNow = clampSafeTimestamp(nowMs);
  const intervalMs = EVENT_CADENCE_INTERVAL_MS[event.cadence] ?? 0;
  if (intervalMs <= 0) {
    return {
      occurrenceStartMs: event.nextStartMs,
      occurrenceEndMs: event.nextStartMs + event.durationMs,
      activeNow: safeNow >= event.nextStartMs && safeNow < event.nextStartMs + event.durationMs,
      expired: safeNow >= event.nextStartMs + event.durationMs,
    };
  }
  let occ = event.nextStartMs;
  if (safeNow >= occ + event.durationMs) {
    const elapsed = safeNow - (occ + event.durationMs);
    const steps = Math.floor(elapsed / intervalMs) + 1;
    const nextOcc = occ + steps * intervalMs;
    occ = nextOcc > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : nextOcc;
  }
  return {
    occurrenceStartMs: occ,
    occurrenceEndMs: occ + event.durationMs,
    activeNow: safeNow >= occ && safeNow < occ + event.durationMs,
    expired: false,
  };
}

export function createGalacticEventCalendarRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxEvents = clampInt(
    options.maxEvents,
    EVENT_CALENDAR_LIMITS.defaultMaxEvents,
    1,
    EVENT_CALENDAR_LIMITS.maxAllowedEvents,
  );
  const maxRsvpsPerEvent = clampInt(
    options.maxRsvpsPerEvent,
    EVENT_CALENDAR_LIMITS.defaultMaxRsvpsPerEvent,
    1,
    EVENT_CALENDAR_LIMITS.maxAllowedRsvpsPerEvent,
  );
  const maxRemindersFired = clampInt(
    options.maxRemindersFired,
    EVENT_CALENDAR_LIMITS.defaultMaxRemindersFired,
    1,
    EVENT_CALENDAR_LIMITS.maxAllowedRemindersFired,
  );
  const maxFiredReminderKeys = Math.max(
    maxRemindersFired,
    maxEvents * EVENT_CALENDAR_LIMITS.maxReminderLeadsPerEvent,
  );
  const defaultReminderLeadMs = isFiniteNumber(options.reminderLeadMs) && options.reminderLeadMs >= 0
    ? Math.min(EVENT_CALENDAR_LIMITS.maxReminderLeadMs, Math.trunc(options.reminderLeadMs))
    : EVENT_CALENDAR_LIMITS.defaultReminderLeadMs;

  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.nowMs)
    ? clampSafeTimestamp(options.nowMs)
    : clockFn && isFiniteNumber(clockFn())
      ? clampSafeTimestamp(clockFn())
      : 0;
  const seedPresets = options.seedPresets !== false;

  const events = new Map();
  const firedReminderKeys = new Set();
  const firedRemindersLog = [];
  const subscribers = new Set();

  let currentNowMs = initialNowMs;
  let categoryFilter = 'all';
  let reminderSeq = 1;
  let eventSeq = 1;

  function resolveClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNumber(explicitNowMs)) return null;
      return clampSafeTimestamp(explicitNowMs);
    }
    if (clockFn) {
      const sample = clockFn();
      if (isFiniteNumber(sample)) {
        return Math.max(currentNowMs, clampSafeTimestamp(sample));
      }
    }
    return currentNowMs;
  }

  function buildPartyRoster(event) {
    const party = new GroupPartyModel({ clock: () => currentNowMs });
    const accepted = [];
    for (const rsvp of event.rsvps.values()) {
      if (rsvp.status === 'accepted') accepted.push(rsvp);
    }
    accepted.sort((a, b) => a.updatedAtMs - b.updatedAtMs || compareText(a.playerId, b.playerId));

    const bench = [];
    for (const rsvp of accepted) {
      const added = party.addMember({
        key: rsvp.playerId,
        name: rsvp.playerName,
        profession: rsvp.profession,
        level: rsvp.level,
        online: true,
      });
      if (!added.ok) {
        bench.push(rsvp.playerId);
      }
    }

    const snap = party.getSnapshot({ now: currentNowMs });
    return Object.freeze({
      leaderKey: snap.leaderKey,
      maxPartySize: SWG_GROUP_LIMITS.maxSize,
      members: snap.members,
      memberCount: snap.members.length,
      benchIds: Object.freeze(bench),
      benchCount: bench.length,
    });
  }

  function countRsvps(event) {
    let accepted = 0;
    let tentative = 0;
    let declined = 0;
    for (const entry of event.rsvps.values()) {
      if (entry.status === 'accepted') accepted += 1;
      else if (entry.status === 'tentative') tentative += 1;
      else if (entry.status === 'declined') declined += 1;
    }
    return Object.freeze({
      accepted,
      tentative,
      declined,
      total: accepted + tentative + declined,
    });
  }

  function serializeEvent(event, nowMs) {
    const occ = computeNextOccurrence(event, nowMs);
    const counts = countRsvps(event);
    const rsvps = [...event.rsvps.values()]
      .sort((a, b) => compareText(a.status, b.status) || a.updatedAtMs - b.updatedAtMs || compareText(a.playerId, b.playerId))
      .map((r) => Object.freeze({
        playerId: r.playerId,
        playerName: r.playerName,
        status: r.status,
        profession: r.profession,
        level: r.level,
        updatedAtMs: r.updatedAtMs,
      }));
    const status = event.cancelled
      ? 'cancelled'
      : occ.activeNow
        ? 'active'
        : occ.expired
          ? 'completed'
          : 'scheduled';

    return Object.freeze({
      id: event.id,
      title: event.title,
      category: event.category,
      categoryLabel: CATEGORY_MAP.get(event.category)?.label ?? event.category,
      planet: event.planet,
      location: event.location,
      description: event.description,
      organizer: event.organizer,
      cadence: event.cadence,
      intervalMs: EVENT_CADENCE_INTERVAL_MS[event.cadence] ?? 0,
      startMs: event.startMs,
      nextStartMs: occ.occurrenceStartMs,
      endMs: occ.occurrenceEndMs,
      durationMs: event.durationMs,
      timeUntilStartMs: Math.max(0, occ.occurrenceStartMs - nowMs),
      activeNow: !event.cancelled && occ.activeNow,
      cancelled: event.cancelled,
      status,
      occurrenceCount: event.occurrenceCount,
      reminderLeadsMs: Object.freeze([...event.reminderLeadsMs]),
      rsvpCounts: counts,
      rsvps: Object.freeze(rsvps),
      partyRoster: buildPartyRoster(event),
      createdAtMs: event.createdAtMs,
      updatedAtMs: event.updatedAtMs,
    });
  }

  function snapshotWithTime(nowMs) {
    const allEvents = [...events.values()]
      .map((ev) => serializeEvent(ev, nowMs))
      .sort((a, b) => a.nextStartMs - b.nextStartMs || compareText(a.id, b.id));

    const filteredEvents = categoryFilter === 'all'
      ? allEvents
      : allEvents.filter((ev) => ev.category === categoryFilter);

    let scheduledCount = 0;
    let activeCount = 0;
    let cancelledCount = 0;
    let totalAccepted = 0;
    let totalTentative = 0;
    let totalDeclined = 0;

    for (const ev of allEvents) {
      if (ev.cancelled) cancelledCount += 1;
      else if (ev.activeNow) activeCount += 1;
      else if (ev.status === 'scheduled') scheduledCount += 1;
      totalAccepted += ev.rsvpCounts.accepted;
      totalTentative += ev.rsvpCounts.tentative;
      totalDeclined += ev.rsvpCounts.declined;
    }

    const upcoming7d = filteredEvents.filter(
      (ev) => !ev.cancelled
        && ev.endMs > nowMs
        && ev.nextStartMs <= nowMs + EVENT_CALENDAR_LIMITS.defaultWindowMs,
    );

    return Object.freeze({
      nowMs,
      categoryFilter,
      eventCount: allEvents.length,
      filteredCount: filteredEvents.length,
      counts: Object.freeze({
        scheduled: scheduledCount,
        active: activeCount,
        cancelled: cancelledCount,
        accepted: totalAccepted,
        tentative: totalTentative,
        declined: totalDeclined,
        remindersFired: firedRemindersLog.length,
      }),
      events: Object.freeze(filteredEvents),
      allEvents: Object.freeze(allEvents),
      upcoming: Object.freeze(upcoming7d),
      reminders: Object.freeze(firedRemindersLog.map((r) => Object.freeze({ ...r }))),
      categories: EVENT_CATEGORIES,
      categoryDefs: EVENT_CATEGORY_DEFS,
      cadences: EVENT_CADENCES,
      rsvpStatuses: RSVP_STATUSES,
      limits: EVENT_CALENDAR_LIMITS,
      parity: Object.freeze({
        groupPartyModelReady: GROUP_PARTY_MODEL_READY,
        maxGroupPartySize: SWG_GROUP_LIMITS.maxSize,
        uiMediatorModelsCount: PARITY_COVERAGE.uiMediatorModels,
        wireMessageCount: PARITY_COVERAGE.wireMessages,
      }),
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = snapshotWithTime(currentNowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
  }

  function pruneOldestInactiveEvent(nowMs) {
    let oldestId = null;
    let oldestUpdatedAt = Infinity;
    for (const [evId, ev] of events) {
      const isInactive = ev.cancelled || computeNextOccurrence(ev, nowMs).expired;
      if (isInactive && (oldestId === null || ev.updatedAtMs < oldestUpdatedAt)) {
        oldestId = evId;
        oldestUpdatedAt = ev.updatedAtMs;
      }
    }
    if (oldestId !== null) {
      events.delete(oldestId);
      return true;
    }
    return false;
  }

  function insertEventInternal(input, nowMs, { emit = true } = {}) {
    if (!isPlainObject(input)) {
      return fail('invalid_event', 'Event payload must be a plain object.');
    }
    if (hasForbiddenOwnKey(input)) {
      return fail('forbidden_key', 'Event payload contains forbidden prototype key.');
    }
    const needsPrune = events.size >= maxEvents;
    if (needsPrune) {
      let hasInactive = false;
      for (const ev of events.values()) {
        if (ev.cancelled || computeNextOccurrence(ev, nowMs).expired) {
          hasInactive = true;
          break;
        }
      }
      if (!hasInactive) {
        return fail('event_limit_reached', `Calendar cannot exceed ${maxEvents} events.`);
      }
    }

    let id = input.id;
    if (id === undefined || id === null || id === '') {
      id = `evt_${eventSeq}`;
      eventSeq += 1;
      while (events.has(id)) {
        id = `evt_${eventSeq}`;
        eventSeq += 1;
      }
    }
    if (!isSafeKey(id)) {
      return fail('invalid_event_id', 'Event id must match SAFE_KEY_RE and not be a reserved key.');
    }
    if (events.has(id)) {
      return fail('duplicate_event_id', `Event '${id}' already exists.`);
    }

    const title = sanitizeText(input.title, EVENT_CALENDAR_LIMITS.maxTitleLength);
    if (!title) {
      return fail('invalid_title', 'Event title is required.');
    }

    const category = input.category ?? 'guild_raid';
    if (typeof category !== 'string' || !CATEGORY_MAP.has(category)) {
      return fail('invalid_category', `Unsupported category '${String(category)}'.`);
    }
    const catDef = CATEGORY_MAP.get(category);

    const cadence = input.cadence ?? 'none';
    if (typeof cadence !== 'string' || !CADENCE_SET.has(cadence)) {
      return fail('invalid_cadence', `Unsupported cadence '${String(cadence)}'.`);
    }

    const rawStartMs = input.startMs !== undefined
      ? input.startMs
      : isFiniteNumber(input.offsetMs)
        ? nowMs + input.offsetMs
        : undefined;
    if (!isFiniteNumber(rawStartMs)) {
      return fail('invalid_start_time', 'Event startMs must be a finite number.');
    }
    const startMs = clampSafeTimestamp(rawStartMs);

    const rawDurationMs = input.durationMs !== undefined ? input.durationMs : catDef.defaultDurationMs;
    if (!isFiniteNumber(rawDurationMs) || rawDurationMs < EVENT_CALENDAR_LIMITS.minDurationMs || rawDurationMs > EVENT_CALENDAR_LIMITS.maxDurationMs) {
      return fail('invalid_duration', 'Event durationMs must be a finite duration within bounds.');
    }
    const durationMs = Math.trunc(rawDurationMs);

    const leadResult = normalizeLeads(
      input.reminderLeadsMs,
      input.reminderLeadMs,
      catDef.defaultReminderLeadMs ?? defaultReminderLeadMs,
    );
    if (!leadResult.ok) {
      return fail('invalid_reminder_lead', leadResult.error);
    }

    const planet = sanitizeText(input.planet ?? catDef.defaultPlanet, EVENT_CALENDAR_LIMITS.maxPlanetLength) || catDef.defaultPlanet;
    const location = sanitizeText(input.location ?? '', EVENT_CALENDAR_LIMITS.maxLocationLength);
    const description = sanitizeText(input.description ?? '', EVENT_CALENDAR_LIMITS.maxDescriptionLength);
    const organizer = sanitizeText(input.organizer ?? 'guild_officer', EVENT_CALENDAR_LIMITS.maxPlayerNameLength) || 'guild_officer';

    const record = {
      id,
      title,
      category,
      planet,
      location,
      description,
      organizer,
      cadence,
      startMs,
      nextStartMs: startMs,
      durationMs,
      reminderLeadsMs: leadResult.leads,
      rsvps: new Map(),
      cancelled: false,
      occurrenceCount: 1,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    if (events.size >= maxEvents) {
      pruneOldestInactiveEvent(nowMs);
    }
    events.set(id, record);
    const serialized = serializeEvent(record, nowMs);
    if (emit) notify();
    return ok({ event: serialized });
  }

  function seedDefaultEvents() {
    if (!seedPresets) return;
    for (const preset of DEFAULT_EVENT_PRESETS) {
      insertEventInternal(
        {
          id: preset.id,
          title: preset.title,
          category: preset.category,
          planet: preset.planet,
          location: preset.location,
          description: preset.description,
          startMs: initialNowMs + preset.offsetMs,
          durationMs: preset.durationMs,
          cadence: preset.cadence,
          reminderLeadsMs: [...preset.reminderLeadsMs],
          organizer: 'calendar_steward',
        },
        initialNowMs,
        { emit: false },
      );
    }
  }

  seedDefaultEvents();

  function createEvent(eventInput) {
    const nowMs = resolveClock();
    if (nowMs === null) return fail('invalid_time', 'Clock returned non-finite time.');
    currentNowMs = nowMs;
    return insertEventInternal(eventInput, nowMs, { emit: true });
  }

  function cancelEvent(id) {
    if (!isSafeKey(id)) return fail('invalid_event_id', 'Invalid event id.');
    const record = events.get(id);
    if (!record) return fail('event_not_found', `Event '${id}' was not found.`);
    if (record.cancelled) return fail('already_cancelled', `Event '${id}' is already cancelled.`);
    const nowMs = resolveClock();
    if (nowMs === null) return fail('invalid_time', 'Clock returned non-finite time.');
    currentNowMs = nowMs;
    record.cancelled = true;
    record.updatedAtMs = nowMs;
    const serialized = serializeEvent(record, nowMs);
    notify();
    return ok({ event: serialized });
  }

  function deleteEvent(id) {
    if (!isSafeKey(id)) return fail('invalid_event_id', 'Invalid event id.');
    const record = events.get(id);
    if (!record) return fail('event_not_found', `Event '${id}' was not found.`);
    events.delete(id);
    notify();
    return ok({ eventId: id, deleted: true });
  }

  function setRsvp(eventId, playerId, status, meta = {}) {
    if (!isSafeKey(eventId)) return fail('invalid_event_id', 'Invalid event id.');
    if (!isSafeKey(playerId)) return fail('invalid_player_id', 'Invalid player id.');
    if (typeof status !== 'string' || !RSVP_STATUS_SET.has(status)) {
      return fail('invalid_rsvp_status', `RSVP status must be one of: ${RSVP_STATUSES.join(', ')}.`);
    }
    if (meta !== undefined && meta !== null && (!isPlainObject(meta) || hasForbiddenOwnKey(meta))) {
      return fail('invalid_meta', 'RSVP metadata must be a plain object without reserved keys.');
    }

    const record = events.get(eventId);
    if (!record) return fail('event_not_found', `Event '${eventId}' was not found.`);
    if (record.cancelled) return fail('event_cancelled', 'Cannot RSVP to a cancelled event.');

    if (!record.rsvps.has(playerId) && record.rsvps.size >= maxRsvpsPerEvent) {
      return fail('rsvp_limit_reached', `Event cannot exceed ${maxRsvpsPerEvent} RSVPs.`);
    }

    const nowMs = resolveClock();
    if (nowMs === null) return fail('invalid_time', 'Clock returned non-finite time.');
    currentNowMs = nowMs;

    const existing = record.rsvps.get(playerId);
    const metaObj = meta && typeof meta === 'object' ? meta : {};
    const playerName = sanitizeText(
      metaObj.playerName ?? existing?.playerName ?? playerId,
      EVENT_CALENDAR_LIMITS.maxPlayerNameLength,
    ) || playerId;
    const profession = sanitizeText(
      metaObj.profession ?? existing?.profession ?? '',
      EVENT_CALENDAR_LIMITS.maxProfessionLength,
    );
    const level = isFiniteNumber(metaObj.level)
      ? clampInt(metaObj.level, 90, 1, 200)
      : existing?.level ?? 90;

    record.rsvps.set(playerId, {
      playerId,
      playerName,
      status,
      profession,
      level,
      updatedAtMs: nowMs,
    });
    record.updatedAtMs = nowMs;

    const serialized = serializeEvent(record, nowMs);
    notify();
    return ok({
      eventId: record.id,
      playerId,
      status,
      rsvpCounts: serialized.rsvpCounts,
      partyRoster: serialized.partyRoster,
    });
  }

  function setCategoryFilter(cat) {
    if (typeof cat !== 'string' || FORBIDDEN_KEYS.has(cat) || !EVENT_CATEGORIES.includes(cat)) {
      return fail('invalid_category', `Unsupported category filter '${String(cat)}'.`);
    }
    categoryFilter = cat;
    notify();
    return ok({ categoryFilter });
  }

  function listUpcoming(windowMs = EVENT_CALENDAR_LIMITS.defaultWindowMs) {
    if (!isFiniteNumber(windowMs) || windowMs < 0) {
      return Object.freeze([]);
    }
    const clampedWindow = Math.min(EVENT_CALENDAR_LIMITS.maxWindowMs, Math.trunc(windowMs));
    const nowMs = currentNowMs;
    const windowEnd = nowMs + clampedWindow;
    const out = [];
    for (const ev of events.values()) {
      if (ev.cancelled) continue;
      if (categoryFilter !== 'all' && ev.category !== categoryFilter) continue;
      const serialized = serializeEvent(ev, nowMs);
      if (serialized.endMs > nowMs && serialized.nextStartMs <= windowEnd) {
        out.push(serialized);
      }
    }
    out.sort((a, b) => a.nextStartMs - b.nextStartMs || compareText(a.id, b.id));
    return Object.freeze(out);
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite timestamp.');
    }
    const nextNow = clampSafeTimestamp(nowMs);
    const effectiveNow = nextNow < currentNowMs ? currentNowMs : nextNow;
    currentNowMs = effectiveNow;

    const newlyFired = [];
    const rolledEvents = [];

    for (const ev of events.values()) {
      if (ev.cancelled) continue;

      const intervalMs = EVENT_CADENCE_INTERVAL_MS[ev.cadence] ?? 0;
      if (intervalMs > 0 && effectiveNow >= ev.nextStartMs + ev.durationMs) {
        const elapsed = effectiveNow - (ev.nextStartMs + ev.durationMs);
        const steps = Math.floor(elapsed / intervalMs) + 1;
        const nextOcc = ev.nextStartMs + steps * intervalMs;
        ev.nextStartMs = nextOcc > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : nextOcc;
        ev.occurrenceCount += steps;
        ev.updatedAtMs = effectiveNow;
        rolledEvents.push(Object.freeze({
          eventId: ev.id,
          nextStartMs: ev.nextStartMs,
          steps,
        }));
      }

      const occStart = ev.nextStartMs;
      const occEnd = occStart + ev.durationMs;
      if (effectiveNow >= occEnd) continue;

      for (const leadMs of ev.reminderLeadsMs) {
        const triggerAt = occStart - leadMs;
        if (effectiveNow >= triggerAt) {
          const dedupeKey = `${ev.id}@${occStart}:${leadMs}`;
          if (!firedReminderKeys.has(dedupeKey)) {
            firedReminderKeys.add(dedupeKey);
            while (firedReminderKeys.size > maxFiredReminderKeys) {
              const oldestKey = firedReminderKeys.values().next().value;
              firedReminderKeys.delete(oldestKey);
            }
            const counts = countRsvps(ev);
            const reminder = Object.freeze({
              id: `rem_${reminderSeq}`,
              eventId: ev.id,
              title: ev.title,
              category: ev.category,
              planet: ev.planet,
              location: ev.location,
              occurrenceStartMs: occStart,
              leadMs,
              firedAtMs: effectiveNow,
              timeUntilStartMs: Math.max(0, occStart - effectiveNow),
              acceptedCount: counts.accepted,
              tentativeCount: counts.tentative,
              declinedCount: counts.declined,
              status: effectiveNow >= occStart ? 'starting_now' : 'upcoming',
            });
            reminderSeq += 1;
            firedRemindersLog.push(reminder);
            if (firedRemindersLog.length > maxRemindersFired) {
              firedRemindersLog.shift();
            }
            newlyFired.push(reminder);
          }
        }
      }
    }

    if (newlyFired.length > 0 || rolledEvents.length > 0) {
      notify();
    }

    return ok({
      nowMs: effectiveNow,
      firedReminders: Object.freeze(newlyFired),
      rolledEvents: Object.freeze(rolledEvents),
      remindersTotal: firedRemindersLog.length,
    });
  }

  function getSnapshot(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNumber(explicitNowMs)) {
        return snapshotWithTime(currentNowMs);
      }
      return snapshotWithTime(clampSafeTimestamp(explicitNowMs));
    }
    return snapshotWithTime(currentNowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (subscribers.size >= EVENT_CALENDAR_LIMITS.maxSubscribers && !subscribers.has(fn)) {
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
    events.clear();
    firedReminderKeys.clear();
    firedRemindersLog.length = 0;
    currentNowMs = initialNowMs;
    categoryFilter = 'all';
    reminderSeq = 1;
    eventSeq = 1;
    seedDefaultEvents();
    notify();
    return ok({ nowMs: currentNowMs, eventCount: events.size });
  }

  return Object.freeze({
    createEvent,
    cancelEvent,
    deleteEvent,
    setRsvp,
    setCategoryFilter,
    listUpcoming,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

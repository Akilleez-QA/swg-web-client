// Live Player City Governance, Zoning, Elections & Tax Ledger runtime.
// Pure, zero-host-path ESM (no node:* imports, no Buffer, no DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.BUIO, BASELINE_PACKAGE_IDS)
//   - lib/parity/object-baselines-ext.js (EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO])
//   - lib/parity/ui-mediators-wave2.js (SWG_GUILD_PERMISSIONS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from './index.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from './object-baselines-ext.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { SWG_GUILD_PERMISSIONS } from './ui-mediators-wave2.js';

export const PLAYER_CITY_RANKS = Object.freeze([
  Object.freeze({
    rank: 1,
    label: 'Outpost',
    minCitizens: 10,
    radius: 150,
    zoningAllowed: false,
    specializationAllowed: false,
    upkeepCredits: 2000,
  }),
  Object.freeze({
    rank: 2,
    label: 'Village',
    minCitizens: 15,
    radius: 200,
    zoningAllowed: true,
    specializationAllowed: false,
    upkeepCredits: 4000,
  }),
  Object.freeze({
    rank: 3,
    label: 'Township',
    minCitizens: 20,
    radius: 300,
    zoningAllowed: true,
    specializationAllowed: true,
    upkeepCredits: 6000,
  }),
  Object.freeze({
    rank: 4,
    label: 'City',
    minCitizens: 30,
    radius: 400,
    zoningAllowed: true,
    specializationAllowed: true,
    upkeepCredits: 10000,
  }),
  Object.freeze({
    rank: 5,
    label: 'Metropolis',
    minCitizens: 40,
    radius: 450,
    zoningAllowed: true,
    specializationAllowed: true,
    upkeepCredits: 15000,
  }),
]);

export const PLAYER_CITY_TAX_LIMITS = Object.freeze({
  property: Object.freeze({ min: 0, max: 50 }),
  sales: Object.freeze({ min: 0, max: 20 }),
  income: Object.freeze({ min: 0, max: 2000 }),
  travel: Object.freeze({ min: 0, max: 100000 }),
});

export const PLAYER_CITY_SPECIALIZATIONS = Object.freeze([
  'none',
  'clone_lab',
  'entertainment_district',
  'improved_job_market',
  'manufacturing_center',
  'medical_center',
  'research_center',
  'sample_rich',
  'stronghold',
]);

export const PLAYER_CITY_PERMISSIONS = Object.freeze({
  NONE: SWG_GUILD_PERMISSIONS.NONE,
  MAIL: SWG_GUILD_PERMISSIONS.MAIL,
  GRANT_ZONING: SWG_GUILD_PERMISSIONS.SPONSOR,
  SET_TITLE: SWG_GUILD_PERMISSIONS.TITLE,
  ADD_CITIZEN: SWG_GUILD_PERMISSIONS.ACCEPT,
  REMOVE_CITIZEN: SWG_GUILD_PERMISSIONS.KICK,
  SET_SPECIALIZATION: SWG_GUILD_PERMISSIONS.NAMECHANGE,
  DISBAND: SWG_GUILD_PERMISSIONS.DISBAND,
  MILITIA: SWG_GUILD_PERMISSIONS.RANK,
});

const MAYOR_PERMISSION_MASK =
  PLAYER_CITY_PERMISSIONS.MAIL |
  PLAYER_CITY_PERMISSIONS.GRANT_ZONING |
  PLAYER_CITY_PERMISSIONS.SET_TITLE |
  PLAYER_CITY_PERMISSIONS.ADD_CITIZEN |
  PLAYER_CITY_PERMISSIONS.REMOVE_CITIZEN |
  PLAYER_CITY_PERMISSIONS.SET_SPECIALIZATION |
  PLAYER_CITY_PERMISSIONS.DISBAND |
  PLAYER_CITY_PERMISSIONS.MILITIA;

const MILITIA_PERMISSION_MASK =
  PLAYER_CITY_PERMISSIONS.MAIL |
  PLAYER_CITY_PERMISSIONS.GRANT_ZONING |
  PLAYER_CITY_PERMISSIONS.MILITIA;

export const PLAYER_CITY_LIMITS = Object.freeze({
  defaultMaxCitizens: 200,
  maxAllowedCitizens: 500,
  defaultMaxCandidates: 32,
  maxAllowedCandidates: 100,
  defaultMaxLedgerEntries: 256,
  maxAllowedLedgerEntries: 1000,
  maxTreasury: 2_000_000_000,
  defaultElectionCycleMs: 7 * 24 * 60 * 60 * 1000,
  minElectionCycleMs: 1000,
  maxElectionCycleMs: 365 * 24 * 60 * 60 * 1000,
  maxNameLength: 64,
  maxReasonLength: 96,
  maxSubscribers: 64,
  maxCoord: 16384,
});

export const PLAYER_CITY_BUIO_SCHEMA_READY = Boolean(
  EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO]?.[BASELINE_PACKAGE_IDS.SHARED] &&
    EXT_OBJECT_SCHEMAS[OBJECT_TAGS.BUIO]?.[BASELINE_PACKAGE_IDS.SHARED_NP],
);

const BUIO_REGISTERED_IN_INDEX = PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.BUIO);
const PARITY_COVERAGE = getParityCoverageSummary();

const TAX_KEYS = Object.freeze(['property', 'sales', 'income', 'travel']);
const SPEC_SET = new Set(PLAYER_CITY_SPECIALIZATIONS);
const CITIZEN_ROLES = new Set(['citizen', 'militia', 'mayor']);
const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
]);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function hasForbiddenOwnKey(obj) {
  for (const key of FORBIDDEN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) return true;
  }
  return false;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZero(value) {
  return value === 0 ? 0 : value;
}

function clampInt(value, min, max) {
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return normalizeZero(n);
}

function clampCoord(value, fallback = 0) {
  if (!isFiniteNumber(value)) return fallback;
  const max = PLAYER_CITY_LIMITS.maxCoord;
  if (value < -max) return -max;
  if (value > max) return max;
  return normalizeZero(value);
}

function sanitizeText(value, maxLen = 64) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function resolveRankInfo(citizenCount) {
  let matched = PLAYER_CITY_RANKS[0];
  for (let i = 0; i < PLAYER_CITY_RANKS.length; i += 1) {
    const tier = PLAYER_CITY_RANKS[i];
    if (citizenCount >= tier.minCitizens) matched = tier;
  }
  const nextTier = PLAYER_CITY_RANKS[matched.rank] ?? null;
  return {
    ...matched,
    belowMinCitizens: citizenCount < PLAYER_CITY_RANKS[0].minCitizens,
    nextRankCitizens: nextTier ? nextTier.minCitizens : null,
  };
}

function normalizeCap(raw, fallback, min, max) {
  if (!isFiniteNumber(raw)) return fallback;
  return clampInt(raw, min, max);
}

export function createPlayerCityZoningRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};

  const maxCitizens = normalizeCap(
    options.maxCitizens,
    PLAYER_CITY_LIMITS.defaultMaxCitizens,
    1,
    PLAYER_CITY_LIMITS.maxAllowedCitizens,
  );
  const maxCandidates = normalizeCap(
    options.maxCandidates,
    PLAYER_CITY_LIMITS.defaultMaxCandidates,
    1,
    PLAYER_CITY_LIMITS.maxAllowedCandidates,
  );
  const maxLedgerEntries = normalizeCap(
    options.maxLedgerEntries,
    PLAYER_CITY_LIMITS.defaultMaxLedgerEntries,
    1,
    PLAYER_CITY_LIMITS.maxAllowedLedgerEntries,
  );
  const maxTreasury = normalizeCap(
    options.maxTreasury,
    PLAYER_CITY_LIMITS.maxTreasury,
    0,
    PLAYER_CITY_LIMITS.maxTreasury,
  );
  const electionCycleMs = normalizeCap(
    options.electionCycleMs,
    PLAYER_CITY_LIMITS.defaultElectionCycleMs,
    PLAYER_CITY_LIMITS.minElectionCycleMs,
    PLAYER_CITY_LIMITS.maxElectionCycleMs,
  );
  const initialNowMs = isFiniteNumber(options.nowMs) ? options.nowMs : 0;
  const initialCityName = sanitizeText(options.cityName, PLAYER_CITY_LIMITS.maxNameLength) || 'New Haven';
  const initialPlanet = sanitizeText(options.planet, 32).toLowerCase() || 'tatooine';
  const initialTreasury = isFiniteNumber(options.initialTreasury)
    ? clampInt(options.initialTreasury, 0, maxTreasury)
    : 0;

  let currentNowMs = initialNowMs;
  let city = {
    name: initialCityName,
    planet: initialPlanet,
    cityHallId: '',
    x: 0,
    z: 0,
    mayorId: '',
    mayorName: '',
    registered: false,
    zoningEnabled: false,
    specialization: 'none',
  };
  let taxes = {
    property: 0,
    sales: 0,
    income: 0,
    travel: 0,
  };
  let citizens = new Map();
  let candidates = new Set();
  let votes = new Map();
  let cycleNumber = 1;
  let cycleStartedAtMs = initialNowMs;
  let cycleEndsAtMs = initialNowMs + electionCycleMs;
  let lastElectionResult = null;
  let treasury = initialTreasury;
  let ledger = [];
  let ledgerSeq = 0;

  const subscribers = new Set();

  function enforceRankInvariants() {
    const rankInfo = resolveRankInfo(citizens.size);
    if (!rankInfo.zoningAllowed && city.zoningEnabled) {
      city.zoningEnabled = false;
    }
    if (!rankInfo.specializationAllowed && city.specialization !== 'none') {
      city.specialization = 'none';
    }
    return rankInfo;
  }

  function cloneCitizen(entry) {
    return {
      id: entry.id,
      name: entry.name,
      role: entry.role,
      isMilitia: entry.isMilitia,
      permissions: entry.permissions,
      inGoodStanding: entry.inGoodStanding,
      joinedAtMs: entry.joinedAtMs,
      isCandidate: candidates.has(entry.id),
      hasVoted: votes.has(entry.id),
    };
  }

  function computeTallies() {
    const counts = new Map();
    for (const candidateId of candidates) {
      counts.set(candidateId, 0);
    }
    for (const candidateId of votes.values()) {
      if (counts.has(candidateId)) {
        counts.set(candidateId, counts.get(candidateId) + 1);
      }
    }
    const totalVotes = votes.size;
    const rows = [];
    for (const [candidateId, voteCount] of counts.entries()) {
      const citizen = citizens.get(candidateId);
      const sharePct = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 10000) / 100 : 0;
      rows.push({
        id: candidateId,
        name: citizen ? citizen.name : candidateId,
        votes: voteCount,
        sharePct,
      });
    }
    rows.sort((a, b) => (b.votes - a.votes) || compareText(a.id, b.id));
    return rows;
  }

  function buildSnapshot(overrideNowMs) {
    const effectiveNow = isFiniteNumber(overrideNowMs)
      ? Math.max(currentNowMs, overrideNowMs)
      : currentNowMs;
    const rankInfo = resolveRankInfo(citizens.size);

    const citizenList = [...citizens.values()]
      .sort((a, b) => compareText(a.id, b.id))
      .map(cloneCitizen);
    const militiaList = citizenList.filter((entry) => entry.isMilitia);
    const tallies = computeTallies();
    const remainingMs = Math.max(0, cycleEndsAtMs - effectiveNow);

    const snapshot = {
      city: {
        name: city.name,
        planet: city.planet,
        cityHallId: city.cityHallId,
        x: city.x,
        z: city.z,
        mayorId: city.mayorId,
        mayorName: city.mayorName,
        registered: city.registered,
        rank: rankInfo.rank,
        rankLabel: rankInfo.label,
        radius: rankInfo.radius,
        minCitizensForRank: rankInfo.minCitizens,
        nextRankCitizens: rankInfo.nextRankCitizens,
        upkeepCredits: rankInfo.upkeepCredits,
        belowMinCitizens: rankInfo.belowMinCitizens,
        zoningAllowed: rankInfo.zoningAllowed,
        zoningEnabled: city.zoningEnabled,
        specializationAllowed: rankInfo.specializationAllowed,
        specialization: city.specialization,
        citizenCount: citizens.size,
        militiaCount: militiaList.length,
      },
      taxes: {
        property: taxes.property,
        sales: taxes.sales,
        income: taxes.income,
        travel: taxes.travel,
      },
      taxLimits: {
        property: { ...PLAYER_CITY_TAX_LIMITS.property },
        sales: { ...PLAYER_CITY_TAX_LIMITS.sales },
        income: { ...PLAYER_CITY_TAX_LIMITS.income },
        travel: { ...PLAYER_CITY_TAX_LIMITS.travel },
      },
      citizens: citizenList,
      militia: militiaList,
      election: {
        cycleNumber,
        cycleDurationMs: electionCycleMs,
        cycleStartedAtMs,
        cycleEndsAtMs,
        remainingMs,
        candidates: tallies,
        totalVotes: votes.size,
        voterIds: [...votes.keys()].sort(compareText),
        lastResult: lastElectionResult
          ? {
              ...lastElectionResult,
              tallies: lastElectionResult.tallies.map((t) => ({ ...t })),
            }
          : null,
      },
      treasury: {
        balance: treasury,
        maxBalance: maxTreasury,
        ledgerCount: ledger.length,
        ledger: ledger.map((entry) => ({ ...entry })),
      },
      nowMs: effectiveNow,
      parity: {
        buioTag: OBJECT_TAGS.BUIO,
        buioSchemaReady: PLAYER_CITY_BUIO_SCHEMA_READY,
        buioRegisteredInIndex: BUIO_REGISTERED_IN_INDEX,
        objectTagsCount: PARITY_COVERAGE.objectTags,
        wireMessageCount: PARITY_COVERAGE.wireMessages,
      },
    };
    return deepFreeze(snapshot);
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of subscribers) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
  }

  function setCityInfo(info) {
    if (!isPlainObject(info)) {
      return fail('invalid_info', 'City info must be a plain object');
    }
    if (hasForbiddenOwnKey(info)) {
      return fail('forbidden_key', 'City info contains a forbidden prototype key');
    }
    const next = { ...city };
    if (Object.prototype.hasOwnProperty.call(info, 'name')) {
      const cleaned = sanitizeText(info.name, PLAYER_CITY_LIMITS.maxNameLength);
      if (!cleaned) return fail('invalid_name', 'City name must be non-empty');
      next.name = cleaned;
    }
    if (Object.prototype.hasOwnProperty.call(info, 'planet')) {
      const cleaned = sanitizeText(info.planet, 32).toLowerCase();
      if (!cleaned) return fail('invalid_planet', 'Planet must be non-empty');
      next.planet = cleaned;
    }
    if (Object.prototype.hasOwnProperty.call(info, 'cityHallId')) {
      if (info.cityHallId === '' || info.cityHallId === null) {
        next.cityHallId = '';
      } else if (isSafeKey(info.cityHallId)) {
        next.cityHallId = info.cityHallId;
      } else {
        return fail('invalid_city_hall_id', 'Invalid city hall identifier');
      }
    }
    if (Object.prototype.hasOwnProperty.call(info, 'x')) {
      if (!isFiniteNumber(info.x)) return fail('invalid_coord', 'City x coordinate must be finite');
      next.x = clampCoord(info.x, next.x);
    }
    if (Object.prototype.hasOwnProperty.call(info, 'z')) {
      if (!isFiniteNumber(info.z)) return fail('invalid_coord', 'City z coordinate must be finite');
      next.z = clampCoord(info.z, next.z);
    }
    if (Object.prototype.hasOwnProperty.call(info, 'mayorId')) {
      if (info.mayorId === '' || info.mayorId === null) {
        next.mayorId = '';
        next.mayorName = '';
      } else if (isSafeKey(info.mayorId)) {
        const citizen = citizens.get(info.mayorId);
        if (!citizen) {
          return fail('not_citizen', `Mayor "${info.mayorId}" must be a citizen`);
        }
        next.mayorId = info.mayorId;
        next.mayorName = citizen.name;
      } else {
        return fail('invalid_mayor_id', 'Invalid mayor identifier');
      }
    }
    if (Object.prototype.hasOwnProperty.call(info, 'mayorName')) {
      next.mayorName = sanitizeText(info.mayorName, 48);
    }
    if (Object.prototype.hasOwnProperty.call(info, 'registered')) {
      if (typeof info.registered !== 'boolean') {
        return fail('invalid_flag', 'registered must be a boolean');
      }
      next.registered = info.registered;
    }
    city = next;
    emit();
    return ok({ city: buildSnapshot().city });
  }

  function setTaxRates(input) {
    if (!isPlainObject(input)) {
      return fail('invalid_taxes', 'Tax rates must be a plain object');
    }
    if (hasForbiddenOwnKey(input)) {
      return fail('forbidden_key', 'Tax rates contain a forbidden prototype key');
    }
    const staged = { ...taxes };
    let updatedCount = 0;
    for (let i = 0; i < TAX_KEYS.length; i += 1) {
      const key = TAX_KEYS[i];
      if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
      const raw = input[key];
      if (!isFiniteNumber(raw)) {
        return fail('invalid_tax_value', `Tax rate "${key}" must be a finite number`, { field: key });
      }
      const limits = PLAYER_CITY_TAX_LIMITS[key];
      staged[key] = clampInt(raw, limits.min, limits.max);
      updatedCount += 1;
    }
    if (updatedCount === 0) {
      return fail('empty_taxes', 'Provide at least one tax rate field');
    }
    taxes = staged;
    emit();
    return ok({ taxes: { ...taxes } });
  }

  function toggleZoning(enabled) {
    let target;
    if (enabled === undefined) {
      target = !city.zoningEnabled;
    } else if (typeof enabled === 'boolean') {
      target = enabled;
    } else {
      return fail('invalid_flag', 'Zoning toggle must be a boolean');
    }
    const rankInfo = resolveRankInfo(citizens.size);
    if (target && !rankInfo.zoningAllowed) {
      return fail('rank_too_low', 'Zoning rights require city rank 2 (Village) or higher', {
        requiredRank: 2,
        currentRank: rankInfo.rank,
      });
    }
    city.zoningEnabled = target;
    emit();
    return ok({ zoningEnabled: city.zoningEnabled });
  }

  function setSpecialization(spec) {
    if (typeof spec !== 'string' || !isSafeKey(spec) || !SPEC_SET.has(spec)) {
      return fail('invalid_specialization', 'Unknown or invalid city specialization');
    }
    const rankInfo = resolveRankInfo(citizens.size);
    if (spec !== 'none' && !rankInfo.specializationAllowed) {
      return fail('rank_too_low', 'City specialization requires rank 3 (Township) or higher', {
        requiredRank: 3,
        currentRank: rankInfo.rank,
      });
    }
    city.specialization = spec;
    emit();
    return ok({ specialization: city.specialization });
  }

  function upsertCitizen(citizen) {
    if (!isPlainObject(citizen)) {
      return fail('invalid_citizen', 'Citizen must be a plain object');
    }
    if (hasForbiddenOwnKey(citizen)) {
      return fail('forbidden_key', 'Citizen contains a forbidden prototype key');
    }
    if (!isSafeKey(citizen.id)) {
      return fail('invalid_citizen_id', 'Citizen id must be a safe alphanumeric key');
    }
    const id = citizen.id;
    const existing = citizens.get(id) ?? null;
    if (!existing && citizens.size >= maxCitizens) {
      return fail('citizen_cap', `Citizen cap reached (${maxCitizens})`);
    }
    const name = Object.prototype.hasOwnProperty.call(citizen, 'name')
      ? sanitizeText(citizen.name, 48) || id
      : existing
        ? existing.name
        : id;

    let role = existing ? existing.role : 'citizen';
    if (Object.prototype.hasOwnProperty.call(citizen, 'role')) {
      if (typeof citizen.role !== 'string' || !CITIZEN_ROLES.has(citizen.role)) {
        return fail('invalid_role', 'Citizen role must be citizen, militia, or mayor');
      }
      role = citizen.role;
    }

    let isMilitia = existing ? existing.isMilitia : role === 'militia';
    if (Object.prototype.hasOwnProperty.call(citizen, 'isMilitia')) {
      if (typeof citizen.isMilitia !== 'boolean') {
        return fail('invalid_flag', 'isMilitia must be a boolean');
      }
      isMilitia = citizen.isMilitia;
      if (role !== 'mayor') {
        role = isMilitia ? 'militia' : 'citizen';
      }
    } else if (role === 'militia') {
      isMilitia = true;
    } else if (role === 'citizen') {
      isMilitia = false;
    }

    let inGoodStanding = existing ? existing.inGoodStanding : true;
    if (Object.prototype.hasOwnProperty.call(citizen, 'inGoodStanding')) {
      if (typeof citizen.inGoodStanding !== 'boolean') {
        return fail('invalid_flag', 'inGoodStanding must be a boolean');
      }
      inGoodStanding = citizen.inGoodStanding;
    }

    let permissions =
      role === 'mayor'
        ? MAYOR_PERMISSION_MASK
        : isMilitia
          ? MILITIA_PERMISSION_MASK
          : PLAYER_CITY_PERMISSIONS.NONE;
    if (Object.prototype.hasOwnProperty.call(citizen, 'permissions')) {
      if (!isFiniteNumber(citizen.permissions) || citizen.permissions < 0) {
        return fail('invalid_permissions', 'Permissions must be a non-negative finite number');
      }
      permissions = Math.trunc(citizen.permissions) & MAYOR_PERMISSION_MASK;
    }

    let joinedAtMs = existing ? existing.joinedAtMs : currentNowMs;
    if (Object.prototype.hasOwnProperty.call(citizen, 'joinedAtMs')) {
      if (!isFiniteNumber(citizen.joinedAtMs)) {
        return fail('invalid_time', 'joinedAtMs must be a finite number');
      }
      joinedAtMs = citizen.joinedAtMs;
    }

    const record = {
      id,
      name,
      role,
      isMilitia,
      permissions,
      inGoodStanding,
      joinedAtMs,
    };
    citizens.set(id, record);

    if (role === 'mayor') {
      if (city.mayorId && city.mayorId !== id) {
        const prevMayor = citizens.get(city.mayorId);
        if (prevMayor) {
          prevMayor.role = prevMayor.isMilitia ? 'militia' : 'citizen';
          prevMayor.permissions = prevMayor.isMilitia
            ? MILITIA_PERMISSION_MASK
            : PLAYER_CITY_PERMISSIONS.NONE;
        }
      }
      city.mayorId = id;
      city.mayorName = name;
    } else if (city.mayorId === id) {
      city.mayorId = '';
      city.mayorName = '';
    }

    const rankInfo = enforceRankInvariants();
    emit();
    return ok({
      citizen: cloneCitizen(record),
      rank: rankInfo.rank,
      citizenCount: citizens.size,
    });
  }

  function removeCitizen(id) {
    if (!isSafeKey(id)) {
      return fail('invalid_citizen_id', 'Citizen id must be a safe alphanumeric key');
    }
    if (!citizens.has(id)) {
      return fail('not_found', `Citizen "${id}" not found`);
    }
    citizens.delete(id);
    candidates.delete(id);
    votes.delete(id);
    for (const [voterId, targetId] of [...votes.entries()]) {
      if (targetId === id) votes.delete(voterId);
    }
    if (city.mayorId === id) {
      city.mayorId = '';
      city.mayorName = '';
    }
    const rankInfo = enforceRankInvariants();
    emit();
    return ok({
      removedId: id,
      rank: rankInfo.rank,
      citizenCount: citizens.size,
    });
  }

  function nominateCandidate(id) {
    if (!isSafeKey(id)) {
      return fail('invalid_candidate_id', 'Candidate id must be a safe alphanumeric key');
    }
    if (!citizens.has(id)) {
      return fail('not_citizen', `Candidate "${id}" must be a citizen`);
    }
    if (candidates.has(id)) {
      return ok({ candidateId: id, alreadyNominated: true, candidateCount: candidates.size });
    }
    if (candidates.size >= maxCandidates) {
      return fail('candidate_cap', `Candidate cap reached (${maxCandidates})`);
    }
    candidates.add(id);
    emit();
    return ok({ candidateId: id, alreadyNominated: false, candidateCount: candidates.size });
  }

  function castVote(voterId, candidateId) {
    if (!isSafeKey(voterId)) {
      return fail('invalid_voter_id', 'Voter id must be a safe alphanumeric key');
    }
    if (!isSafeKey(candidateId)) {
      return fail('invalid_candidate_id', 'Candidate id must be a safe alphanumeric key');
    }
    if (!citizens.has(voterId)) {
      return fail('voter_not_citizen', `Voter "${voterId}" is not a citizen`);
    }
    if (!candidates.has(candidateId)) {
      return fail('candidate_not_nominated', `Candidate "${candidateId}" is not nominated`);
    }
    if (votes.has(voterId)) {
      return fail('already_voted', `Voter "${voterId}" has already voted this election cycle`);
    }
    votes.set(voterId, candidateId);
    emit();
    return ok({ voterId, candidateId, totalVotes: votes.size });
  }

  function adjustTreasury(delta, reason = 'adjustment') {
    if (!isFiniteNumber(delta)) {
      return fail('invalid_amount', 'Treasury adjustment delta must be a finite number');
    }
    const amount = Math.trunc(delta);
    if (amount === 0) {
      return fail('zero_amount', 'Treasury adjustment delta must be non-zero');
    }
    const nextBalance = treasury + amount;
    if (nextBalance < 0) {
      return fail('insufficient_funds', 'Treasury balance cannot go below zero', {
        balance: treasury,
        requested: amount,
      });
    }
    if (nextBalance > maxTreasury) {
      return fail('treasury_cap', `Treasury balance cannot exceed ${maxTreasury}`, {
        balance: treasury,
        maxBalance: maxTreasury,
      });
    }
    const cleanReason = sanitizeText(reason, PLAYER_CITY_LIMITS.maxReasonLength) || 'adjustment';
    ledgerSeq += 1;
    const entry = {
      seq: ledgerSeq,
      timestampMs: currentNowMs,
      delta: normalizeZero(amount),
      balanceAfter: normalizeZero(nextBalance),
      reason: cleanReason,
    };
    treasury = normalizeZero(nextBalance);
    ledger.push(entry);
    while (ledger.length > maxLedgerEntries) {
      ledger.shift();
    }
    emit();
    return ok({ treasury, entry: { ...entry } });
  }

  function finalizeActiveElection(atMs) {
    const tallies = computeTallies();
    const totalVotes = votes.size;
    let winnerId = '';
    let winnerName = '';

    if (totalVotes > 0 && tallies.length > 0 && tallies[0].votes > 0) {
      const winner = tallies[0];
      winnerId = winner.id;
      winnerName = winner.name;
      if (city.mayorId && city.mayorId !== winnerId) {
        const prevMayor = citizens.get(city.mayorId);
        if (prevMayor) {
          prevMayor.role = prevMayor.isMilitia ? 'militia' : 'citizen';
          prevMayor.permissions = prevMayor.isMilitia
            ? MILITIA_PERMISSION_MASK
            : PLAYER_CITY_PERMISSIONS.NONE;
        }
      }
      const nextMayor = citizens.get(winnerId);
      if (nextMayor) {
        nextMayor.role = 'mayor';
        nextMayor.permissions = MAYOR_PERMISSION_MASK;
        city.mayorId = nextMayor.id;
        city.mayorName = nextMayor.name;
      }
    }

    lastElectionResult = {
      cycleNumber,
      finalizedAtMs: atMs,
      winnerId,
      winnerName,
      totalVotes,
      tallies,
    };
    votes.clear();
    candidates.clear();
    return winnerId;
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite timestamp');
    }
    if (nowMs < currentNowMs) {
      return ok({
        advanced: false,
        nowMs: currentNowMs,
        electionsFinalized: 0,
        winnerId: '',
      });
    }
    currentNowMs = nowMs;
    let electionsFinalized = 0;
    let lastWinnerId = '';

    if (currentNowMs >= cycleEndsAtMs) {
      const elapsedCycles = Math.floor((currentNowMs - cycleEndsAtMs) / electionCycleMs) + 1;
      lastWinnerId = finalizeActiveElection(cycleEndsAtMs);
      electionsFinalized = elapsedCycles;
      cycleNumber += elapsedCycles;
      cycleEndsAtMs += elapsedCycles * electionCycleMs;
      cycleStartedAtMs = cycleEndsAtMs - electionCycleMs;
      emit();
    }

    return ok({
      advanced: true,
      nowMs: currentNowMs,
      electionsFinalized,
      winnerId: lastWinnerId,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= PLAYER_CITY_LIMITS.maxSubscribers && !subscribers.has(fn)) {
      throw new RangeError(`Subscriber cap reached (${PLAYER_CITY_LIMITS.maxSubscribers})`);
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
    currentNowMs = initialNowMs;
    city = {
      name: initialCityName,
      planet: initialPlanet,
      cityHallId: '',
      x: 0,
      z: 0,
      mayorId: '',
      mayorName: '',
      registered: false,
      zoningEnabled: false,
      specialization: 'none',
    };
    taxes = {
      property: 0,
      sales: 0,
      income: 0,
      travel: 0,
    };
    citizens = new Map();
    candidates = new Set();
    votes = new Map();
    cycleNumber = 1;
    cycleStartedAtMs = initialNowMs;
    cycleEndsAtMs = initialNowMs + electionCycleMs;
    lastElectionResult = null;
    treasury = initialTreasury;
    ledger = [];
    ledgerSeq = 0;
    emit();
    return ok({ reset: true });
  }

  return Object.freeze({
    setCityInfo,
    setTaxRates,
    toggleZoning,
    setSpecialization,
    upsertCitizen,
    removeCitizen,
    nominateCandidate,
    castVote,
    adjustTreasury,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

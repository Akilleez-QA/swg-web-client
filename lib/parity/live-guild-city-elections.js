// Live Player City Mayoral Election, Ballot Tally & Term Governance Tracker runtime.
// Classic SWG Source 3-week player city election cycle with citizen eligibility,
// militia status, one-ballot-per-citizen re-voting, deterministic tie-breaking,
// quorum & city rank upkeep checks, and bounded historical term archive.
//
// Pure browser-safe ES module: zero host APIs, zero DOM globals, injectable clock
// only (default 0), zero non-deterministic RNG, zero prototype pollution surfaces.
//
// Wires existing lib/parity/ exports:
//   - lib/parity/index.js (UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/ui-mediators-wave2.js (GuildRosterModel, SWG_GUILD_PERMISSIONS)

import { UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary } from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { GuildRosterModel, SWG_GUILD_PERMISSIONS } from './ui-mediators-wave2.js';

export const CITY_ELECTION_CYCLE_MS = 21 * 24 * 60 * 60 * 1000;

export const CITY_ELECTION_PHASES = Object.freeze([
  'open',
  'closed',
  'certified',
]);

export const CITY_ELECTION_TIE_BREAK_ORDER = Object.freeze([
  'votes',
  'incumbent',
  'declaredAtMs',
  'candidateId',
]);

export const CITY_RANK_REQUIREMENTS = Object.freeze([
  Object.freeze({ rank: 1, name: 'Outpost', minCitizens: 10, minUpkeepCredits: 5000 }),
  Object.freeze({ rank: 2, name: 'Village', minCitizens: 15, minUpkeepCredits: 10000 }),
  Object.freeze({ rank: 3, name: 'Township', minCitizens: 20, minUpkeepCredits: 25000 }),
  Object.freeze({ rank: 4, name: 'City', minCitizens: 30, minUpkeepCredits: 50000 }),
  Object.freeze({ rank: 5, name: 'Metropolis', minCitizens: 40, minUpkeepCredits: 100000 }),
]);

export const CITY_ELECTION_LIMITS = Object.freeze({
  defaultCycleMs: CITY_ELECTION_CYCLE_MS,
  minCycleMs: 1000,
  maxCycleMs: 365 * 24 * 60 * 60 * 1000,
  defaultCityName: 'Mos Caria',
  defaultPlanet: 'tatooine',
  defaultCityRank: 1,
  minCityRank: 1,
  maxCityRank: 5,
  defaultMinQuorumVotes: 1,
  maxAllowedQuorumVotes: 500,
  defaultQuorumRatio: 0.5,
  defaultMaxCitizens: 256,
  maxAllowedCitizens: 2000,
  defaultMaxCandidates: 64,
  maxAllowedCandidates: 256,
  defaultMaxTermHistory: 24,
  maxAllowedTermHistory: 200,
  maxCredits: 1_000_000_000,
  maxLevel: 90,
  maxNameLength: 48,
  maxTitleLength: 48,
  maxProfessionLength: 32,
  maxManifestoLength: 240,
  maxCityNameLength: 48,
  maxPlanetLength: 24,
  maxSubscribers: 64,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const GUILD_ROSTER_REGISTERED = UI_MEDIATOR_MODEL_NAMES.includes('GuildRosterModel');
const DEFAULT_CITIZEN_BIT = SWG_GUILD_PERMISSIONS.MAIL;
const MILITIA_BIT = SWG_GUILD_PERMISSIONS.WAR;
const CANDIDATE_BIT = SWG_GUILD_PERMISSIONS.ACCEPT;
const MAYOR_BIT = SWG_GUILD_PERMISSIONS.RANK;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenToken(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value.trim().toLowerCase());
}

function isSafeKey(value) {
  return (
    typeof value === 'string' &&
    SAFE_KEY_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value.toLowerCase())
  );
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampFinite(value, min, max, fallback) {
  if (!isFiniteNumber(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, min, max, fallback) {
  if (!isFiniteNumber(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function sanitizeText(input, maxLength = 64) {
  if (input === null || input === undefined) return '';
  let raw = '';
  if (typeof input === 'string') {
    raw = input;
  } else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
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
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function getRankSpec(rank) {
  const safeRank = clampInt(
    rank,
    CITY_ELECTION_LIMITS.minCityRank,
    CITY_ELECTION_LIMITS.maxCityRank,
    CITY_ELECTION_LIMITS.defaultCityRank,
  );
  return CITY_RANK_REQUIREMENTS[safeRank - 1] ?? CITY_RANK_REQUIREMENTS[0];
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const child = value[keys[i]];
    if (child !== null && typeof child === 'object' && !Object.isFrozen(child)) {
      deepFreeze(child);
    }
  }
  return value;
}

function ok(extra = {}) {
  return deepFreeze({ ok: true, ...extra });
}

function fail(code, error) {
  return deepFreeze({ ok: false, code, error });
}

function compareStandings(a, b) {
  if (b.votes !== a.votes) return b.votes - a.votes;
  if (b.isIncumbent !== a.isIncumbent) return b.isIncumbent ? 1 : -1;
  if (a.declaredAtMs !== b.declaredAtMs) return a.declaredAtMs - b.declaredAtMs;
  return compareAscii(a.candidateId, b.candidateId);
}

function detectTieBreakReason(sortedCandidates) {
  if (sortedCandidates.length < 2) return 'none';
  const top = sortedCandidates[0];
  const runnerUp = sortedCandidates[1];
  if (top.votes !== runnerUp.votes) return 'none';
  if (top.isIncumbent !== runnerUp.isIncumbent) return 'incumbent';
  if (top.declaredAtMs !== runnerUp.declaredAtMs) return 'earliest_declaration';
  return 'alphabetical';
}

export function createGuildCityElectionsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = isFiniteNumber(options.initialNowMs) ? options.initialNowMs : 0;

  const cityName =
    sanitizeText(options.cityName ?? CITY_ELECTION_LIMITS.defaultCityName, CITY_ELECTION_LIMITS.maxCityNameLength) ||
    CITY_ELECTION_LIMITS.defaultCityName;
  const planet =
    sanitizeText(options.planet ?? CITY_ELECTION_LIMITS.defaultPlanet, CITY_ELECTION_LIMITS.maxPlanetLength).toLowerCase() ||
    CITY_ELECTION_LIMITS.defaultPlanet;

  const maxCitizens = clampInt(
    options.maxCitizens,
    1,
    CITY_ELECTION_LIMITS.maxAllowedCitizens,
    CITY_ELECTION_LIMITS.defaultMaxCitizens,
  );
  const maxCandidates = clampInt(
    options.maxCandidates,
    1,
    CITY_ELECTION_LIMITS.maxAllowedCandidates,
    CITY_ELECTION_LIMITS.defaultMaxCandidates,
  );
  const maxTermHistory = clampInt(
    options.maxTermHistory,
    1,
    CITY_ELECTION_LIMITS.maxAllowedTermHistory,
    CITY_ELECTION_LIMITS.defaultMaxTermHistory,
  );
  const maxSubscribers = clampInt(
    options.maxSubscribers,
    1,
    256,
    CITY_ELECTION_LIMITS.maxSubscribers,
  );

  const initialCycleDurationMs = clampFinite(
    options.cycleDurationMs,
    CITY_ELECTION_LIMITS.minCycleMs,
    CITY_ELECTION_LIMITS.maxCycleMs,
    CITY_ELECTION_LIMITS.defaultCycleMs,
  );
  const initialCityRank = clampInt(
    options.cityRank,
    CITY_ELECTION_LIMITS.minCityRank,
    CITY_ELECTION_LIMITS.maxCityRank,
    CITY_ELECTION_LIMITS.defaultCityRank,
  );
  const initialRankSpec = getRankSpec(initialCityRank);
  const initialMinCitizens = clampInt(
    options.minCitizensForRank,
    0,
    CITY_ELECTION_LIMITS.maxAllowedCitizens,
    initialRankSpec.minCitizens,
  );
  const initialMinUpkeepCredits = clampFinite(
    options.minUpkeepCredits,
    0,
    CITY_ELECTION_LIMITS.maxCredits,
    initialRankSpec.minUpkeepCredits,
  );
  const initialTreasuryCredits = clampFinite(
    options.treasuryCredits,
    0,
    CITY_ELECTION_LIMITS.maxCredits,
    initialRankSpec.minUpkeepCredits,
  );
  const initialMinQuorumVotes = clampInt(
    options.minQuorumVotes,
    1,
    CITY_ELECTION_LIMITS.maxAllowedQuorumVotes,
    CITY_ELECTION_LIMITS.defaultMinQuorumVotes,
  );
  const initialQuorumRatio = clampFinite(
    options.quorumRatio,
    0,
    1,
    CITY_ELECTION_LIMITS.defaultQuorumRatio,
  );
  const initialIncumbentId = isSafeKey(options.incumbentId) ? options.incumbentId : null;

  const initialCitizens = Array.isArray(options.initialCitizens) ? options.initialCitizens : [];
  const initialCandidates = Array.isArray(options.initialCandidates) ? options.initialCandidates : [];
  const initialTermHistory = Array.isArray(options.initialTermHistory) ? options.initialTermHistory : [];

  const listeners = new Set();

  let currentNowMs = initialNowMs;
  let cycleDurationMs = initialCycleDurationMs;
  let cycleStartedAtMs = initialNowMs;
  let cycleEndsAtMs = initialNowMs + initialCycleDurationMs;
  let phase = 'open';
  let termNumber = 1;
  let incumbentId = initialIncumbentId;

  let cityRank = initialCityRank;
  let minCitizens = initialMinCitizens;
  let minUpkeepCredits = initialMinUpkeepCredits;
  let treasuryCredits = initialTreasuryCredits;
  let minQuorumVotes = initialMinQuorumVotes;
  let quorumRatio = initialQuorumRatio;

  let electionResult = null;
  let lastCertifiedTerm = null;
  let roster = new GuildRosterModel({ maxMembers: maxCitizens, maxRank: CITY_ELECTION_LIMITS.maxCityRank });
  const citizens = new Map();
  const candidates = new Map();
  const ballots = new Map();
  const termHistory = [];

  function readNow() {
    if (clockFn) {
      const sample = clockFn();
      if (isFiniteNumber(sample) && sample >= currentNowMs) {
        currentNowMs = sample;
      }
    }
    return currentNowMs;
  }

  function computePermissionBits(citizenId, citizen) {
    let bits = citizen.eligible ? DEFAULT_CITIZEN_BIT : SWG_GUILD_PERMISSIONS.NONE;
    if (citizen.militia) bits |= MILITIA_BIT;
    if (candidates.has(citizenId)) bits |= CANDIDATE_BIT;
    if (incumbentId === citizenId) bits |= MAYOR_BIT;
    return bits;
  }

  function syncRosterMember(citizenId) {
    const citizen = citizens.get(citizenId);
    if (!citizen) {
      roster.removeMember(citizenId);
      return null;
    }
    const isMayor = incumbentId === citizenId;
    const isMilitia = citizen.militia;
    const derivedTitle =
      citizen.title ||
      (isMayor ? 'Mayor' : isMilitia ? 'City Militia' : citizen.eligible ? 'Citizen' : 'Resident');
    return roster.upsertMember({
      key: citizenId,
      name: citizen.name,
      title: derivedTitle,
      profession: citizen.profession,
      rank: isMayor ? 5 : isMilitia ? 3 : citizen.eligible ? 1 : 0,
      permissions: computePermissionBits(citizenId, citizen),
      online: citizen.online,
      level: citizen.level,
      lastSeenMs: citizen.updatedAtMs,
    });
  }

  function syncAllRosterMembers() {
    for (const citizenId of citizens.keys()) {
      syncRosterMember(citizenId);
    }
  }

  function countEligibleCitizens() {
    let count = 0;
    for (const citizen of citizens.values()) {
      if (citizen.eligible) count += 1;
    }
    return count;
  }

  function countMilitiaCitizens() {
    let count = 0;
    for (const citizen of citizens.values()) {
      if (citizen.militia) count += 1;
    }
    return count;
  }

  function computeTally() {
    const counts = new Map();
    for (const candidateId of candidates.keys()) {
      counts.set(candidateId, 0);
    }
    for (const ballot of ballots.values()) {
      if (counts.has(ballot.candidateId)) {
        counts.set(ballot.candidateId, counts.get(ballot.candidateId) + 1);
      }
    }
    const totalBallots = ballots.size;
    const standings = [];
    for (const cand of candidates.values()) {
      const citizen = citizens.get(cand.candidateId);
      const votes = counts.get(cand.candidateId) ?? 0;
      standings.push({
        candidateId: cand.candidateId,
        name: citizen ? citizen.name : cand.name,
        manifesto: cand.manifesto,
        isIncumbent: cand.candidateId === incumbentId,
        declaredAtMs: cand.declaredAtMs,
        votes,
        voteShare: totalBallots > 0 ? votes / totalBallots : 0,
      });
    }
    standings.sort(compareStandings);
    const ranked = standings.map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    }));
    const tieBreakReason = detectTieBreakReason(ranked);
    return { ranked, totalBallots, tieBreakReason };
  }

  function computeQuorum(totalBallots) {
    const eligibleCitizens = countEligibleCitizens();
    const requiredQuorum =
      eligibleCitizens > 0
        ? Math.min(eligibleCitizens, Math.max(minQuorumVotes, Math.ceil(eligibleCitizens * quorumRatio)))
        : minQuorumVotes;
    const turnoutRatio = eligibleCitizens > 0 ? totalBallots / eligibleCitizens : 0;
    const met = eligibleCitizens > 0 && totalBallots >= requiredQuorum;
    return {
      eligibleCitizens,
      totalBallots,
      requiredQuorum,
      quorumRatio,
      minQuorumVotes,
      turnoutRatio,
      met,
    };
  }

  function computeUpkeep() {
    const rankSpec = getRankSpec(cityRank);
    const totalCitizens = citizens.size;
    const eligibleCitizens = countEligibleCitizens();
    const militiaCount = countMilitiaCitizens();
    const citizensMet = totalCitizens >= minCitizens;
    const upkeepMet = treasuryCredits >= minUpkeepCredits;
    const allMet = citizensMet && upkeepMet;
    return {
      cityRank,
      rankName: rankSpec.name,
      totalCitizens,
      eligibleCitizens,
      militiaCount,
      minCitizens,
      citizensMet,
      treasuryCredits,
      minUpkeepCredits,
      upkeepMet,
      allMet,
      demotionRisk: !allMet,
    };
  }

  function projectCitizen(citizenId) {
    const citizen = citizens.get(citizenId);
    if (!citizen) return null;
    const ballot = ballots.get(citizenId) ?? null;
    const rosterEntry = roster.getMember(citizenId);
    return {
      citizenId,
      name: citizen.name,
      title: citizen.title,
      profession: citizen.profession,
      level: citizen.level,
      online: citizen.online,
      eligible: citizen.eligible,
      militia: citizen.militia,
      isCandidate: candidates.has(citizenId),
      isIncumbent: incumbentId === citizenId,
      hasVoted: ballot !== null,
      votedCandidateId: ballot ? ballot.candidateId : null,
      permissions: rosterEntry ? rosterEntry.permissions : computePermissionBits(citizenId, citizen),
      registeredAtMs: citizen.registeredAtMs,
      updatedAtMs: citizen.updatedAtMs,
    };
  }

  function buildSnapshot(explicitNowMs) {
    const evalNowMs =
      isFiniteNumber(explicitNowMs) && explicitNowMs >= currentNowMs
        ? explicitNowMs
        : currentNowMs;
    const { ranked, totalBallots, tieBreakReason } = computeTally();
    const quorum = computeQuorum(totalBallots);
    const upkeep = computeUpkeep();
    const remainingMs = phase === 'open' ? Math.max(0, cycleEndsAtMs - evalNowMs) : 0;
    const elapsedMs = Math.max(0, evalNowMs - cycleStartedAtMs);
    const progressRatio =
      cycleDurationMs > 0 ? Math.max(0, Math.min(1, elapsedMs / cycleDurationMs)) : 1;

    const citizenList = [...citizens.keys()]
      .sort(compareAscii)
      .map((id) => projectCitizen(id))
      .filter(Boolean);

    const ballotList = [...ballots.values()]
      .sort((a, b) => compareAscii(a.voterId, b.voterId))
      .map((b) => ({
        voterId: b.voterId,
        candidateId: b.candidateId,
        castAtMs: b.castAtMs,
        updatedAtMs: b.updatedAtMs,
      }));

    const coverage = getParityCoverageSummary();

    return deepFreeze({
      cityName,
      planet,
      phase,
      termNumber,
      incumbentId,
      tieBreakOrder: [...CITY_ELECTION_TIE_BREAK_ORDER],
      cycle: {
        nowMs: evalNowMs,
        startedAtMs: cycleStartedAtMs,
        endsAtMs: cycleEndsAtMs,
        durationMs: cycleDurationMs,
        elapsedMs,
        remainingMs,
        progressRatio,
        expired: phase === 'open' && evalNowMs >= cycleEndsAtMs,
      },
      quorum,
      upkeep,
      citizens: citizenList,
      candidates: ranked,
      ballots: ballotList,
      tieBreakReason,
      electionResult: electionResult ? structuredClone(electionResult) : null,
      lastCertifiedTerm: lastCertifiedTerm ? structuredClone(lastCertifiedTerm) : null,
      termHistory: termHistory.map((entry) => structuredClone(entry)),
      stats: {
        totalCitizens: citizens.size,
        eligibleCitizens: quorum.eligibleCitizens,
        militiaCount: upkeep.militiaCount,
        candidateCount: ranked.length,
        totalBallots,
        termHistoryCount: termHistory.length,
        rosterCount: roster.query().length,
      },
      parity: {
        wiredModules: [
          'lib/parity/index.js',
          'lib/parity/ui-mediators.js',
          'lib/parity/ui-mediators-wave2.js',
        ],
        guildRosterModelRegistered: GUILD_ROSTER_REGISTERED,
        uiMediatorModels: coverage.uiMediatorModels,
        wireMessages: coverage.wireMessages,
        controllerCodecs: coverage.controllerCodecs,
      },
    });
  }

  function emit() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants stay intact.
      }
    }
  }

  function performClose(reason, closedAtMs) {
    const { ranked, totalBallots, tieBreakReason } = computeTally();
    const quorum = computeQuorum(totalBallots);
    const upkeep = computeUpkeep();
    const topCandidate = ranked.length > 0 ? ranked[0] : null;
    const winner = quorum.met && topCandidate ? topCandidate : null;

    phase = 'closed';
    electionResult = {
      termNumber,
      reason,
      closedAtMs,
      winnerId: winner ? winner.candidateId : null,
      winnerName: winner ? winner.name : null,
      winnerVotes: winner ? winner.votes : 0,
      tieBreakReason: winner ? tieBreakReason : 'none',
      totalBallots,
      candidateCount: ranked.length,
      quorumMet: quorum.met,
      requiredQuorum: quorum.requiredQuorum,
      eligibleCitizens: quorum.eligibleCitizens,
      upkeepMet: upkeep.allMet,
      standings: ranked.map((c) => ({ ...c })),
    };

    return electionResult;
  }

  function archiveTerm(entry) {
    termHistory.unshift(entry);
    while (termHistory.length > maxTermHistory) {
      termHistory.pop();
    }
    lastCertifiedTerm = entry;
  }

  function seedInitialState() {
    for (let i = 0; i < initialCitizens.length; i += 1) {
      const item = initialCitizens[i];
      if (!isPlainObject(item) || !isSafeKey(item.citizenId)) continue;
      if (!citizens.has(item.citizenId) && citizens.size >= maxCitizens) break;
      const name =
        sanitizeText(item.name ?? item.citizenId, CITY_ELECTION_LIMITS.maxNameLength) ||
        item.citizenId;
      const citizen = {
        citizenId: item.citizenId,
        name,
        title: sanitizeText(item.title ?? '', CITY_ELECTION_LIMITS.maxTitleLength),
        profession: sanitizeText(item.profession ?? '', CITY_ELECTION_LIMITS.maxProfessionLength),
        level: clampInt(item.level, 1, CITY_ELECTION_LIMITS.maxLevel, 1),
        online: item.online !== undefined ? Boolean(item.online) : true,
        eligible: item.eligible !== undefined ? Boolean(item.eligible) : true,
        militia: Boolean(item.militia),
        registeredAtMs: initialNowMs,
        updatedAtMs: initialNowMs,
      };
      citizens.set(item.citizenId, citizen);
      syncRosterMember(item.citizenId);
    }

    for (let i = 0; i < initialCandidates.length; i += 1) {
      const item = initialCandidates[i];
      if (!isPlainObject(item) || !isSafeKey(item.citizenId)) continue;
      const citizen = citizens.get(item.citizenId);
      if (!citizen || !citizen.eligible) continue;
      if (candidates.has(item.citizenId) || candidates.size >= maxCandidates) continue;
      const declaredAtMs = isFiniteNumber(item.declaredAtMs) ? item.declaredAtMs : initialNowMs;
      candidates.set(item.citizenId, {
        candidateId: item.citizenId,
        name: citizen.name,
        manifesto: sanitizeText(item.manifesto ?? '', CITY_ELECTION_LIMITS.maxManifestoLength),
        declaredAtMs,
      });
      syncRosterMember(item.citizenId);
    }

    const seededTerms = [];
    for (let i = 0; i < initialTermHistory.length; i += 1) {
      const item = initialTermHistory[i];
      if (!isPlainObject(item)) continue;
      if (item.mayorId !== null && item.mayorId !== undefined && !isSafeKey(item.mayorId)) continue;
      const termNum = clampInt(item.termNumber, 1, 1_000_000, seededTerms.length + 1);
      const entry = {
        termNumber: termNum,
        outcome: sanitizeText(item.outcome ?? 'certified', 32) || 'certified',
        mayorId: item.mayorId ?? null,
        mayorName: sanitizeText(item.mayorName ?? item.mayorId ?? 'Vacant', CITY_ELECTION_LIMITS.maxNameLength),
        votes: clampInt(item.votes, 0, CITY_ELECTION_LIMITS.maxAllowedCitizens, 0),
        totalBallots: clampInt(item.totalBallots, 0, CITY_ELECTION_LIMITS.maxAllowedCitizens, 0),
        quorumMet: Boolean(item.quorumMet),
        requiredQuorum: clampInt(item.requiredQuorum, 1, CITY_ELECTION_LIMITS.maxAllowedCitizens, 1),
        tieBreakReason: sanitizeText(item.tieBreakReason ?? 'none', 32) || 'none',
        cityRank: clampInt(item.cityRank, CITY_ELECTION_LIMITS.minCityRank, CITY_ELECTION_LIMITS.maxCityRank, cityRank),
        upkeepMet: item.upkeepMet !== undefined ? Boolean(item.upkeepMet) : true,
        certifiedAtMs: isFiniteNumber(item.certifiedAtMs) ? item.certifiedAtMs : initialNowMs,
      };
      seededTerms.push(entry);
      if (termNum >= termNumber) termNumber = termNum + 1;
    }
    seededTerms.sort((a, b) => (b.termNumber - a.termNumber) || (b.certifiedAtMs - a.certifiedAtMs));
    for (let i = 0; i < seededTerms.length && termHistory.length < maxTermHistory; i += 1) {
      termHistory.push(seededTerms[i]);
    }
    if (termHistory.length > 0) {
      lastCertifiedTerm = termHistory[0];
    }
  }

  seedInitialState();

  function registerCitizen(citizenId, details = {}) {
    if (!isSafeKey(citizenId)) {
      return fail('invalid_citizen_id', 'Citizen ID must be a safe key without forbidden prototype names.');
    }
    if (details !== undefined && !isPlainObject(details)) {
      return fail('invalid_details', 'Citizen details must be a plain object.');
    }
    const d = isPlainObject(details) ? details : {};
    if (d.level !== undefined && !isFiniteNumber(d.level)) {
      return fail('invalid_level', 'Citizen level must be a finite number.');
    }
    if (d.name !== undefined && isForbiddenToken(d.name)) {
      return fail('invalid_name', 'Citizen name cannot use a forbidden prototype token.');
    }

    const existing = citizens.get(citizenId);
    if (!existing && citizens.size >= maxCitizens) {
      return fail('citizen_cap_reached', `City citizen cap (${maxCitizens}) reached.`);
    }

    const now = readNow();
    const rawName = d.name !== undefined ? d.name : existing ? existing.name : citizenId;
    const name =
      sanitizeText(rawName, CITY_ELECTION_LIMITS.maxNameLength) ||
      (existing ? existing.name : citizenId);
    const eligible = d.eligible !== undefined ? Boolean(d.eligible) : existing ? existing.eligible : true;
    if (
      !eligible
      && existing
      && (existing.eligible || ballots.has(citizenId) || candidates.has(citizenId))
      && phase !== 'open'
    ) {
      return fail(
        'election_not_open',
        `Cannot revoke citizen eligibility while election phase is "${phase}".`,
      );
    }
    const militia = d.militia !== undefined ? Boolean(d.militia) : existing ? existing.militia : false;
    const online = d.online !== undefined ? Boolean(d.online) : existing ? existing.online : true;
    const level =
      d.level !== undefined
        ? clampInt(d.level, 1, CITY_ELECTION_LIMITS.maxLevel, 1)
        : existing
          ? existing.level
          : 1;
    const profession =
      d.profession !== undefined
        ? sanitizeText(d.profession, CITY_ELECTION_LIMITS.maxProfessionLength)
        : existing
          ? existing.profession
          : '';
    const title =
      d.title !== undefined
        ? sanitizeText(d.title, CITY_ELECTION_LIMITS.maxTitleLength)
        : existing
          ? existing.title
          : '';

    const record = {
      citizenId,
      name,
      title,
      profession,
      level,
      online,
      eligible,
      militia,
      registeredAtMs: existing ? existing.registeredAtMs : now,
      updatedAtMs: now,
    };
    citizens.set(citizenId, record);

    let ballotRemoved = false;
    let candidateWithdrawn = false;
    if (!eligible) {
      ballotRemoved = ballots.delete(citizenId);
      if (candidates.delete(citizenId)) {
        candidateWithdrawn = true;
        for (const [voterId, ballot] of ballots.entries()) {
          if (ballot.candidateId === citizenId) {
            ballots.delete(voterId);
          }
        }
      }
    } else if (candidates.has(citizenId)) {
      const cand = candidates.get(citizenId);
      cand.name = name;
    }

    syncRosterMember(citizenId);
    emit();
    return ok({
      citizen: deepFreeze(projectCitizen(citizenId)),
      updated: Boolean(existing),
      ballotRemoved,
      candidateWithdrawn,
    });
  }

  function unregisterCitizen(citizenId) {
    if (!isSafeKey(citizenId)) {
      return fail('invalid_citizen_id', 'Citizen ID must be a safe key.');
    }
    if (phase !== 'open') {
      return fail('election_not_open', `Cannot unregister citizen while election phase is "${phase}".`);
    }
    if (!citizens.has(citizenId)) {
      return fail('unknown_citizen', 'Citizen is not registered in this city.');
    }

    citizens.delete(citizenId);
    roster.removeMember(citizenId);

    const ballotRemoved = ballots.delete(citizenId);
    let candidateWithdrawn = false;
    if (candidates.delete(citizenId)) {
      candidateWithdrawn = true;
      for (const [voterId, ballot] of ballots.entries()) {
        if (ballot.candidateId === citizenId) {
          ballots.delete(voterId);
        }
      }
    }
    if (incumbentId === citizenId) {
      incumbentId = null;
    }

    emit();
    return ok({ citizenId, ballotRemoved, candidateWithdrawn });
  }

  function declareCandidate(citizenId, details = {}) {
    if (!isSafeKey(citizenId)) {
      return fail('invalid_citizen_id', 'Candidate citizen ID must be a safe key.');
    }
    if (phase !== 'open') {
      return fail('election_not_open', `Cannot declare candidate while election phase is "${phase}".`);
    }
    const citizen = citizens.get(citizenId);
    if (!citizen) {
      return fail('unknown_citizen', 'Only registered city citizens may declare candidacy.');
    }
    if (!citizen.eligible) {
      return fail('ineligible_citizen', 'Ineligible residents cannot declare candidacy.');
    }
    if (candidates.has(citizenId)) {
      return fail('already_candidate', 'Citizen has already declared candidacy for this term.');
    }
    if (candidates.size >= maxCandidates) {
      return fail('candidate_cap_reached', `Candidate cap (${maxCandidates}) reached.`);
    }
    if (details !== undefined && !isPlainObject(details)) {
      return fail('invalid_details', 'Candidate details must be a plain object.');
    }
    const d = isPlainObject(details) ? details : {};
    const manifesto = sanitizeText(d.manifesto ?? d.platform ?? '', CITY_ELECTION_LIMITS.maxManifestoLength);

    const now = readNow();
    const record = {
      candidateId: citizenId,
      name: citizen.name,
      manifesto,
      declaredAtMs: now,
    };
    candidates.set(citizenId, record);
    syncRosterMember(citizenId);
    emit();
    return ok({
      candidate: deepFreeze({
        candidateId: record.candidateId,
        name: record.name,
        manifesto: record.manifesto,
        isIncumbent: record.candidateId === incumbentId,
        declaredAtMs: record.declaredAtMs,
        votes: 0,
      }),
    });
  }

  function withdrawCandidate(citizenId) {
    if (!isSafeKey(citizenId)) {
      return fail('invalid_citizen_id', 'Candidate citizen ID must be a safe key.');
    }
    if (phase !== 'open') {
      return fail('election_not_open', `Cannot withdraw candidate while election phase is "${phase}".`);
    }
    if (!candidates.has(citizenId)) {
      return fail('unknown_candidate', 'Citizen is not an active candidate.');
    }

    candidates.delete(citizenId);
    let removedBallots = 0;
    for (const [voterId, ballot] of ballots.entries()) {
      if (ballot.candidateId === citizenId) {
        ballots.delete(voterId);
        removedBallots += 1;
      }
    }
    syncRosterMember(citizenId);
    emit();
    return ok({ citizenId, removedBallots });
  }

  function castBallot(voterId, candidateId) {
    if (!isSafeKey(voterId)) {
      return fail('invalid_voter_id', 'Voter ID must be a safe key.');
    }
    if (!isSafeKey(candidateId)) {
      return fail('invalid_candidate_id', 'Candidate ID must be a safe key.');
    }
    if (phase !== 'open') {
      return fail('election_not_open', `Cannot cast ballot while election phase is "${phase}".`);
    }
    const voter = citizens.get(voterId);
    if (!voter) {
      return fail('unknown_voter', 'Only registered city citizens may vote.');
    }
    if (!voter.eligible) {
      return fail('ineligible_voter', 'Citizen is not eligible to vote.');
    }
    if (!candidates.has(candidateId)) {
      return fail('unknown_candidate', 'Candidate is not on the ballot.');
    }

    const now = readNow();
    const existing = ballots.get(voterId) ?? null;
    const previousCandidateId = existing ? existing.candidateId : null;
    const revote = existing !== null;

    ballots.set(voterId, {
      voterId,
      candidateId,
      castAtMs: existing ? existing.castAtMs : now,
      updatedAtMs: now,
    });

    emit();
    return ok({
      voterId,
      candidateId,
      previousCandidateId,
      revote,
      totalBallots: ballots.size,
    });
  }

  function closeElection(closeOpts = {}) {
    if (phase !== 'open') {
      return fail('election_not_open', `Election is already ${phase}.`);
    }
    const optsObj = isPlainObject(closeOpts) ? closeOpts : {};
    const reason = sanitizeText(optsObj.reason ?? 'manual', 32) || 'manual';
    const now = readNow();
    const result = performClose(reason, now);
    emit();
    return ok({ result: deepFreeze(structuredClone(result)) });
  }

  function certifyWinner(certOpts = {}) {
    if (phase !== 'closed' || !electionResult) {
      return fail('election_not_closed', 'Election must be closed before certifying a winner.');
    }
    const optsObj = isPlainObject(certOpts) ? certOpts : {};
    const allowNoQuorum = Boolean(optsObj.allowNoQuorum);
    const requireRankUpkeep = Boolean(optsObj.requireRankUpkeep);
    const upkeep = computeUpkeep();

    if (electionResult.candidateCount === 0 && !allowNoQuorum) {
      return fail('no_candidates', 'No candidates stood for election.');
    }
    if (!electionResult.quorumMet && !allowNoQuorum) {
      return fail(
        'quorum_not_met',
        `Quorum not met (${electionResult.totalBallots}/${electionResult.requiredQuorum} ballots).`,
      );
    }
    if (requireRankUpkeep && !upkeep.allMet) {
      return fail(
        'upkeep_not_met',
        `City rank upkeep requirements are not met (${upkeep.totalCitizens}/${upkeep.minCitizens} citizens, ${upkeep.treasuryCredits}/${upkeep.minUpkeepCredits} credits).`,
      );
    }

    if (electionResult.quorumMet) {
      const winnerCitizen = electionResult.winnerId ? citizens.get(electionResult.winnerId) : null;
      if (!winnerCitizen || !winnerCitizen.eligible) {
        return fail('ineligible_winner', 'Elected winner is no longer an eligible registered citizen.');
      }
    }

    const now = readNow();
    const certifiedWinnerId = electionResult.quorumMet ? electionResult.winnerId : incumbentId;
    const certifiedWinnerCitizen = certifiedWinnerId ? citizens.get(certifiedWinnerId) : null;
    const certifiedWinnerName = electionResult.quorumMet
      ? electionResult.winnerName
      : certifiedWinnerCitizen
        ? certifiedWinnerCitizen.name
        : certifiedWinnerId ?? 'Vacant';

    const termEntry = {
      termNumber,
      outcome: electionResult.quorumMet ? 'certified' : 'no_quorum',
      mayorId: certifiedWinnerId ?? null,
      mayorName: certifiedWinnerName ?? 'Vacant',
      votes: electionResult.quorumMet ? electionResult.winnerVotes : 0,
      totalBallots: electionResult.totalBallots,
      quorumMet: electionResult.quorumMet,
      requiredQuorum: electionResult.requiredQuorum,
      tieBreakReason: electionResult.tieBreakReason,
      cityRank: upkeep.cityRank,
      upkeepMet: upkeep.allMet,
      certifiedAtMs: now,
    };

    archiveTerm(termEntry);

    if (electionResult.quorumMet) {
      incumbentId = electionResult.winnerId;
    }

    candidates.clear();
    ballots.clear();
    electionResult = null;
    termNumber += 1;
    cycleStartedAtMs = now;
    cycleEndsAtMs = now + cycleDurationMs;
    phase = 'open';
    syncAllRosterMembers();

    emit();
    return ok({
      term: deepFreeze(structuredClone(termEntry)),
      incumbentId,
      nextTermNumber: termNumber,
      nextCycleEndsAtMs: cycleEndsAtMs,
    });
  }

  function setCityRankRequirements(next = {}) {
    if (!isPlainObject(next)) {
      return fail('invalid_requirements', 'City rank requirements must be a plain object.');
    }

    if (next.cityRank !== undefined) {
      if (!isFiniteNumber(next.cityRank)) {
        return fail('invalid_city_rank', 'cityRank must be a finite number.');
      }
      const rankInt = Math.trunc(next.cityRank);
      if (rankInt < CITY_ELECTION_LIMITS.minCityRank || rankInt > CITY_ELECTION_LIMITS.maxCityRank) {
        return fail(
          'invalid_city_rank',
          `cityRank must be between ${CITY_ELECTION_LIMITS.minCityRank} and ${CITY_ELECTION_LIMITS.maxCityRank}.`,
        );
      }
      cityRank = rankInt;
      const spec = getRankSpec(cityRank);
      if (next.minCitizens === undefined) minCitizens = spec.minCitizens;
      if (next.minUpkeepCredits === undefined) minUpkeepCredits = spec.minUpkeepCredits;
    }

    if (next.minCitizens !== undefined) {
      if (!isFiniteNumber(next.minCitizens) || next.minCitizens < 0) {
        return fail('invalid_min_citizens', 'minCitizens must be a non-negative finite number.');
      }
      minCitizens = clampInt(next.minCitizens, 0, CITY_ELECTION_LIMITS.maxAllowedCitizens, minCitizens);
    }

    if (next.minUpkeepCredits !== undefined) {
      if (!isFiniteNumber(next.minUpkeepCredits) || next.minUpkeepCredits < 0) {
        return fail('invalid_min_upkeep', 'minUpkeepCredits must be a non-negative finite number.');
      }
      minUpkeepCredits = clampFinite(next.minUpkeepCredits, 0, CITY_ELECTION_LIMITS.maxCredits, minUpkeepCredits);
    }

    if (next.treasuryCredits !== undefined) {
      if (!isFiniteNumber(next.treasuryCredits) || next.treasuryCredits < 0) {
        return fail('invalid_treasury', 'treasuryCredits must be a non-negative finite number.');
      }
      treasuryCredits = clampFinite(next.treasuryCredits, 0, CITY_ELECTION_LIMITS.maxCredits, treasuryCredits);
    }

    if (next.minQuorumVotes !== undefined) {
      if (!isFiniteNumber(next.minQuorumVotes) || next.minQuorumVotes < 1) {
        return fail('invalid_min_quorum', 'minQuorumVotes must be a finite number >= 1.');
      }
      minQuorumVotes = clampInt(
        next.minQuorumVotes,
        1,
        CITY_ELECTION_LIMITS.maxAllowedQuorumVotes,
        minQuorumVotes,
      );
    }

    if (next.quorumRatio !== undefined) {
      if (!isFiniteNumber(next.quorumRatio) || next.quorumRatio < 0 || next.quorumRatio > 1) {
        return fail('invalid_quorum_ratio', 'quorumRatio must be a finite number between 0 and 1.');
      }
      quorumRatio = next.quorumRatio;
    }

    if (next.cycleDurationMs !== undefined) {
      if (!isFiniteNumber(next.cycleDurationMs) || next.cycleDurationMs < CITY_ELECTION_LIMITS.minCycleMs) {
        return fail(
          'invalid_cycle_duration',
          `cycleDurationMs must be a finite number >= ${CITY_ELECTION_LIMITS.minCycleMs}.`,
        );
      }
      cycleDurationMs = clampFinite(
        next.cycleDurationMs,
        CITY_ELECTION_LIMITS.minCycleMs,
        CITY_ELECTION_LIMITS.maxCycleMs,
        cycleDurationMs,
      );
      if (phase === 'open') {
        cycleEndsAtMs = Math.max(currentNowMs, cycleStartedAtMs + cycleDurationMs);
      }
    }

    emit();
    return ok({
      upkeep: deepFreeze(computeUpkeep()),
      quorum: deepFreeze(computeQuorum(ballots.size)),
      cycleDurationMs,
      cycleEndsAtMs,
    });
  }

  function tick(nowMs) {
    if (!isFiniteNumber(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite number.');
    }
    if (nowMs > currentNowMs) {
      currentNowMs = nowMs;
    }
    let autoClosed = false;
    if (phase === 'open' && currentNowMs >= cycleEndsAtMs) {
      performClose('cycle_elapsed', currentNowMs);
      autoClosed = true;
      emit();
    }
    const remainingMs = phase === 'open' ? Math.max(0, cycleEndsAtMs - currentNowMs) : 0;
    return ok({
      nowMs: currentNowMs,
      remainingMs,
      autoClosed,
      phase,
    });
  }

  function getSnapshot(nowMs) {
    if (nowMs !== undefined && !isFiniteNumber(nowMs)) {
      return buildSnapshot(currentNowMs);
    }
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) {
      throw new RangeError(`Maximum subscriber count (${maxSubscribers}) exceeded`);
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    currentNowMs = initialNowMs;
    cycleDurationMs = initialCycleDurationMs;
    cycleStartedAtMs = initialNowMs;
    cycleEndsAtMs = initialNowMs + initialCycleDurationMs;
    phase = 'open';
    termNumber = 1;
    incumbentId = initialIncumbentId;

    cityRank = initialCityRank;
    minCitizens = initialMinCitizens;
    minUpkeepCredits = initialMinUpkeepCredits;
    treasuryCredits = initialTreasuryCredits;
    minQuorumVotes = initialMinQuorumVotes;
    quorumRatio = initialQuorumRatio;

    electionResult = null;
    lastCertifiedTerm = null;
    citizens.clear();
    candidates.clear();
    ballots.clear();
    termHistory.length = 0;
    roster = new GuildRosterModel({ maxMembers: maxCitizens, maxRank: CITY_ELECTION_LIMITS.maxCityRank });
    seedInitialState();
    emit();
    return ok({ nowMs: currentNowMs, phase, termNumber });
  }

  return Object.freeze({
    registerCitizen,
    unregisterCitizen,
    declareCandidate,
    withdrawCandidate,
    castBallot,
    closeElection,
    certifyWinner,
    setCityRankRequirements,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

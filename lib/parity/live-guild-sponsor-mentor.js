// Live Guild Sponsorship, Mentor/Apprentice Pairings & MOTD History runtime.
// Pure, zero-host-path ESM (browser/runtime-safe, zero host APIs, zero DOM globals).
//
// Reuses existing lib/parity/ exports:
//   - lib/parity/ui-mediators-wave2.js (GuildRosterModel, SWG_GUILD_PERMISSIONS)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)

import { UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary } from './index.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { GuildRosterModel, SWG_GUILD_PERMISSIONS } from './ui-mediators-wave2.js';

export const GUILD_SPONSOR_MENTOR_LIMITS = Object.freeze({
  defaultQuorumVotes: 2,
  minQuorumVotes: 1,
  maxQuorumVotes: 50,
  defaultApplicationTtlMs: 7 * 24 * 60 * 60 * 1000,
  minApplicationTtlMs: 1000,
  defaultXpBonusMultiplier: 1.25,
  minXpBonusMultiplier: 1.0,
  maxXpBonusMultiplier: 3.0,
  defaultGraduationXp: 1000,
  minGraduationXp: 10,
  maxGraduationXp: 10_000_000,
  defaultMaxXpPerSession: 1_000_000,
  defaultMaxApprenticePerMentor: 3,
  maxAllowedApprenticePerMentor: 20,
  defaultMaxApplications: 64,
  maxAllowedApplications: 512,
  defaultMaxVotesPerApplication: 128,
  maxAllowedVotesPerApplication: 1000,
  defaultMaxPairings: 64,
  maxAllowedPairings: 512,
  defaultMaxSessionsPerPairing: 100,
  maxAllowedSessionsPerPairing: 500,
  defaultMaxMotdHistory: 50,
  maxAllowedMotdHistory: 500,
  defaultMaxRosterMembers: 256,
  maxAllowedRosterMembers: 2000,
  maxNameLength: 48,
  maxProfessionLength: 32,
  maxNoteLength: 200,
  maxMotdTextLength: 280,
  maxSubscribers: 64,
});

export const APPLICATION_STATUSES = Object.freeze([
  'pending',
  'approved',
  'rejected',
  'expired',
]);

export const MENTORSHIP_STATUSES = Object.freeze([
  'active',
  'graduated',
  'unpaired',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const GUILD_ROSTER_REGISTERED = UI_MEDIATOR_MODEL_NAMES.includes('GuildRosterModel');
const DEFAULT_MEMBER_PERMISSIONS = SWG_GUILD_PERMISSIONS.MAIL;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeKey(value) {
  return (
    typeof value === 'string' &&
    SAFE_KEY_RE.test(value) &&
    !FORBIDDEN_KEYS.has(value.toLowerCase())
  );
}

function isForbiddenToken(value) {
  return typeof value === 'string' && FORBIDDEN_KEYS.has(value.trim().toLowerCase());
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

function clampFinite(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampInt(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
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

function resolveNowMs(explicitNow, fallbackNow, clockFn) {
  if (typeof explicitNow === 'number' && Number.isFinite(explicitNow)) {
    return explicitNow;
  }
  if (typeof clockFn === 'function') {
    const c = clockFn();
    if (typeof c === 'number' && Number.isFinite(c)) return c;
  }
  return fallbackNow;
}

function projectApplication(app, evalNow) {
  let approveCount = 0;
  let rejectCount = 0;
  const votes = [];
  for (const vote of app.votes.values()) {
    if (vote.approve) approveCount += 1;
    else rejectCount += 1;
    votes.push({
      voterId: vote.voterId,
      approve: vote.approve,
      votedAtMs: vote.votedAtMs,
    });
  }
  const expiredNow = app.status === 'pending' && evalNow >= app.expiresAtMs;
  const status = expiredNow ? 'expired' : app.status;
  const remainingMs = status === 'pending' ? Math.max(0, app.expiresAtMs - evalNow) : 0;
  return deepFreeze({
    appId: app.appId,
    applicantId: app.applicantId,
    applicantName: app.applicantName,
    sponsorId: app.sponsorId,
    profession: app.profession,
    level: app.level,
    note: app.note,
    quorum: app.quorum,
    status,
    approveCount,
    rejectCount,
    totalVotes: votes.length,
    votes,
    submittedAtMs: app.submittedAtMs,
    expiresAtMs: app.expiresAtMs,
    remainingMs,
    resolvedAtMs: app.resolvedAtMs,
  });
}

function projectPairing(pair) {
  const progressRatio =
    pair.graduationXp > 0
      ? Math.max(0, Math.min(1, pair.totalXp / pair.graduationXp))
      : 1;
  const remainingXp = Math.max(0, pair.graduationXp - pair.totalXp);
  const sessions = pair.sessions.map((s) => ({
    rawGain: s.rawGain,
    bonusGain: s.bonusGain,
    totalGain: s.totalGain,
    atMs: s.atMs,
  }));
  return deepFreeze({
    pairId: pair.pairId,
    mentorId: pair.mentorId,
    apprenticeId: pair.apprenticeId,
    status: pair.status,
    xpBonusMultiplier: pair.xpBonusMultiplier,
    graduationXp: pair.graduationXp,
    rawXp: pair.rawXp,
    bonusXp: pair.bonusXp,
    totalXp: pair.totalXp,
    remainingXp,
    progressRatio,
    sessionCount: pair.sessionCount,
    sessions,
    createdAtMs: pair.createdAtMs,
    lastSessionAtMs: pair.lastSessionAtMs,
    graduatedAtMs: pair.graduatedAtMs,
    unpairedAtMs: pair.unpairedAtMs,
  });
}

export function createGuildSponsorMentorRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs =
    typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
      ? options.initialNowMs
      : 0;

  const quorumVotes = clampInt(
    options.quorumVotes,
    GUILD_SPONSOR_MENTOR_LIMITS.minQuorumVotes,
    GUILD_SPONSOR_MENTOR_LIMITS.maxQuorumVotes,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultQuorumVotes,
  );
  const applicationTtlMs = clampFinite(
    options.applicationTtlMs,
    GUILD_SPONSOR_MENTOR_LIMITS.minApplicationTtlMs,
    Number.MAX_SAFE_INTEGER,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultApplicationTtlMs,
  );
  const xpBonusMultiplier = clampFinite(
    options.xpBonusMultiplier,
    GUILD_SPONSOR_MENTOR_LIMITS.minXpBonusMultiplier,
    GUILD_SPONSOR_MENTOR_LIMITS.maxXpBonusMultiplier,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultXpBonusMultiplier,
  );
  const graduationXp = clampInt(
    options.graduationXp,
    GUILD_SPONSOR_MENTOR_LIMITS.minGraduationXp,
    GUILD_SPONSOR_MENTOR_LIMITS.maxGraduationXp,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultGraduationXp,
  );
  const maxXpPerSession = clampInt(
    options.maxXpPerSession,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxGraduationXp,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxXpPerSession,
  );
  const maxApprenticePerMentor = clampInt(
    options.maxApprenticePerMentor,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxAllowedApprenticePerMentor,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxApprenticePerMentor,
  );
  const maxApplications = clampInt(
    options.maxApplications,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxAllowedApplications,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxApplications,
  );
  const maxVotesPerApplication = clampInt(
    options.maxVotesPerApplication,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxAllowedVotesPerApplication,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxVotesPerApplication,
  );
  const maxPairings = clampInt(
    options.maxPairings,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxAllowedPairings,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxPairings,
  );
  const maxSessionsPerPairing = clampInt(
    options.maxSessionsPerPairing,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxAllowedSessionsPerPairing,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxSessionsPerPairing,
  );
  const maxMotdHistory = clampInt(
    options.maxMotdHistory,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxAllowedMotdHistory,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxMotdHistory,
  );
  const maxRosterMembers = clampInt(
    options.maxRosterMembers,
    1,
    GUILD_SPONSOR_MENTOR_LIMITS.maxAllowedRosterMembers,
    GUILD_SPONSOR_MENTOR_LIMITS.defaultMaxRosterMembers,
  );

  const initialMembers = Array.isArray(options.initialMembers) ? options.initialMembers : [];
  const paritySummary = getParityCoverageSummary();

  let currentNowMs = initialNowMs;
  let appSeq = 0;
  let pairSeq = 0;
  let motdSeq = 0;
  let roster = new GuildRosterModel({ maxMembers: maxRosterMembers, maxRank: 10 });
  const applications = new Map();
  const pairings = new Map();
  const motdHistory = [];
  const listeners = new Set();

  function seedInitialRoster() {
    for (let i = 0; i < initialMembers.length; i += 1) {
      if (!Object.hasOwn(initialMembers, i)) continue;
      const raw = initialMembers[i];
      if (!isPlainObject(raw) || !isSafeKey(raw.key)) continue;
      roster.upsertMember({
        key: raw.key,
        name: sanitizeText(raw.name ?? raw.key, GUILD_SPONSOR_MENTOR_LIMITS.maxNameLength) || raw.key,
        title: sanitizeText(raw.title ?? '', GUILD_SPONSOR_MENTOR_LIMITS.maxNameLength),
        profession: sanitizeText(raw.profession ?? '', GUILD_SPONSOR_MENTOR_LIMITS.maxProfessionLength),
        rank: raw.rank ?? 0,
        permissions: raw.permissions ?? DEFAULT_MEMBER_PERMISSIONS,
        online: raw.online !== false,
        level: raw.level ?? 1,
        lastSeenMs: currentNowMs,
      });
    }
  }

  seedInitialRoster();

  function readNow() {
    const candidate = resolveNowMs(undefined, currentNowMs, clockFn);
    if (candidate > currentNowMs) currentNowMs = candidate;
    return currentNowMs;
  }

  function expirePendingApplications(nowMs) {
    let expiredCount = 0;
    for (const app of applications.values()) {
      if (app.status === 'pending' && nowMs >= app.expiresAtMs) {
        app.status = 'expired';
        app.resolvedAtMs = nowMs;
        expiredCount += 1;
      }
    }
    return expiredCount;
  }

  function evictClosedApplicationIfFull() {
    if (applications.size < maxApplications) return true;
    for (const [id, app] of applications) {
      if (app.status !== 'pending') {
        applications.delete(id);
        return true;
      }
    }
    return false;
  }

  function evictInactivePairingIfFull() {
    if (pairings.size < maxPairings) return true;
    for (const [id, pair] of pairings) {
      if (pair.status !== 'active') {
        pairings.delete(id);
        return true;
      }
    }
    return false;
  }

  function buildSnapshot(nowMs) {
    const evalNow =
      typeof nowMs === 'number' && Number.isFinite(nowMs)
        ? Math.max(currentNowMs, nowMs)
        : readNow();

    const appList = [];
    let pendingApplications = 0;
    let approvedApplications = 0;
    let rejectedApplications = 0;
    let expiredApplications = 0;
    for (const app of applications.values()) {
      const projected = projectApplication(app, evalNow);
      appList.push(projected);
      if (projected.status === 'pending') pendingApplications += 1;
      else if (projected.status === 'approved') approvedApplications += 1;
      else if (projected.status === 'rejected') rejectedApplications += 1;
      else if (projected.status === 'expired') expiredApplications += 1;
    }

    const pairList = [];
    let activePairings = 0;
    let graduatedPairings = 0;
    let unpairedPairings = 0;
    let totalBonusXpAwarded = 0;
    for (const pair of pairings.values()) {
      const projected = projectPairing(pair);
      pairList.push(projected);
      if (projected.status === 'active') activePairings += 1;
      else if (projected.status === 'graduated') graduatedPairings += 1;
      else if (projected.status === 'unpaired') unpairedPairings += 1;
      totalBonusXpAwarded += projected.bonusXp;
    }

    const rosterMembers = roster.query({ sortBy: 'name', sortDir: 'asc' });
    const motdCopies = motdHistory.map((entry) => ({
      id: entry.id,
      author: entry.author,
      text: entry.text,
      postedAtMs: entry.postedAtMs,
    }));

    return deepFreeze({
      nowMs: evalNow,
      config: {
        quorumVotes,
        applicationTtlMs,
        xpBonusMultiplier,
        graduationXp,
        maxXpPerSession,
        maxApprenticePerMentor,
        maxApplications,
        maxVotesPerApplication,
        maxPairings,
        maxSessionsPerPairing,
        maxMotdHistory,
      },
      parity: {
        usesGuildRosterModel: true,
        usesSafeKeyRe: true,
        guildRosterRegistered: GUILD_ROSTER_REGISTERED,
        totalParityMediatorModels: paritySummary.uiMediatorModels,
      },
      roster: rosterMembers,
      applications: appList,
      pairings: pairList,
      currentMotd: motdCopies[0] ?? null,
      motdHistory: motdCopies,
      stats: {
        rosterCount: rosterMembers.length,
        pendingApplications,
        approvedApplications,
        rejectedApplications,
        expiredApplications,
        activePairings,
        graduatedPairings,
        unpairedPairings,
        totalBonusXpAwarded,
        motdCount: motdCopies.length,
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
        // Isolate subscriber errors so runtime state stays consistent.
      }
    }
  }

  function submitApplication(app) {
    if (!isPlainObject(app)) {
      return fail('invalid_application', 'Application must be a plain object.');
    }
    const applicantId = app.applicantId;
    if (!isSafeKey(applicantId)) {
      return fail('invalid_applicant_id', 'Applicant ID must be a safe key.');
    }
    const sponsorId = app.sponsorId === undefined || app.sponsorId === null ? null : app.sponsorId;
    if (sponsorId !== null && !isSafeKey(sponsorId)) {
      return fail('invalid_sponsor_id', 'Sponsor ID must be a safe key.');
    }

    const now = readNow();
    expirePendingApplications(now);

    for (const existing of applications.values()) {
      if (existing.applicantId === applicantId && existing.status === 'pending') {
        return fail('duplicate_application', 'Applicant already has a pending sponsorship application.');
      }
    }

    let appId;
    if (app.appId !== undefined && app.appId !== null) {
      if (!isSafeKey(app.appId)) {
        return fail('invalid_app_id', 'Application ID must be a safe key.');
      }
      if (applications.has(app.appId)) {
        return fail('duplicate_app_id', 'Application ID already exists.');
      }
      appId = app.appId;
    } else {
      do {
        appSeq += 1;
        appId = `app_${appSeq}`;
      } while (applications.has(appId));
    }

    if (app.quorum !== undefined && app.quorum !== null) {
      if (typeof app.quorum !== 'number' || !Number.isFinite(app.quorum)) {
        return fail('invalid_quorum', 'Quorum must be a finite number.');
      }
    }
    const effectiveQuorum =
      app.quorum !== undefined && app.quorum !== null
        ? clampInt(
            app.quorum,
            GUILD_SPONSOR_MENTOR_LIMITS.minQuorumVotes,
            GUILD_SPONSOR_MENTOR_LIMITS.maxQuorumVotes,
            quorumVotes,
          )
        : quorumVotes;

    if (app.ttlMs !== undefined && app.ttlMs !== null) {
      if (typeof app.ttlMs !== 'number' || !Number.isFinite(app.ttlMs) || app.ttlMs <= 0) {
        return fail('invalid_ttl', 'Application TTL must be a positive finite number.');
      }
    }
    const effectiveTtlMs =
      app.ttlMs !== undefined && app.ttlMs !== null
        ? Math.max(GUILD_SPONSOR_MENTOR_LIMITS.minApplicationTtlMs, app.ttlMs)
        : applicationTtlMs;

    const expiresAtMs = now + effectiveTtlMs;
    if (!Number.isFinite(expiresAtMs)) {
      return fail('invalid_ttl', 'Application expiry overflowed.');
    }

    if (!evictClosedApplicationIfFull()) {
      return fail('capacity_exceeded', 'Pending sponsorship queue is full.');
    }

    const level = clampInt(app.level, 1, 200, 1);
    const record = {
      appId,
      applicantId,
      applicantName:
        sanitizeText(app.applicantName ?? applicantId, GUILD_SPONSOR_MENTOR_LIMITS.maxNameLength) ||
        applicantId,
      sponsorId,
      profession: sanitizeText(app.profession ?? '', GUILD_SPONSOR_MENTOR_LIMITS.maxProfessionLength),
      level,
      note: sanitizeText(app.note ?? '', GUILD_SPONSOR_MENTOR_LIMITS.maxNoteLength),
      quorum: effectiveQuorum,
      status: 'pending',
      votes: new Map(),
      submittedAtMs: now,
      expiresAtMs,
      resolvedAtMs: null,
    };

    applications.set(appId, record);
    emit();
    return ok({ application: projectApplication(record, now) });
  }

  function voteApplication(appId, voterId, approve) {
    if (!isSafeKey(appId)) {
      return fail('invalid_app_id', 'Application ID must be a safe key.');
    }
    if (!isSafeKey(voterId)) {
      return fail('invalid_voter_id', 'Voter ID must be a safe key.');
    }
    if (typeof approve !== 'boolean') {
      return fail('invalid_vote', 'Vote decision must be a boolean.');
    }

    const app = applications.get(appId);
    if (!app) {
      return fail('unknown_application', 'Sponsorship application not found.');
    }

    const now = readNow();
    if (app.status === 'pending' && now >= app.expiresAtMs) {
      app.status = 'expired';
      app.resolvedAtMs = now;
      emit();
      return fail('application_expired', 'Sponsorship application has expired.');
    }
    if (app.status !== 'pending') {
      return fail('application_closed', `Sponsorship application is already ${app.status}.`);
    }
    if (voterId === app.applicantId) {
      return fail('self_vote', 'Applicants cannot vote on their own sponsorship ballot.');
    }
    if (app.votes.has(voterId)) {
      return fail('duplicate_vote', 'Voter has already cast a ballot on this application.');
    }
    if (app.votes.size >= maxVotesPerApplication) {
      return fail('ballot_full', 'Maximum votes reached for this application.');
    }

    app.votes.set(voterId, { voterId, approve, votedAtMs: now });

    let approveCount = 0;
    let rejectCount = 0;
    for (const vote of app.votes.values()) {
      if (vote.approve) approveCount += 1;
      else rejectCount += 1;
    }

    let quorumReached = false;
    if (approveCount >= app.quorum) {
      app.status = 'approved';
      app.resolvedAtMs = now;
      quorumReached = true;
      roster.upsertMember({
        key: app.applicantId,
        name: app.applicantName,
        profession: app.profession,
        rank: 1,
        permissions: DEFAULT_MEMBER_PERMISSIONS,
        online: true,
        level: app.level,
        lastSeenMs: now,
      });
    } else if (rejectCount >= app.quorum) {
      app.status = 'rejected';
      app.resolvedAtMs = now;
      quorumReached = true;
    }

    emit();
    return ok({
      application: projectApplication(app, now),
      quorumReached,
      approved: app.status === 'approved',
    });
  }

  function pairMentor(mentorId, apprenticeId) {
    if (!isSafeKey(mentorId)) {
      return fail('invalid_mentor_id', 'Mentor ID must be a safe key.');
    }
    if (!isSafeKey(apprenticeId)) {
      return fail('invalid_apprentice_id', 'Apprentice ID must be a safe key.');
    }
    if (mentorId === apprenticeId) {
      return fail('self_pairing', 'A member cannot mentor themselves.');
    }

    let mentorActiveCount = 0;
    for (const existing of pairings.values()) {
      if (existing.status !== 'active') continue;
      if (existing.apprenticeId === apprenticeId) {
        return fail('apprentice_already_paired', 'Apprentice already has an active mentor pairing.');
      }
      if (existing.mentorId === mentorId) {
        mentorActiveCount += 1;
      }
    }
    if (mentorActiveCount >= maxApprenticePerMentor) {
      return fail('mentor_capacity_exceeded', 'Mentor has reached maximum active apprentices.');
    }
    if (!evictInactivePairingIfFull()) {
      return fail('capacity_exceeded', 'Active mentorship pairings cap reached.');
    }

    const now = readNow();
    let pairId;
    do {
      pairSeq += 1;
      pairId = `pair_${pairSeq}`;
    } while (pairings.has(pairId));

    const record = {
      pairId,
      mentorId,
      apprenticeId,
      status: 'active',
      xpBonusMultiplier,
      graduationXp,
      rawXp: 0,
      bonusXp: 0,
      totalXp: 0,
      sessionCount: 0,
      sessions: [],
      createdAtMs: now,
      lastSessionAtMs: null,
      graduatedAtMs: null,
      unpairedAtMs: null,
    };

    pairings.set(pairId, record);
    emit();
    return ok({ pairing: projectPairing(record) });
  }

  function recordMentorSession(pairId, xpGain) {
    if (!isSafeKey(pairId)) {
      return fail('invalid_pair_id', 'Pairing ID must be a safe key.');
    }
    if (typeof xpGain !== 'number' || !Number.isFinite(xpGain) || xpGain <= 0) {
      return fail('invalid_xp', 'XP gain must be a positive finite number.');
    }

    const pair = pairings.get(pairId);
    if (!pair) {
      return fail('unknown_pairing', 'Mentor/apprentice pairing not found.');
    }
    if (pair.status !== 'active') {
      return fail('pairing_inactive', `Pairing is already ${pair.status}.`);
    }

    const now = readNow();
    const rawGain = Math.min(xpGain, maxXpPerSession);
    const totalGain = Math.round(rawGain * pair.xpBonusMultiplier);
    const bonusGain = Math.max(0, totalGain - rawGain);

    const nextRawXp = pair.rawXp + rawGain;
    const nextBonusXp = pair.bonusXp + bonusGain;
    const nextTotalXp = pair.totalXp + totalGain;
    if (!Number.isFinite(nextRawXp) || !Number.isFinite(nextBonusXp) || !Number.isFinite(nextTotalXp)) {
      return fail('xp_overflow', 'Accumulated mentorship XP overflowed.');
    }

    pair.rawXp = nextRawXp;
    pair.bonusXp = nextBonusXp;
    pair.totalXp = nextTotalXp;
    pair.sessionCount += 1;
    pair.lastSessionAtMs = now;

    const session = { rawGain, bonusGain, totalGain, atMs: now };
    if (pair.sessions.length >= maxSessionsPerPairing) {
      pair.sessions.shift();
    }
    pair.sessions.push(session);

    let graduated = false;
    if (pair.totalXp >= pair.graduationXp) {
      pair.status = 'graduated';
      pair.graduatedAtMs = now;
      graduated = true;
    }

    emit();
    return ok({
      pairing: projectPairing(pair),
      session: deepFreeze({ ...session }),
      graduated,
    });
  }

  function unpairMentor(pairId) {
    if (!isSafeKey(pairId)) {
      return fail('invalid_pair_id', 'Pairing ID must be a safe key.');
    }
    const pair = pairings.get(pairId);
    if (!pair) {
      return fail('unknown_pairing', 'Mentor/apprentice pairing not found.');
    }
    if (pair.status !== 'active') {
      return fail('pairing_inactive', `Pairing is already ${pair.status}.`);
    }

    const now = readNow();
    pair.status = 'unpaired';
    pair.unpairedAtMs = now;
    emit();
    return ok({ pairing: projectPairing(pair) });
  }

  function postMotd(author, text) {
    if (typeof author !== 'string' || isForbiddenToken(author)) {
      return fail('invalid_author', 'MOTD author must be a valid non-forbidden string.');
    }
    if (typeof text !== 'string') {
      return fail('invalid_motd', 'MOTD text must be a string.');
    }

    const cleanAuthor = sanitizeText(author, GUILD_SPONSOR_MENTOR_LIMITS.maxNameLength);
    const cleanText = sanitizeText(text, GUILD_SPONSOR_MENTOR_LIMITS.maxMotdTextLength);
    if (!cleanAuthor || isForbiddenToken(cleanAuthor)) {
      return fail('invalid_author', 'MOTD author cannot be empty.');
    }
    if (!cleanText) {
      return fail('invalid_motd', 'MOTD text cannot be empty.');
    }

    const now = readNow();
    motdSeq += 1;
    const entry = {
      id: `motd_${motdSeq}`,
      author: cleanAuthor,
      text: cleanText,
      postedAtMs: now,
    };

    motdHistory.unshift(entry);
    while (motdHistory.length > maxMotdHistory) {
      motdHistory.pop();
    }

    emit();
    return ok({ entry: deepFreeze({ ...entry }) });
  }

  function tick(nowMs) {
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      return fail('invalid_time', 'tick(nowMs) requires a finite number.');
    }
    if (nowMs > currentNowMs) {
      currentNowMs = nowMs;
    }
    const expiredCount = expirePendingApplications(currentNowMs);
    if (expiredCount > 0) {
      emit();
    }
    return ok({ nowMs: currentNowMs, expiredCount });
  }

  function getSnapshot(nowMs) {
    if (nowMs !== undefined && (typeof nowMs !== 'number' || !Number.isFinite(nowMs))) {
      return buildSnapshot(currentNowMs);
    }
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (!listeners.has(fn) && listeners.size >= GUILD_SPONSOR_MENTOR_LIMITS.maxSubscribers) {
      return () => {};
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
    appSeq = 0;
    pairSeq = 0;
    motdSeq = 0;
    applications.clear();
    pairings.clear();
    motdHistory.length = 0;
    roster = new GuildRosterModel({ maxMembers: maxRosterMembers, maxRank: 10 });
    seedInitialRoster();
    emit();
    return ok({ nowMs: currentNowMs });
  }

  return Object.freeze({
    submitApplication,
    voteApplication,
    pairMentor,
    recordMentorSession,
    unpairMentor,
    postMotd,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

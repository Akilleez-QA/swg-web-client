// Live Group Target Assist, Main Assist & Focus-Fire Queue runtime.
// Pure, zero-host-path ESM (browser/Node-safe, zero runtime host deps) wiring existing
// lib/parity modules:
//   - lib/parity/ui-mediators-wave2.js (GroupPartyModel, SWG_GROUP_LIMITS)
//   - lib/parity/combat-state-rules.js (POSTURES, ATTRIBUTES, classifyConLevel, computeHamPoolState, getPostureName)
//   - lib/parity/ui-mediators.js       (CombatTargetModel, SAFE_KEY_RE, safePoolRatio)
//   - lib/parity/index.js              (UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)
//
// Deterministic with injectable opts.clock / opts.initialNowMs starting at 0 and monotonic tick(nowMs).

import {
  GroupPartyModel,
  SWG_GROUP_LIMITS,
} from './ui-mediators-wave2.js';
import {
  ATTRIBUTES,
  POSTURES,
  classifyConLevel,
  computeHamPoolState,
  getPostureName,
} from './combat-state-rules.js';
import {
  CombatTargetModel,
  SAFE_KEY_RE,
  safePoolRatio,
} from './ui-mediators.js';
import {
  UI_MEDIATOR_MODEL_NAMES,
  getParityCoverageSummary,
} from './index.js';

export const ASSIST_PRIORITY_MODES = Object.freeze([
  'called',
  'lowest_hp',
  'highest_threat',
  'closest',
]);

export const ASSIST_PRIORITY_LABELS = Object.freeze({
  called: 'Called Order',
  lowest_hp: 'Lowest HP',
  highest_threat: 'Highest Threat',
  closest: 'Closest Range',
});

export const ASSIST_ROLES = Object.freeze([
  'main',
  'secondary',
  'member',
]);

export const ASSIST_DEFAULT_STALE_TIMEOUT_MS = 15_000;

export const COMBAT_ASSIST_LIMITS = Object.freeze({
  maxGroupSize: SWG_GROUP_LIMITS.maxSize,
  maxFocusQueue: 32,
  maxTargets: 64,
  maxCallHistory: 64,
  maxSubscribers: 64,
  maxLabelLength: 64,
  maxHp: 1_000_000_000,
  maxThreat: 1_000_000_000,
  maxDistance: 10_000,
  maxLevel: 200,
  defaultTargetStaleMs: ASSIST_DEFAULT_STALE_TIMEOUT_MS,
  defaultMemberStaleMs: 20_000,
  defaultPriorityMode: 'called',
});

const PRIORITY_MODE_SET = new Set(ASSIST_PRIORITY_MODES);
const ROLE_SET = new Set(ASSIST_ROLES);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function isSafeKey(value) {
  if (typeof value !== 'string') return false;
  if (FORBIDDEN_KEYS.has(value) || FORBIDDEN_KEYS.has(value.trim())) return false;
  return SAFE_KEY_RE.test(value);
}

function isPrototypeKey(value) {
  if (typeof value !== 'string') return false;
  return FORBIDDEN_KEYS.has(value) || FORBIDDEN_KEYS.has(value.trim());
}

function sanitizeText(input, maxLength = COMBAT_ASSIST_LIMITS.maxLabelLength) {
  if (input === null || input === undefined) return '';
  let raw = '';
  if (typeof input === 'string') {
    raw = input;
  } else if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
    raw = String(input);
  } else {
    return '';
  }
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLength) && maxLength > 0 ? maxLength : COMBAT_ASSIST_LIMITS.maxLabelLength;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (!isFiniteNum(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function readBoundedInt(value, fallback, min, max) {
  if (value === undefined || value === null) return fallback;
  if (!isFiniteNum(value)) return fallback;
  return clamp(Math.trunc(value), min, max);
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, code, error, ...extra });
}

function ok(extra = {}) {
  return Object.freeze({ ok: true, ...extra });
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function safeOwn(obj, key) {
  return obj !== null && typeof obj === 'object' && Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function normalizePosture(value, deadFlag) {
  if (deadFlag) return POSTURES.Dead;
  if (Number.isInteger(value) && value >= 0 && value < POSTURES.NumberOfPostures) {
    return value;
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    for (let p = 0; p < POSTURES.NumberOfPostures; p += 1) {
      const name = getPostureName(p);
      if (name && name.toLowerCase() === lower) return p;
    }
  }
  return POSTURES.Upright;
}

function makeTargetRecord(key, input, nowMs, callOrder, existing = null) {
  const src = input && typeof input === 'object' ? input : {};
  const rawName = safeOwn(src, 'name');
  const name = rawName !== undefined
    ? (sanitizeText(rawName, COMBAT_ASSIST_LIMITS.maxLabelLength) || key)
    : (existing?.name ?? key);

  const rawLevel = safeOwn(src, 'level');
  const level = rawLevel !== undefined && isFiniteNum(rawLevel) && rawLevel >= 1
    ? clamp(Math.trunc(rawLevel), 1, COMBAT_ASSIST_LIMITS.maxLevel)
    : (existing?.level ?? 1);

  const rawMaxHp = safeOwn(src, 'maxHp') ?? safeOwn(src, 'maxHealth');
  const rawHp = safeOwn(src, 'hp') ?? safeOwn(src, 'currentHp') ?? safeOwn(src, 'health');
  const rawWounds = safeOwn(src, 'wounds');

  const maxHp = rawMaxHp !== undefined && isFiniteNum(rawMaxHp) && rawMaxHp >= 0
    ? clamp(rawMaxHp, 0, COMBAT_ASSIST_LIMITS.maxHp)
    : (existing?.maxHp ?? 100);
  const wounds = rawWounds !== undefined && isFiniteNum(rawWounds) && rawWounds >= 0
    ? clamp(rawWounds, 0, COMBAT_ASSIST_LIMITS.maxHp)
    : (existing?.wounds ?? 0);
  const hp = rawHp !== undefined && isFiniteNum(rawHp) && rawHp >= 0
    ? clamp(rawHp, 0, COMBAT_ASSIST_LIMITS.maxHp)
    : (existing ? Math.min(existing.hp, maxHp) : maxHp);

  const rawThreat = safeOwn(src, 'threat');
  const threat = rawThreat !== undefined && isFiniteNum(rawThreat) && rawThreat >= 0
    ? clamp(rawThreat, 0, COMBAT_ASSIST_LIMITS.maxThreat)
    : (existing?.threat ?? 0);

  const rawDistance = safeOwn(src, 'distance');
  const distance = rawDistance === null
    ? null
    : rawDistance !== undefined && isFiniteNum(rawDistance) && rawDistance >= 0
      ? clamp(rawDistance, 0, COMBAT_ASSIST_LIMITS.maxDistance)
      : (existing?.distance ?? null);

  const rawPriority = safeOwn(src, 'priority');
  const priority = rawPriority !== undefined && isFiniteNum(rawPriority)
    ? clamp(Math.trunc(rawPriority), -1000, 1000)
    : (existing?.priority ?? 0);

  const hamState = computeHamPoolState(hp, maxHp, wounds);
  const explicitDead = safeOwn(src, 'dead') === true || safeOwn(src, 'alive') === false;
  const dead = explicitDead || (maxHp > 0 && (hamState.incapacitated || hp <= 0));
  const invulnerable = safeOwn(src, 'invulnerable') !== undefined
    ? Boolean(safeOwn(src, 'invulnerable'))
    : (existing?.invulnerable ?? false);
  const targetable = safeOwn(src, 'targetable') !== undefined
    ? Boolean(safeOwn(src, 'targetable'))
    : (existing?.targetable ?? true);
  const rawPosture = safeOwn(src, 'posture');
  const posture = rawPosture !== undefined
    ? normalizePosture(rawPosture, dead)
    : (dead ? POSTURES.Dead : (existing?.posture ?? POSTURES.Upright));

  const callerKeyRaw = safeOwn(src, 'calledBy') ?? safeOwn(src, 'callerKey');
  const calledBy = callerKeyRaw !== undefined && isSafeKey(callerKeyRaw)
    ? callerKeyRaw
    : (existing?.calledBy ?? null);

  return {
    key,
    name,
    level,
    hp,
    maxHp,
    wounds,
    threat,
    distance,
    priority,
    posture,
    dead,
    alive: !dead,
    invulnerable,
    targetable,
    calledBy,
    calledAtMs: existing?.calledAtMs ?? nowMs,
    lastSeenMs: nowMs,
    callOrder: existing?.callOrder ?? callOrder,
    stale: false,
  };
}

function validateTargetNumbers(input) {
  if (!input || typeof input !== 'object') return null;
  const numericFields = ['hp', 'currentHp', 'health', 'maxHp', 'maxHealth', 'wounds', 'threat', 'distance', 'level', 'priority'];
  for (let i = 0; i < numericFields.length; i += 1) {
    const field = numericFields[i];
    if (!Object.hasOwn(input, field)) continue;
    const val = input[field];
    if (val === undefined || (val === null && field === 'distance')) continue;
    if (!isFiniteNum(val)) {
      return fail('invalid_number', `Field "${field}" must be a finite number.`);
    }
    if (field !== 'priority' && val < 0) {
      return fail('invalid_number', `Field "${field}" must be non-negative.`);
    }
    if (field === 'level' && val < 1) {
      return fail('invalid_number', 'Field "level" must be at least 1.');
    }
  }
  return null;
}

function toTargetModelInput(record) {
  return {
    key: record.key,
    name: record.name,
    level: record.level,
    posture: getPostureName(record.posture) ?? 'upright',
    alive: record.alive,
    invulnerable: record.invulnerable,
    targetable: record.targetable,
    distance: record.distance,
    inCombat: !record.dead,
    ham: [
      { current: record.hp, maximum: record.maxHp },
      { current: record.maxHp > 0 ? 100 : 0, maximum: record.maxHp > 0 ? 100 : 0 },
      { current: record.maxHp > 0 ? 100 : 0, maximum: record.maxHp > 0 ? 100 : 0 },
    ],
  };
}

export function createCombatTargetAssistRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNow = isFiniteNum(options.initialNowMs) && options.initialNowMs >= 0
    ? options.initialNowMs
    : 0;

  let lastNowMs = clockFn ? initialNow : initialNow;
  if (clockFn) {
    const sampled = clockFn();
    if (isFiniteNum(sampled) && sampled >= lastNowMs) {
      lastNowMs = sampled;
    }
  }

  const maxFocusQueue = readBoundedInt(options.maxFocusQueue, COMBAT_ASSIST_LIMITS.maxFocusQueue, 1, 256);
  const maxTargets = readBoundedInt(options.maxTargets, COMBAT_ASSIST_LIMITS.maxTargets, 1, 512);
  const maxCallHistory = readBoundedInt(options.maxCallHistory, COMBAT_ASSIST_LIMITS.maxCallHistory, 1, 512);
  const maxSubscribers = readBoundedInt(options.maxSubscribers, COMBAT_ASSIST_LIMITS.maxSubscribers, 1, 256);
  const targetStaleMs = readBoundedInt(
    options.targetStaleMs ?? options.staleTimeoutMs,
    COMBAT_ASSIST_LIMITS.defaultTargetStaleMs,
    100,
    3_600_000,
  );
  const memberStaleMs = readBoundedInt(
    options.memberStaleMs ?? options.staleTimeoutMs,
    COMBAT_ASSIST_LIMITS.defaultMemberStaleMs,
    100,
    3_600_000,
  );
  const defaultPriorityMode = PRIORITY_MODE_SET.has(options.priorityMode)
    ? options.priorityMode
    : COMBAT_ASSIST_LIMITS.defaultPriorityMode;
  const playerLevel = readBoundedInt(options.playerLevel, 90, 1, COMBAT_ASSIST_LIMITS.maxLevel);
  const conTable = Array.isArray(options.conTable) ? options.conTable : undefined;

  const groupModel = new GroupPartyModel({
    clock: () => lastNowMs,
  });
  const targetModel = new CombatTargetModel({ secondaryTargetMode: 'lookAt' });

  const memberMeta = new Map();
  const targets = new Map();
  const focusQueueKeys = [];
  const history = [];
  const subscribers = new Set();

  let priorityMode = defaultPriorityMode;
  let mainAssistKey = null;
  let secondaryAssistKey = null;
  let activeTargetKey = null;
  let callSeq = 0;

  let stats = {
    totalCalls: 0,
    totalCycles: 0,
    totalHpUpdates: 0,
    totalTargetsCleared: 0,
    totalStaleTargetsExpired: 0,
    totalStaleMembers: 0,
    totalRejected: 0,
  };

  function advanceClock(explicitNow) {
    if (explicitNow !== undefined) {
      if (!isFiniteNum(explicitNow)) return null;
      if (explicitNow >= lastNowMs) {
        lastNowMs = explicitNow;
      }
      return lastNowMs;
    }
    if (clockFn) {
      const sampled = clockFn();
      if (isFiniteNum(sampled) && sampled >= lastNowMs) {
        lastNowMs = sampled;
      }
    }
    return lastNowMs;
  }

  function peekNow(explicitNow) {
    if (explicitNow !== undefined && isFiniteNum(explicitNow) && explicitNow >= lastNowMs) {
      return explicitNow;
    }
    if (explicitNow === undefined && clockFn) {
      const sampled = clockFn();
      if (isFiniteNum(sampled) && sampled >= lastNowMs) {
        return sampled;
      }
    }
    return lastNowMs;
  }

  function getTargetHpRatio(record) {
    const ratio = safePoolRatio(record.hp, record.maxHp);
    return ratio.valid ? ratio.ratio : (record.dead ? 0 : 1);
  }

  function compareTargets(a, b, mode) {
    if (a.stale !== b.stale) return a.stale ? 1 : -1;
    if (a.alive !== b.alive) return a.alive ? -1 : 1;

    if (mode === 'lowest_hp') {
      const ra = getTargetHpRatio(a);
      const rb = getTargetHpRatio(b);
      if (ra !== rb) return ra - rb;
      if (a.hp !== b.hp) return a.hp - b.hp;
    } else if (mode === 'highest_threat') {
      if (a.threat !== b.threat) return b.threat - a.threat;
    } else if (mode === 'closest') {
      const da = a.distance === null ? Infinity : a.distance;
      const db = b.distance === null ? Infinity : b.distance;
      if (da !== db) return da - db;
    } else {
      // 'called': priority desc, then callOrder asc (FIFO)
      if (a.priority !== b.priority) return b.priority - a.priority;
    }

    if (a.callOrder !== b.callOrder) return a.callOrder - b.callOrder;
    return compareText(a.key, b.key);
  }

  function getSortedQueueRecords(mode = priorityMode) {
    const list = [];
    for (let i = 0; i < focusQueueKeys.length; i += 1) {
      const rec = targets.get(focusQueueKeys[i]);
      if (rec) list.push(rec);
    }
    list.sort((a, b) => compareTargets(a, b, mode));
    return list;
  }

  function reconcileActiveTarget() {
    const sorted = getSortedQueueRecords();
    if (sorted.length === 0) {
      activeTargetKey = null;
      return;
    }
    if (activeTargetKey && targets.has(activeTargetKey) && focusQueueKeys.includes(activeTargetKey)) {
      const cur = targets.get(activeTargetKey);
      if (cur && !cur.stale && cur.alive) {
        return;
      }
    }
    const nextAlive = sorted.find((t) => !t.stale && t.alive) ?? sorted[0];
    activeTargetKey = nextAlive ? nextAlive.key : null;
  }

  function syncCombatTargetModel() {
    const mainMeta = mainAssistKey ? memberMeta.get(mainAssistKey) : null;
    const intendedKey = (mainMeta && !mainMeta.targetStale && mainMeta.targetKey)
      ? mainMeta.targetKey
      : activeTargetKey;
    const lookAtKey = activeTargetKey;

    if (intendedKey && targets.has(intendedKey)) {
      targetModel.setIntendedTarget(toTargetModelInput(targets.get(intendedKey)));
    } else {
      targetModel.clearIntendedTarget();
    }

    if (lookAtKey && targets.has(lookAtKey)) {
      targetModel.setLookAtTarget(toTargetModelInput(targets.get(lookAtKey)));
    } else {
      targetModel.clearLookAtTarget();
    }

    const inCombat = Boolean(intendedKey && targets.get(intendedKey)?.alive);
    targetModel.setCombatState(inCombat, { autoAttack: inCombat });
  }

  function enforceTargetCatalogCap() {
    if (targets.size <= maxTargets) return;
    const focusSet = new Set(focusQueueKeys);
    const activeMemberTargets = new Set();
    for (const meta of memberMeta.values()) {
      if (meta.targetKey) activeMemberTargets.add(meta.targetKey);
    }
    for (const key of targets.keys()) {
      if (targets.size <= maxTargets) break;
      if (!focusSet.has(key) && !activeMemberTargets.has(key)) {
        targets.delete(key);
      }
    }
    for (const key of targets.keys()) {
      if (targets.size <= maxTargets) break;
      if (!focusSet.has(key)) {
        targets.delete(key);
      }
    }
    while (targets.size > maxTargets) {
      const oldestKey = targets.keys().next().value;
      if (oldestKey === undefined) break;
      targets.delete(oldestKey);
      const qIdx = focusQueueKeys.indexOf(oldestKey);
      if (qIdx >= 0) focusQueueKeys.splice(qIdx, 1);
    }
  }

  function recordHistory(kind, key, extra = {}) {
    history.push({
      seq: ++callSeq,
      kind,
      targetKey: key,
      atMs: lastNowMs,
      ...extra,
    });
    if (history.length > maxCallHistory) {
      history.splice(0, history.length - maxCallHistory);
    }
  }

  function countAttackersByTarget(nowMs) {
    const counts = new Map();
    const lists = new Map();
    const groupSnap = groupModel.getSnapshot({ now: nowMs });
    for (let i = 0; i < groupSnap.members.length; i += 1) {
      const m = groupSnap.members[i];
      if (!m.online) continue;
      const meta = memberMeta.get(m.key);
      if (!meta || !meta.targetKey) continue;
      const isStale = meta.targetStale || (nowMs - meta.lastTargetUpdateMs >= memberStaleMs);
      if (isStale) continue;
      counts.set(meta.targetKey, (counts.get(meta.targetKey) ?? 0) + 1);
      if (!lists.has(meta.targetKey)) lists.set(meta.targetKey, []);
      lists.get(meta.targetKey).push(m.key);
    }
    return { counts, lists };
  }

  function buildTargetView(record, nowMs, attackerInfo) {
    const ham = computeHamPoolState(record.hp, record.maxHp, record.wounds);
    const pool = safePoolRatio(record.hp, record.maxHp);
    const con = classifyConLevel(playerLevel, record.level, {
      dead: record.dead,
      invulnerable: record.invulnerable,
      conTable,
    });
    const ageMs = Math.max(0, nowMs - record.lastSeenMs);
    const stale = record.stale || ageMs >= targetStaleMs;
    const remainingMs = Math.max(0, targetStaleMs - ageMs);
    const attackers = attackerInfo.lists.get(record.key) ?? [];

    return {
      key: record.key,
      name: record.name,
      level: record.level,
      hp: record.hp,
      maxHp: record.maxHp,
      wounds: record.wounds,
      effectiveMax: ham.effectiveMax,
      hpRatio: pool.valid ? pool.ratio : 0,
      hpPct: pool.valid ? pool.percent : 0,
      threat: record.threat,
      distance: record.distance,
      priority: record.priority,
      posture: record.posture,
      postureName: getPostureName(record.posture) ?? 'upright',
      con,
      alive: record.alive,
      dead: record.dead,
      invulnerable: record.invulnerable,
      targetable: record.targetable,
      calledBy: record.calledBy,
      calledAtMs: record.calledAtMs,
      lastSeenMs: record.lastSeenMs,
      callOrder: record.callOrder,
      ageMs,
      remainingMs,
      stale,
      isActive: record.key === activeTargetKey,
      attackerCount: attackers.length,
      attackers: [...attackers].sort(compareText),
      ham: {
        poolIndex: ATTRIBUTES.Health,
        valid: ham.valid,
        effectiveMax: ham.effectiveMax,
        clampedCurrent: ham.clampedCurrent,
        ratio: ham.ratio,
        effectiveRatio: ham.effectiveRatio,
        woundRatio: ham.woundRatio,
        incapacitated: ham.incapacitated,
      },
    };
  }

  function buildSnapshot(overrideNowMs) {
    const nowMs = peekNow(overrideNowMs);
    const groupSnap = groupModel.getSnapshot({ now: nowMs });
    const attackerInfo = countAttackersByTarget(nowMs);

    const sortedQueue = getSortedQueueRecords();
    const queueViews = sortedQueue.map((rec) => buildTargetView(rec, nowMs, attackerInfo));
    const allTargetViews = [...targets.values()]
      .sort((a, b) => compareTargets(a, b, priorityMode))
      .map((rec) => buildTargetView(rec, nowMs, attackerInfo));

    const mainMeta = mainAssistKey ? memberMeta.get(mainAssistKey) : null;
    const mainTargetFresh = Boolean(
      mainMeta &&
      mainMeta.targetKey &&
      !mainMeta.targetStale &&
      (nowMs - mainMeta.lastTargetUpdateMs < memberStaleMs),
    );
    const activeFresh = queueViews.find((t) => t.key === activeTargetKey && !t.stale)
      ?? queueViews.find((t) => !t.stale)
      ?? null;

    const referenceTargetKey = mainTargetFresh
      ? mainMeta.targetKey
      : (activeFresh ? activeFresh.key : null);

    let eligibleCount = 0;
    let alignedCount = 0;
    const divergentMembers = [];
    const memberViews = [];

    for (let i = 0; i < groupSnap.members.length; i += 1) {
      const m = groupSnap.members[i];
      const meta = memberMeta.get(m.key) ?? { targetKey: null, lastTargetUpdateMs: 0, targetStale: false };
      const targetRec = meta.targetKey ? targets.get(meta.targetKey) : null;
      const ageMs = meta.targetKey ? Math.max(0, nowMs - meta.lastTargetUpdateMs) : 0;
      const targetStale = Boolean(
        meta.targetKey && (meta.targetStale || ageMs >= memberStaleMs),
      );
      const role = m.key === mainAssistKey
        ? 'main'
        : m.key === secondaryAssistKey
          ? 'secondary'
          : 'member';
      const aligned = Boolean(
        referenceTargetKey &&
        meta.targetKey === referenceTargetKey &&
        !targetStale &&
        m.online,
      );

      if (m.online) {
        eligibleCount += 1;
        if (aligned) {
          alignedCount += 1;
        } else if (referenceTargetKey) {
          divergentMembers.push(m.key);
        }
      }

      memberViews.push({
        key: m.key,
        name: m.name,
        slot: m.slot,
        level: m.level,
        profession: m.profession,
        online: m.online,
        isLeader: m.isLeader,
        role,
        isMainAssist: role === 'main',
        isSecondaryAssist: role === 'secondary',
        targetKey: meta.targetKey,
        targetName: targetRec?.name ?? meta.targetKey ?? null,
        targetStale,
        aligned,
        lastTargetUpdateMs: meta.targetKey ? meta.lastTargetUpdateMs : null,
        ageMs,
      });
    }

    const alignmentPct = referenceTargetKey && eligibleCount > 0
      ? Math.round((alignedCount / eligibleCount) * 1000) / 10
      : 0;

    const mainAssistAligned = Boolean(
      mainAssistKey &&
      referenceTargetKey &&
      mainTargetFresh &&
      mainMeta.targetKey === referenceTargetKey,
    );

    const activeTargetView = activeTargetKey
      ? (queueViews.find((t) => t.key === activeTargetKey)
        ?? allTargetViews.find((t) => t.key === activeTargetKey)
        ?? null)
      : null;

    const snapshot = {
      nowMs,
      priorityMode,
      priorityModes: [...ASSIST_PRIORITY_MODES],
      staleTimeoutMs: targetStaleMs,
      memberStaleTimeoutMs: memberStaleMs,
      maxGroupSize: SWG_GROUP_LIMITS.maxSize,
      mainAssistKey,
      secondaryAssistKey,
      activeTargetKey,
      activeTarget: activeTargetView,
      referenceTargetKey,
      alignmentPct,
      alignment: {
        alignedCount,
        eligibleCount,
        alignmentPct,
        referenceTargetKey,
        mainAssistAligned,
        divergentMembers,
      },
      members: memberViews,
      focusQueue: queueViews,
      targets: allTargetViews,
      targetModel: targetModel.getSnapshot(),
      group: groupSnap,
      history: history.map((h) => ({ ...h })),
      stats: { ...stats },
      wiredModels: ['GroupPartyModel', 'CombatTargetModel'],
      wiredRules: [
        'SWG_GROUP_LIMITS',
        'POSTURES',
        'ATTRIBUTES',
        'classifyConLevel',
        'computeHamPoolState',
        'getPostureName',
        'SAFE_KEY_RE',
        'safePoolRatio',
      ],
      paritySummary: getParityCoverageSummary(),
      availableMediatorModels: UI_MEDIATOR_MODEL_NAMES.length,
    };

    return deepFreeze(snapshot);
  }

  function emit() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber failures.
      }
    }
  }

  function assignRole(memberKey, role) {
    if (role === 'main') {
      if (secondaryAssistKey === memberKey) secondaryAssistKey = null;
      mainAssistKey = memberKey;
    } else if (role === 'secondary') {
      if (mainAssistKey === memberKey) mainAssistKey = null;
      secondaryAssistKey = memberKey;
    } else {
      if (mainAssistKey === memberKey) mainAssistKey = null;
      if (secondaryAssistKey === memberKey) secondaryAssistKey = null;
    }
  }

  function syncGroupMember(member) {
    advanceClock();
    if (!member || typeof member !== 'object') {
      stats.totalRejected += 1;
      return fail('invalid_member', 'Member must be an object.');
    }
    const key = safeOwn(member, 'key');
    if (isPrototypeKey(key) || !isSafeKey(key)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden member key.');
    }
    const rawLevel = safeOwn(member, 'level');
    if (rawLevel !== undefined && (!isFiniteNum(rawLevel) || rawLevel < 1)) {
      stats.totalRejected += 1;
      return fail('invalid_number', 'Member level must be a finite number >= 1.');
    }
    const rawRole = safeOwn(member, 'role');
    if (rawRole !== undefined && !ROLE_SET.has(rawRole)) {
      stats.totalRejected += 1;
      return fail('invalid_role', 'Member role must be main, secondary, or member.');
    }

    const exists = memberMeta.has(key);
    if (!exists) {
      const added = groupModel.addMember({
        key,
        name: sanitizeText(safeOwn(member, 'name') ?? key, 48) || key,
        level: rawLevel !== undefined ? clamp(Math.trunc(rawLevel), 1, COMBAT_ASSIST_LIMITS.maxLevel) : 1,
        profession: sanitizeText(safeOwn(member, 'profession') ?? '', 32),
        online: safeOwn(member, 'online') !== false,
      });
      if (!added.ok) {
        stats.totalRejected += 1;
        return fail(added.code || 'group_full', added.error || 'Could not add member to group.');
      }
      memberMeta.set(key, {
        targetKey: null,
        lastTargetUpdateMs: 0,
        targetStale: false,
      });
    } else {
      // GroupPartyModel entries are frozen; preserve slot order while refreshing profile fields.
      const prevSnap = groupModel.getSnapshot({ now: lastNowMs });
      const prevIdx = prevSnap.members.findIndex((m) => m.key === key);
      const prev = prevIdx >= 0 ? prevSnap.members[prevIdx] : null;
      const wasLeader = prev?.isLeader ?? false;
      const wasMaster = prev?.isMasterLooter ?? false;
      groupModel.removeMember(key);
      const readded = groupModel.addMember({
        key,
        name: safeOwn(member, 'name') !== undefined
          ? (sanitizeText(safeOwn(member, 'name'), 48) || key)
          : (prev?.name ?? key),
        level: rawLevel !== undefined
          ? clamp(Math.trunc(rawLevel), 1, COMBAT_ASSIST_LIMITS.maxLevel)
          : (prev?.level ?? 1),
        profession: safeOwn(member, 'profession') !== undefined
          ? sanitizeText(safeOwn(member, 'profession'), 32)
          : (prev?.profession ?? ''),
        online: safeOwn(member, 'online') !== undefined
          ? Boolean(safeOwn(member, 'online'))
          : (prev?.online ?? true),
      });
      if (readded.ok && prevIdx >= 0) {
        groupModel.moveMember(key, prevIdx);
      }
      if (wasLeader) groupModel.setLeader(key);
      if (wasMaster) groupModel.setLootRule('masterLooter', { masterLooterKey: key });
    }

    if (rawRole !== undefined) {
      assignRole(key, rawRole);
    } else if (safeOwn(member, 'isMainAssist') === true) {
      assignRole(key, 'main');
    } else if (safeOwn(member, 'isSecondaryAssist') === true) {
      assignRole(key, 'secondary');
    }

    if (Object.hasOwn(member, 'target')) {
      const targetVal = member.target;
      if (targetVal === null) {
        const meta = memberMeta.get(key);
        meta.targetKey = null;
        meta.lastTargetUpdateMs = 0;
        meta.targetStale = false;
      } else if (targetVal !== undefined) {
        const res = applyMemberTarget(key, targetVal);
        if (!res.ok) return res;
      }
    }

    syncCombatTargetModel();
    emit();
    const snap = buildSnapshot();
    return ok({
      member: snap.members.find((m) => m.key === key) ?? null,
      groupSize: snap.members.length,
    });
  }

  function removeGroupMember(memberKey) {
    advanceClock();
    if (isPrototypeKey(memberKey) || !isSafeKey(memberKey)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden member key.');
    }
    if (!memberMeta.has(memberKey)) {
      return fail('unknown_member', 'Member is not in the group.');
    }
    groupModel.removeMember(memberKey);
    memberMeta.delete(memberKey);
    if (mainAssistKey === memberKey) mainAssistKey = null;
    if (secondaryAssistKey === memberKey) secondaryAssistKey = null;
    syncCombatTargetModel();
    emit();
    return ok({ removedKey: memberKey, groupSize: memberMeta.size });
  }

  function setMainAssist(memberKey, roleOrOpts = 'main') {
    advanceClock();
    if (memberKey === null) {
      const role = typeof roleOrOpts === 'string'
        ? roleOrOpts
        : (safeOwn(roleOrOpts, 'role') ?? 'main');
      if (role === 'secondary') secondaryAssistKey = null;
      else mainAssistKey = null;
      syncCombatTargetModel();
      emit();
      return ok({ mainAssistKey, secondaryAssistKey });
    }
    if (isPrototypeKey(memberKey) || !isSafeKey(memberKey)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden member key.');
    }
    if (!memberMeta.has(memberKey)) {
      stats.totalRejected += 1;
      return fail('unknown_member', 'Assist designee must be an active group member.');
    }
    const role = typeof roleOrOpts === 'string'
      ? roleOrOpts
      : (safeOwn(roleOrOpts, 'role') ?? 'main');
    if (!ROLE_SET.has(role)) {
      stats.totalRejected += 1;
      return fail('invalid_role', 'Role must be main, secondary, or member.');
    }

    assignRole(memberKey, role);
    syncCombatTargetModel();
    emit();
    return ok({
      role,
      mainAssistKey,
      secondaryAssistKey,
    });
  }

  function applyMemberTarget(memberKey, targetOrNull) {
    const meta = memberMeta.get(memberKey);
    if (targetOrNull === null || targetOrNull === undefined) {
      meta.targetKey = null;
      meta.lastTargetUpdateMs = 0;
      meta.targetStale = false;
      return ok({ memberKey, targetKey: null });
    }

    let tKey = null;
    let payload = null;
    if (typeof targetOrNull === 'string') {
      tKey = targetOrNull;
      payload = {};
    } else if (typeof targetOrNull === 'object') {
      tKey = safeOwn(targetOrNull, 'key');
      payload = targetOrNull;
    } else {
      stats.totalRejected += 1;
      return fail('invalid_target', 'Target must be a key string, object, or null.');
    }

    if (isPrototypeKey(tKey) || !isSafeKey(tKey)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden target key.');
    }
    const numErr = validateTargetNumbers(payload);
    if (numErr) {
      stats.totalRejected += 1;
      return numErr;
    }

    const existing = targets.get(tKey) ?? null;
    const record = makeTargetRecord(tKey, payload, lastNowMs, ++callSeq, existing);
    targets.set(tKey, record);
    enforceTargetCatalogCap();

    meta.targetKey = tKey;
    meta.lastTargetUpdateMs = lastNowMs;
    meta.targetStale = false;
    return ok({ memberKey, targetKey: tKey });
  }

  function setMemberTarget(memberKey, targetOrNull) {
    advanceClock();
    if (isPrototypeKey(memberKey) || !isSafeKey(memberKey)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden member key.');
    }
    if (!memberMeta.has(memberKey)) {
      stats.totalRejected += 1;
      return fail('unknown_member', 'Member is not in the group.');
    }
    const res = applyMemberTarget(memberKey, targetOrNull);
    if (!res.ok) return res;

    syncCombatTargetModel();
    emit();
    const snap = buildSnapshot();
    return ok({
      memberKey,
      targetKey: res.targetKey,
      alignmentPct: snap.alignmentPct,
    });
  }

  function callTarget(targetOrKey, callOpts = {}) {
    advanceClock();
    const cOpts = callOpts && typeof callOpts === 'object' ? callOpts : {};
    let tKey = null;
    let payload = null;
    if (typeof targetOrKey === 'string') {
      tKey = targetOrKey;
      payload = {};
    } else if (targetOrKey && typeof targetOrKey === 'object') {
      tKey = safeOwn(targetOrKey, 'key');
      payload = targetOrKey;
    } else {
      stats.totalRejected += 1;
      return fail('invalid_target', 'Target must be a key string or object.');
    }

    if (isPrototypeKey(tKey) || !isSafeKey(tKey)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden target key.');
    }
    const numErr = validateTargetNumbers(payload);
    if (numErr) {
      stats.totalRejected += 1;
      return numErr;
    }

    const callerKeyRaw = safeOwn(cOpts, 'callerKey') ?? safeOwn(payload, 'calledBy') ?? safeOwn(payload, 'callerKey');
    if (callerKeyRaw !== undefined && callerKeyRaw !== null && (isPrototypeKey(callerKeyRaw) || !isSafeKey(callerKeyRaw))) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden callerKey.');
    }

    const rawMode = safeOwn(cOpts, 'priorityMode');
    if (rawMode !== undefined && !PRIORITY_MODE_SET.has(rawMode)) {
      stats.totalRejected += 1;
      return fail('invalid_priority_mode', 'Unsupported priority mode.');
    }
    if (rawMode !== undefined) {
      priorityMode = rawMode;
    }

    const rawPriority = safeOwn(cOpts, 'priority');
    if (rawPriority !== undefined && !isFiniteNum(rawPriority)) {
      stats.totalRejected += 1;
      return fail('invalid_number', 'Call priority must be a finite number.');
    }

    const mergedPayload = {
      ...payload,
      ...(callerKeyRaw !== undefined && callerKeyRaw !== null ? { calledBy: callerKeyRaw } : {}),
      ...(rawPriority !== undefined ? { priority: rawPriority } : {}),
    };

    const existing = targets.get(tKey) ?? null;
    const isInQueue = focusQueueKeys.includes(tKey);
    if (!isInQueue && focusQueueKeys.length >= maxFocusQueue) {
      // Evict stale/dead or oldest queued entry to keep queue bounded.
      const evictIdx = focusQueueKeys.findIndex((k) => {
        const r = targets.get(k);
        return !r || r.stale || r.dead;
      });
      if (evictIdx >= 0) {
        focusQueueKeys.splice(evictIdx, 1);
      } else {
        stats.totalRejected += 1;
        return fail('queue_full', `Focus queue cannot exceed ${maxFocusQueue} targets.`);
      }
    }

    const record = makeTargetRecord(tKey, mergedPayload, lastNowMs, ++callSeq, existing);
    if (!isInQueue) {
      record.calledAtMs = lastNowMs;
      focusQueueKeys.push(tKey);
    }
    targets.set(tKey, record);
    enforceTargetCatalogCap();

    if (safeOwn(cOpts, 'makeActive') === true || !activeTargetKey || !focusQueueKeys.includes(activeTargetKey)) {
      activeTargetKey = tKey;
    }
    reconcileActiveTarget();

    stats.totalCalls += 1;
    recordHistory('call', tKey, { calledBy: record.calledBy, priorityMode });

    syncCombatTargetModel();
    emit();
    const snap = buildSnapshot();
    const targetView = snap.focusQueue.find((t) => t.key === tKey) ?? null;
    return ok({ target: targetView, activeTargetKey: snap.activeTargetKey, priorityMode: snap.priorityMode });
  }

  function cyclePriorityTarget(modeOrOpts) {
    advanceClock();
    let requestedMode;
    let shouldAdvance = false;
    let step = 1;

    if (typeof modeOrOpts === 'string') {
      requestedMode = modeOrOpts;
    } else if (modeOrOpts && typeof modeOrOpts === 'object') {
      const m = safeOwn(modeOrOpts, 'mode') ?? safeOwn(modeOrOpts, 'priorityMode');
      if (m !== undefined) requestedMode = m;
      const rawStep = safeOwn(modeOrOpts, 'step');
      if (rawStep !== undefined) {
        if (!isFiniteNum(rawStep)) {
          stats.totalRejected += 1;
          return fail('invalid_number', 'Cycle step must be a finite integer.');
        }
        step = Math.trunc(rawStep);
        shouldAdvance = true;
      } else if (safeOwn(modeOrOpts, 'advance') === true || m === undefined) {
        shouldAdvance = true;
      }
    } else if (modeOrOpts === undefined || modeOrOpts === null) {
      shouldAdvance = true;
    } else {
      stats.totalRejected += 1;
      return fail('invalid_priority_mode', 'Invalid priority cycle argument.');
    }

    if (requestedMode !== undefined) {
      if (!PRIORITY_MODE_SET.has(requestedMode)) {
        stats.totalRejected += 1;
        return fail('invalid_priority_mode', `Priority mode must be one of: ${ASSIST_PRIORITY_MODES.join(', ')}.`);
      }
      priorityMode = requestedMode;
    }

    const sorted = getSortedQueueRecords(priorityMode);
    const selectable = sorted.filter((t) => !t.stale && t.alive);
    const pool = selectable.length > 0 ? selectable : sorted;

    let selectedIndex = -1;
    if (pool.length === 0) {
      activeTargetKey = null;
    } else if (shouldAdvance) {
      const curIdx = pool.findIndex((t) => t.key === activeTargetKey);
      const base = curIdx >= 0 ? curIdx : -1;
      selectedIndex = ((base + step) % pool.length + pool.length) % pool.length;
      activeTargetKey = pool[selectedIndex].key;
    } else {
      selectedIndex = 0;
      activeTargetKey = pool[0].key;
    }

    stats.totalCycles += 1;
    if (activeTargetKey) {
      recordHistory('cycle', activeTargetKey, { priorityMode });
    }

    syncCombatTargetModel();
    emit();
    const snap = buildSnapshot();
    const targetView = activeTargetKey
      ? (snap.focusQueue.find((t) => t.key === activeTargetKey) ?? null)
      : null;

    return ok({
      priorityMode,
      index: selectedIndex,
      activeTargetKey,
      target: targetView,
      focusQueue: snap.focusQueue,
    });
  }

  function recordTargetHp(targetKey, currentHpOrObj, maxHpOrOpts, maybeOpts) {
    advanceClock();
    if (isPrototypeKey(targetKey) || !isSafeKey(targetKey)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden target key.');
    }

    let payload;
    if (currentHpOrObj && typeof currentHpOrObj === 'object') {
      const cur = safeOwn(currentHpOrObj, 'hp') ?? safeOwn(currentHpOrObj, 'currentHp') ?? safeOwn(currentHpOrObj, 'current');
      const max = safeOwn(currentHpOrObj, 'maxHp') ?? safeOwn(currentHpOrObj, 'maxHealth') ?? safeOwn(currentHpOrObj, 'max');
      payload = {
        ...currentHpOrObj,
        ...(cur !== undefined ? { hp: cur } : {}),
        ...(max !== undefined ? { maxHp: max } : {}),
      };
    } else {
      const extra = maybeOpts && typeof maybeOpts === 'object'
        ? maybeOpts
        : (maxHpOrOpts && typeof maxHpOrOpts === 'object' ? maxHpOrOpts : {});
      const maxVal = (maxHpOrOpts !== undefined && typeof maxHpOrOpts !== 'object')
        ? maxHpOrOpts
        : undefined;
      payload = {
        ...extra,
        hp: currentHpOrObj,
        ...(maxVal !== undefined ? { maxHp: maxVal } : {}),
      };
    }

    if (!Object.hasOwn(payload, 'hp') || !isFiniteNum(payload.hp) || payload.hp < 0) {
      stats.totalRejected += 1;
      return fail('invalid_number', 'currentHp must be a finite non-negative number.');
    }
    const numErr = validateTargetNumbers(payload);
    if (numErr) {
      stats.totalRejected += 1;
      return numErr;
    }

    const existing = targets.get(targetKey) ?? null;
    const record = makeTargetRecord(targetKey, payload, lastNowMs, ++callSeq, existing);
    targets.set(targetKey, record);
    enforceTargetCatalogCap();

    reconcileActiveTarget();
    stats.totalHpUpdates += 1;

    syncCombatTargetModel();
    emit();
    const snap = buildSnapshot();
    const targetView = snap.targets.find((t) => t.key === targetKey) ?? null;
    return ok({
      target: targetView,
      activeTargetKey: snap.activeTargetKey,
    });
  }

  function clearTarget(targetKeyOrOpts) {
    advanceClock();
    if (targetKeyOrOpts && typeof targetKeyOrOpts === 'object' && safeOwn(targetKeyOrOpts, 'all') === true) {
      const clearedCount = focusQueueKeys.length;
      focusQueueKeys.length = 0;
      activeTargetKey = null;
      for (const meta of memberMeta.values()) {
        meta.targetKey = null;
        meta.lastTargetUpdateMs = 0;
        meta.targetStale = false;
      }
      stats.totalTargetsCleared += clearedCount;
      recordHistory('clear_all', null, { clearedCount });
      syncCombatTargetModel();
      emit();
      return ok({ clearedCount, clearedMembers: memberMeta.size });
    }

    const targetKey = targetKeyOrOpts === undefined || targetKeyOrOpts === null
      ? activeTargetKey
      : targetKeyOrOpts;

    if (targetKey === null) {
      return ok({ removedKey: null, clearedMembers: 0 });
    }
    if (isPrototypeKey(targetKey) || !isSafeKey(targetKey)) {
      stats.totalRejected += 1;
      return fail('invalid_key', 'Invalid or forbidden target key.');
    }

    const qIdx = focusQueueKeys.indexOf(targetKey);
    const hadQueue = qIdx >= 0;
    if (hadQueue) focusQueueKeys.splice(qIdx, 1);

    let clearedMembers = 0;
    for (const meta of memberMeta.values()) {
      if (meta.targetKey === targetKey) {
        meta.targetKey = null;
        meta.lastTargetUpdateMs = 0;
        meta.targetStale = false;
        clearedMembers += 1;
      }
    }

    const hadTarget = targets.delete(targetKey);
    if (activeTargetKey === targetKey) {
      activeTargetKey = null;
      reconcileActiveTarget();
    }

    if (hadQueue || hadTarget || clearedMembers > 0) {
      stats.totalTargetsCleared += 1;
      recordHistory('clear', targetKey, { clearedMembers });
    }

    syncCombatTargetModel();
    emit();
    return ok({
      removedKey: targetKey,
      removed: hadQueue || hadTarget,
      clearedMembers,
      activeTargetKey,
    });
  }

  function tick(nowMs) {
    const prevNow = lastNowMs;
    if (nowMs !== undefined && !isFiniteNum(nowMs)) {
      stats.totalRejected += 1;
      return fail('invalid_timestamp', 'tick(nowMs) requires a finite number.');
    }
    const clamped = nowMs !== undefined && nowMs < prevNow;
    const effectiveNow = advanceClock(nowMs);

    const expiredTargets = [];
    for (let i = focusQueueKeys.length - 1; i >= 0; i -= 1) {
      const k = focusQueueKeys[i];
      const rec = targets.get(k);
      if (!rec) {
        focusQueueKeys.splice(i, 1);
        continue;
      }
      if (effectiveNow - rec.lastSeenMs >= targetStaleMs) {
        rec.stale = true;
        focusQueueKeys.splice(i, 1);
        expiredTargets.push(k);
        stats.totalStaleTargetsExpired += 1;
        recordHistory('stale_expired', k);
      }
    }

    const staleMembers = [];
    for (const [mKey, meta] of memberMeta.entries()) {
      if (!meta.targetKey || meta.targetStale) continue;
      if (effectiveNow - meta.lastTargetUpdateMs >= memberStaleMs) {
        meta.targetStale = true;
        staleMembers.push(mKey);
        stats.totalStaleMembers += 1;
      }
    }

    const prevActive = activeTargetKey;
    reconcileActiveTarget();
    const changed = expiredTargets.length > 0
      || staleMembers.length > 0
      || prevActive !== activeTargetKey
      || effectiveNow !== prevNow;

    if (changed) {
      syncCombatTargetModel();
      emit();
    }

    return ok({
      nowMs: effectiveNow,
      clamped,
      expiredTargets: Object.freeze(expiredTargets.sort(compareText)),
      staleMembers: Object.freeze(staleMembers.sort(compareText)),
      activeTargetKey,
    });
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    if (!subscribers.has(listener) && subscribers.size >= maxSubscribers) {
      stats.totalRejected += 1;
      return () => {};
    }
    subscribers.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(listener);
    };
  }

  function reset() {
    advanceClock();
    const currentMembers = [...memberMeta.keys()];
    for (let i = 0; i < currentMembers.length; i += 1) {
      groupModel.removeMember(currentMembers[i]);
    }
    memberMeta.clear();
    targets.clear();
    focusQueueKeys.length = 0;
    history.length = 0;
    targetModel.clearAll();
    mainAssistKey = null;
    secondaryAssistKey = null;
    activeTargetKey = null;
    priorityMode = defaultPriorityMode;
    callSeq = 0;
    stats = {
      totalCalls: 0,
      totalCycles: 0,
      totalHpUpdates: 0,
      totalTargetsCleared: 0,
      totalStaleTargetsExpired: 0,
      totalStaleMembers: 0,
      totalRejected: 0,
    };
    emit();
    return ok({ nowMs: lastNowMs });
  }

  return Object.freeze({
    syncGroupMember,
    removeGroupMember,
    setMainAssist,
    setMemberTarget,
    callTarget,
    cyclePriorityTarget,
    recordTargetHp,
    clearTarget,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

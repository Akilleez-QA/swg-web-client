// Live Heroic Instances, Group Lockout Timers & Boss Encounters runtime.
// Pure, zero-host-path ESM (browser/Node-safe, zero runtime host deps) reusing existing
// lib/parity exports:
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/ui-mediators-wave2.js (GroupPartyModel, SWG_GROUP_LIMITS)
//   - lib/parity/index.js (UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary)
//
// Models classic SWG Source heroic encounters:
//   Axkva Min, IG-88, Tusken Army, Exar Kun, Star Destroyer, Echo Base.

import { SAFE_KEY_RE } from './ui-mediators.js';
import { GroupPartyModel, SWG_GROUP_LIMITS } from './ui-mediators-wave2.js';
import { UI_MEDIATOR_MODEL_NAMES, getParityCoverageSummary } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const HOUR_MS = 60 * 60 * 1000;

export const HEROIC_LOCKOUT_LIMITS = Object.freeze({
  minGroupSize: 1,
  maxGroupSize: SWG_GROUP_LIMITS.maxSize,
  maxTokenTypes: 32,
  maxTokenQty: 1_000_000,
  maxLedgerEntries: 256,
  maxAlerts: 64,
  maxSubscribers: 64,
  maxLockoutDurationMs: 7 * 24 * HOUR_MS,
  maxLabelLength: 80,
});

export const HEROIC_TOKEN_TYPES = Object.freeze([
  Object.freeze({ id: 'axkva_min', label: 'Axkva Min Token' }),
  Object.freeze({ id: 'ig88', label: 'IG-88 Token' }),
  Object.freeze({ id: 'tusken_army', label: 'Tusken Army Token' }),
  Object.freeze({ id: 'exar_kun', label: 'Exar Kun Token' }),
  Object.freeze({ id: 'star_destroyer', label: 'Star Destroyer Token' }),
  Object.freeze({ id: 'echo_base', label: 'Echo Base Token' }),
  Object.freeze({ id: 'heroic_commendation', label: 'Heroic Commendation' }),
]);

const TOKEN_LABEL_MAP = new Map(HEROIC_TOKEN_TYPES.map((t) => [t.id, t.label]));

export const HEROIC_INSTANCES = Object.freeze([
  Object.freeze({
    id: 'axkva_min',
    name: 'Axkva Min',
    planet: 'Dathomir',
    zone: 'Nightsister Stronghold',
    minLevel: 85,
    minGroupSize: 4,
    maxGroupSize: SWG_GROUP_LIMITS.maxSize,
    lockoutDurationMs: 18 * HOUR_MS,
    tokenType: 'axkva_min',
    phases: Object.freeze([
      Object.freeze({
        index: 0,
        name: 'Outer Courtyard',
        objectives: Object.freeze([
          Object.freeze({ id: 'axkva_clear_sentries', label: 'Defeat Nightsister Sentries' }),
        ]),
        boss: Object.freeze({
          id: 'boss_nandina',
          name: 'Nandina',
          mechanics: Object.freeze(['Poison Nova', 'Shadow Step']),
        }),
      }),
      Object.freeze({
        index: 1,
        name: 'Ritual Chamber',
        objectives: Object.freeze([
          Object.freeze({ id: 'axkva_disrupt_altar', label: 'Disrupt Dark Force Altar' }),
        ]),
        boss: Object.freeze({
          id: 'boss_kimaru',
          name: 'Kimaru',
          mechanics: Object.freeze(['Force Drain', 'Nightsister Summons']),
        }),
      }),
      Object.freeze({
        index: 2,
        name: 'Inner Sanctum',
        objectives: Object.freeze([
          Object.freeze({ id: 'axkva_banish_guardian', label: 'Banish Rancor Guardian' }),
        ]),
        boss: Object.freeze({
          id: 'boss_axkva_min',
          name: 'Axkva Min',
          mechanics: Object.freeze(['Soul Sever', 'Mind Blast', 'Force Whirlwind']),
        }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'ig88',
    name: 'IG-88',
    planet: 'Lok',
    zone: 'Droid Factory',
    minLevel: 80,
    minGroupSize: 2,
    maxGroupSize: SWG_GROUP_LIMITS.maxSize,
    lockoutDurationMs: 4 * HOUR_MS,
    tokenType: 'ig88',
    phases: Object.freeze([
      Object.freeze({
        index: 0,
        name: 'Factory Floor',
        objectives: Object.freeze([
          Object.freeze({ id: 'ig88_disable_conduits', label: 'Disable Assembly Conduits' }),
        ]),
        boss: Object.freeze({
          id: 'boss_ig88_droidekas',
          name: 'Overclocked Droideka Pack',
          mechanics: Object.freeze(['Shield Overload', 'Suppressing Fire']),
        }),
      }),
      Object.freeze({
        index: 1,
        name: 'Defense Matrix',
        objectives: Object.freeze([
          Object.freeze({ id: 'ig88_override_turrets', label: 'Override Defense Turrets' }),
        ]),
        boss: Object.freeze({
          id: 'boss_ig88_sbd',
          name: 'Assault Super Battle Droid',
          mechanics: Object.freeze(['Rocket Barrage', 'EMP Pulse']),
        }),
      }),
      Object.freeze({
        index: 2,
        name: 'Core Chamber',
        objectives: Object.freeze([
          Object.freeze({ id: 'ig88_breach_core', label: 'Breach Security Core' }),
        ]),
        boss: Object.freeze({
          id: 'boss_ig88',
          name: 'IG-88',
          mechanics: Object.freeze(['Flamethrower Sweep', 'Gas Grenade', 'Target Lock']),
        }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'tusken_army',
    name: 'Tusken Army',
    planet: 'Tatooine',
    zone: 'Mos Espa Siege',
    minLevel: 80,
    minGroupSize: 4,
    maxGroupSize: SWG_GROUP_LIMITS.maxSize,
    lockoutDurationMs: 6 * HOUR_MS,
    tokenType: 'tusken_army',
    phases: Object.freeze([
      Object.freeze({
        index: 0,
        name: 'City Gates',
        objectives: Object.freeze([
          Object.freeze({ id: 'tusken_defend_gate', label: 'Hold the Mos Espa Gate' }),
        ]),
        boss: Object.freeze({
          id: 'boss_tusken_warlord',
          name: 'Tusken Warlord',
          mechanics: Object.freeze(['Cleave', 'Rallying Cry']),
        }),
      }),
      Object.freeze({
        index: 1,
        name: 'Market District',
        objectives: Object.freeze([
          Object.freeze({ id: 'tusken_clear_raiders', label: 'Clear Raiding Parties' }),
        ]),
        boss: Object.freeze({
          id: 'boss_tusken_king',
          name: 'Tusken King',
          mechanics: Object.freeze(['Bantha Stampede', 'Sandstorm']),
        }),
      }),
      Object.freeze({
        index: 2,
        name: 'Grand Plaza',
        objectives: Object.freeze([
          Object.freeze({ id: 'tusken_secure_plaza', label: 'Secure Grand Plaza' }),
        ]),
        boss: Object.freeze({
          id: 'boss_kav_golder',
          name: 'Kav Golder',
          mechanics: Object.freeze(['Sniper Volley', 'Thermal Detonator', 'Artillery Strike']),
        }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'exar_kun',
    name: 'Exar Kun',
    planet: 'Yavin 4',
    zone: 'Temple of Exar Kun',
    minLevel: 85,
    minGroupSize: 4,
    maxGroupSize: SWG_GROUP_LIMITS.maxSize,
    lockoutDurationMs: 18 * HOUR_MS,
    tokenType: 'exar_kun',
    phases: Object.freeze([
      Object.freeze({
        index: 0,
        name: 'Temple Approach',
        objectives: Object.freeze([
          Object.freeze({ id: 'exar_open_seal', label: 'Break Temple Ward Seal' }),
        ]),
        boss: Object.freeze({
          id: 'boss_caretaker',
          name: 'Ancient Caretaker',
          mechanics: Object.freeze(['Sith Lightning', 'Ward Pulse']),
        }),
      }),
      Object.freeze({
        index: 1,
        name: 'Hall of Echoes',
        objectives: Object.freeze([
          Object.freeze({ id: 'exar_silence_echoes', label: 'Silence Force Echoes' }),
        ]),
        boss: Object.freeze({
          id: 'boss_minder',
          name: 'The Minder',
          mechanics: Object.freeze(['Telekinetic Throw', 'Spirit Split']),
        }),
      }),
      Object.freeze({
        index: 2,
        name: 'Sith Sanctum',
        objectives: Object.freeze([
          Object.freeze({ id: 'exar_confront_spirit', label: 'Confront the Sith Spirit' }),
        ]),
        boss: Object.freeze({
          id: 'boss_exar_kun',
          name: 'Exar Kun',
          mechanics: Object.freeze(['Dark Force Vortex', 'Mind Control', 'Sith Rage']),
        }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'star_destroyer',
    name: 'Star Destroyer',
    planet: 'Deep Orbital',
    zone: 'ISD Blackguard',
    minLevel: 85,
    minGroupSize: 4,
    maxGroupSize: SWG_GROUP_LIMITS.maxSize,
    lockoutDurationMs: 20 * HOUR_MS,
    tokenType: 'star_destroyer',
    phases: Object.freeze([
      Object.freeze({
        index: 0,
        name: 'Hangar Bay',
        objectives: Object.freeze([
          Object.freeze({ id: 'isd_secure_hangar', label: 'Secure Hangar Controls' }),
        ]),
        boss: Object.freeze({
          id: 'boss_hangar_commander',
          name: 'Hangar Commander',
          mechanics: Object.freeze(['Reinforcement Wave', 'Blast Door Seal']),
        }),
      }),
      Object.freeze({
        index: 1,
        name: 'Reactor Deck',
        objectives: Object.freeze([
          Object.freeze({ id: 'isd_stabilize_reactor', label: 'Override Reactor Dampeners' }),
        ]),
        boss: Object.freeze({
          id: 'boss_blackguard_warden',
          name: 'Blackguard Warden',
          mechanics: Object.freeze(['Ion Surge', 'Plasma Vent']),
        }),
      }),
      Object.freeze({
        index: 2,
        name: 'Command Bridge',
        objectives: Object.freeze([
          Object.freeze({ id: 'isd_breach_bridge', label: 'Breach Command Bridge' }),
        ]),
        boss: Object.freeze({
          id: 'boss_blackguard_admiral',
          name: 'Blackguard Admiral',
          mechanics: Object.freeze(['Orbital Strike', 'Tactical Retreat', 'Shield Sync']),
        }),
      }),
    ]),
  }),
  Object.freeze({
    id: 'echo_base',
    name: 'Echo Base',
    planet: 'Hoth',
    zone: 'Rebel Echo Base',
    minLevel: 90,
    minGroupSize: 4,
    maxGroupSize: SWG_GROUP_LIMITS.maxSize,
    lockoutDurationMs: 20 * HOUR_MS,
    tokenType: 'echo_base',
    phases: Object.freeze([
      Object.freeze({
        index: 0,
        name: 'Frozen Trench',
        objectives: Object.freeze([
          Object.freeze({ id: 'echo_breach_trench', label: 'Clear the South Trench' }),
        ]),
        boss: Object.freeze({
          id: 'boss_trench_commander',
          name: 'Trench Commander',
          mechanics: Object.freeze(['Blizzard Gust', 'Turret Focus']),
        }),
      }),
      Object.freeze({
        index: 1,
        name: 'Shield Generator',
        objectives: Object.freeze([
          Object.freeze({ id: 'echo_disable_shields', label: 'Disable Shield Generator' }),
        ]),
        boss: Object.freeze({
          id: 'boss_walker_captain',
          name: 'Walker Strike Captain',
          mechanics: Object.freeze(['Concussion Barrage', 'Cryo Beam']),
        }),
      }),
      Object.freeze({
        index: 2,
        name: 'Command Hangar',
        objectives: Object.freeze([
          Object.freeze({ id: 'echo_capture_hangar', label: 'Capture Evacuation Hangar' }),
        ]),
        boss: Object.freeze({
          id: 'boss_echo_commander',
          name: 'Echo Base Commander',
          mechanics: Object.freeze(['Airstrike', 'Triage Protocol', 'Last Stand']),
        }),
      }),
    ]),
  }),
]);

const INSTANCE_MAP = new Map(HEROIC_INSTANCES.map((inst) => [inst.id, inst]));
const WIRED_MODELS = Object.freeze(
  UI_MEDIATOR_MODEL_NAMES.includes('GroupPartyModel')
    ? ['GroupPartyModel']
    : [],
);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
    return Object.freeze(value);
  }
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i += 1) {
    deepFreeze(value[names[i]]);
  }
  return Object.freeze(value);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

const MAX_SAFE_TIMESTAMP_MS = Number.MAX_SAFE_INTEGER - HEROIC_LOCKOUT_LIMITS.maxLockoutDurationMs;

function isFiniteNonNeg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SAFE_TIMESTAMP_MS;
}

function sanitizeText(input, maxLen = HEROIC_LOCKOUT_LIMITS.maxLabelLength, fallback = '') {
  if (typeof input !== 'string') {
    if (typeof input === 'number' || typeof input === 'boolean') {
      input = String(input);
    } else {
      return fallback;
    }
  }
  const cleaned = input
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function compareText(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function computeLockoutView(lockout, durationMs, nowMs) {
  if (!lockout || lockout.expiresAtMs === null || nowMs >= lockout.expiresAtMs) {
    return {
      locked: false,
      startedAtMs: null,
      expiresAtMs: null,
      durationMs,
      remainingMs: 0,
      progress: 0,
    };
  }
  const remainingMs = Math.max(0, lockout.expiresAtMs - nowMs);
  const effectiveDuration = Math.max(1, lockout.durationMs || durationMs);
  const rawProgress = remainingMs / effectiveDuration;
  const progress = Math.max(0, Math.min(1, rawProgress));
  return {
    locked: true,
    startedAtMs: lockout.startedAtMs,
    expiresAtMs: lockout.expiresAtMs,
    durationMs: effectiveDuration,
    remainingMs,
    progress,
  };
}

function evaluateGroupReadiness(def, groupSnap, invalidCount = 0) {
  const members = groupSnap?.members ?? [];
  const memberCount = members.length;
  const onlineCount = members.reduce((sum, m) => sum + (m.online ? 1 : 0), 0);
  const levelReadyCount = members.reduce((sum, m) => sum + (m.level >= def.minLevel ? 1 : 0), 0);
  const issues = [];

  if (invalidCount > 0) issues.push('invalid_roster_entry');
  if (memberCount === 0) issues.push('no_members');
  else if (memberCount < def.minGroupSize) issues.push('insufficient_members');
  if (memberCount > 0 && onlineCount < memberCount) issues.push('member_offline');
  if (memberCount > 0 && levelReadyCount < memberCount) issues.push('underleveled_member');
  if (memberCount > def.maxGroupSize) issues.push('group_over_capacity');

  const ready = memberCount >= def.minGroupSize
    && memberCount <= def.maxGroupSize
    && onlineCount >= def.minGroupSize
    && levelReadyCount === memberCount
    && invalidCount === 0;

  return {
    ready,
    memberCount,
    onlineCount,
    levelReadyCount,
    minGroupSize: def.minGroupSize,
    maxGroupSize: def.maxGroupSize,
    minLevel: def.minLevel,
    issues,
  };
}

function makeFreshLockout(durationMs) {
  return {
    startedAtMs: null,
    expiresAtMs: null,
    durationMs,
  };
}

function resolveDurationOverrides(raw) {
  const map = new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return map;
  for (const key of Object.keys(raw)) {
    if (!isSafeKey(key) || !INSTANCE_MAP.has(key)) continue;
    const val = raw[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0 && val <= HEROIC_LOCKOUT_LIMITS.maxLockoutDurationMs) {
      map.set(key, Math.trunc(val));
    }
  }
  return map;
}

export function createHeroicInstanceLockoutsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.clock === 'function'
    ? options.clock
    : (typeof options.now === 'function' ? options.now : null);
  const enforceReadiness = options.enforceReadiness === true;
  const maxLedgerEntries = typeof options.maxLedgerEntries === 'number' && Number.isInteger(options.maxLedgerEntries) && options.maxLedgerEntries > 0
    ? Math.min(HEROIC_LOCKOUT_LIMITS.maxLedgerEntries, options.maxLedgerEntries)
    : HEROIC_LOCKOUT_LIMITS.maxLedgerEntries;
  const maxAlerts = typeof options.maxAlerts === 'number' && Number.isInteger(options.maxAlerts) && options.maxAlerts > 0
    ? Math.min(HEROIC_LOCKOUT_LIMITS.maxAlerts, options.maxAlerts)
    : HEROIC_LOCKOUT_LIMITS.maxAlerts;
  const maxTokenTypes = typeof options.maxTokenTypes === 'number' && Number.isInteger(options.maxTokenTypes) && options.maxTokenTypes > 0
    ? Math.min(HEROIC_LOCKOUT_LIMITS.maxTokenTypes, options.maxTokenTypes)
    : HEROIC_LOCKOUT_LIMITS.maxTokenTypes;
  const maxTokenQty = typeof options.maxTokenQty === 'number' && Number.isInteger(options.maxTokenQty) && options.maxTokenQty > 0
    ? Math.min(HEROIC_LOCKOUT_LIMITS.maxTokenQty, options.maxTokenQty)
    : HEROIC_LOCKOUT_LIMITS.maxTokenQty;
  const durationOverrides = resolveDurationOverrides(options.lockoutDurations);
  const paritySummary = getParityCoverageSummary();

  function initialTime() {
    if (isFiniteNonNeg(options.initialNowMs)) return options.initialNowMs;
    if (clockFn) {
      const sample = clockFn();
      if (isFiniteNonNeg(sample)) return sample;
    }
    return 0;
  }

  let currentNowMs = initialTime();
  let selectedInstanceId = HEROIC_INSTANCES[0].id;
  let activeRun = null;
  let groupModel = new GroupPartyModel({ clock: () => currentNowMs });
  let lastInvalidRosterCount = 0;
  let alertSeq = 0;
  let ledgerSeq = 0;

  const lockouts = new Map();
  const clears = new Map();
  const tokenTotals = new Map();
  let tokenLedger = [];
  const subscribers = new Set();

  let stats = {
    totalRunsStarted: 0,
    totalRunsCompleted: 0,
    totalBossesDefeated: 0,
    totalObjectivesCompleted: 0,
    totalLockoutsExpired: 0,
    totalLockoutsReset: 0,
    rejectedOperations: 0,
  };

  function durationFor(instId) {
    return durationOverrides.get(instId) ?? INSTANCE_MAP.get(instId).lockoutDurationMs;
  }

  function initInstanceMaps() {
    lockouts.clear();
    clears.clear();
    for (const def of HEROIC_INSTANCES) {
      lockouts.set(def.id, makeFreshLockout(durationFor(def.id)));
      clears.set(def.id, 0);
    }
  }

  initInstanceMaps();

  function readNow(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (!isFiniteNonNeg(explicitNowMs)) return currentNowMs;
      return explicitNowMs;
    }
    if (clockFn) {
      const sample = clockFn();
      if (isFiniteNonNeg(sample) && sample >= currentNowMs) {
        currentNowMs = sample;
      }
    }
    return currentNowMs;
  }

  function expireLockoutsAt(nowMs) {
    const expired = [];
    if (!isFiniteNonNeg(nowMs)) return expired;
    for (const [id, entry] of lockouts) {
      if (entry.expiresAtMs !== null && Number.isFinite(entry.expiresAtMs) && nowMs >= entry.expiresAtMs) {
        entry.startedAtMs = null;
        entry.expiresAtMs = null;
        stats.totalLockoutsExpired += 1;
        expired.push(id);
      }
    }
    return expired;
  }

  function pushAlert(kind, message, bossId = null, phaseIndex = null, atMs = currentNowMs) {
    if (!activeRun) return;
    alertSeq += 1;
    activeRun.alerts.push({
      seq: alertSeq,
      kind,
      message: sanitizeText(message, 120),
      bossId,
      phaseIndex,
      atMs,
    });
    if (activeRun.alerts.length > maxAlerts) {
      activeRun.alerts.splice(0, activeRun.alerts.length - maxAlerts);
    }
  }

  function buildSnapshot(overrideNowMs) {
    const t = overrideNowMs !== undefined ? overrideNowMs : readNow();
    const instances = HEROIC_INSTANCES.map((def) => {
      const lockoutState = lockouts.get(def.id);
      const lockout = computeLockoutView(lockoutState, durationFor(def.id), t);
      return {
        id: def.id,
        name: def.name,
        planet: def.planet,
        zone: def.zone,
        minLevel: def.minLevel,
        minGroupSize: def.minGroupSize,
        maxGroupSize: def.maxGroupSize,
        tokenType: def.tokenType,
        totalPhases: def.phases.length,
        clears: clears.get(def.id) ?? 0,
        lockout,
      };
    });

    let activeRunView = null;
    if (activeRun) {
      const def = INSTANCE_MAP.get(activeRun.instanceId);
      const groupSnap = groupModel.getSnapshot({ now: t });
      const readiness = evaluateGroupReadiness(def, groupSnap, lastInvalidRosterCount);
      activeRunView = {
        instanceId: activeRun.instanceId,
        name: def.name,
        planet: def.planet,
        zone: def.zone,
        status: activeRun.status,
        startedAtMs: activeRun.startedAtMs,
        completedAtMs: activeRun.completedAtMs,
        phaseIndex: activeRun.phaseIndex,
        totalPhases: def.phases.length,
        phaseName: def.phases[Math.min(activeRun.phaseIndex, def.phases.length - 1)].name,
        objectives: activeRun.objectives.map((o) => ({ ...o })),
        bosses: activeRun.bosses.map((b) => ({
          id: b.id,
          phase: b.phase,
          name: b.name,
          state: b.state,
          defeatedAtMs: b.defeatedAtMs,
          mechanics: [...b.mechanics],
        })),
        alerts: activeRun.alerts.map((a) => ({ ...a })),
        readiness,
        roster: groupSnap.members.map((m) => ({ ...m })),
      };
    }

    const totals = [...tokenTotals.entries()]
      .sort(([a], [b]) => compareText(a, b))
      .map(([tokenType, balance]) => ({
        tokenType,
        label: TOKEN_LABEL_MAP.get(tokenType) ?? tokenType,
        balance,
      }));
    const totalTokens = totals.reduce((sum, item) => sum + item.balance, 0);

    return deepFreeze({
      nowMs: t,
      selectedInstanceId,
      instances,
      activeRun: activeRunView,
      tokenLedger: {
        totals,
        totalTokens,
        entries: tokenLedger.map((entry) => ({ ...entry })),
      },
      wiredModels: [...WIRED_MODELS],
      paritySummary: { ...paritySummary },
      stats: { ...stats },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function reject(error, extra = {}) {
    stats.rejectedOperations += 1;
    return deepFreeze({ ok: false, error, ...extra });
  }

  function advancePhaseIfReady(atMs) {
    if (!activeRun || activeRun.status !== 'active') return;
    const def = INSTANCE_MAP.get(activeRun.instanceId);

    const allObjectivesDone = activeRun.objectives.every((o) => o.completed);
    const allBossesDone = activeRun.bosses.every((b) => b.state === 'defeated');
    if (allObjectivesDone && allBossesDone) {
      activeRun.status = 'completed';
      activeRun.completedAtMs = atMs;
      activeRun.phaseIndex = def.phases.length - 1;
      clears.set(def.id, (clears.get(def.id) ?? 0) + 1);
      stats.totalRunsCompleted += 1;
      pushAlert('run_complete', `${def.name} cleared!`, null, activeRun.phaseIndex, atMs);
      return;
    }

    let nextPhase = def.phases.length - 1;
    for (let p = 0; p < def.phases.length; p += 1) {
      const phaseObjectivesDone = activeRun.objectives
        .filter((o) => o.phase === p)
        .every((o) => o.completed);
      const phaseBossesDone = activeRun.bosses
        .filter((b) => b.phase === p)
        .every((b) => b.state === 'defeated');
      if (!phaseObjectivesDone || !phaseBossesDone) {
        nextPhase = p;
        break;
      }
    }

    if (nextPhase !== activeRun.phaseIndex) {
      activeRun.phaseIndex = nextPhase;
      for (const boss of activeRun.bosses) {
        if (boss.phase === nextPhase && boss.state === 'waiting') {
          boss.state = 'active';
          const mechHint = boss.mechanics[0] ?? 'Special Attack';
          pushAlert(
            'mechanic',
            `${boss.name} engaged — watch for ${mechHint}.`,
            boss.id,
            nextPhase,
            atMs,
          );
        }
      }
    }
  }

  function selectInstance(id) {
    if (!isSafeKey(id) || !INSTANCE_MAP.has(id)) {
      return reject('invalid_instance');
    }
    selectedInstanceId = id;
    notify();
    return deepFreeze({ ok: true, instanceId: id });
  }

  function startRun(instanceId, roster) {
    if (!isSafeKey(instanceId) || !INSTANCE_MAP.has(instanceId)) {
      return reject('invalid_instance');
    }
    const t = readNow();
    expireLockoutsAt(t);

    const def = INSTANCE_MAP.get(instanceId);
    const lockoutEntry = lockouts.get(instanceId);
    const existingLockout = computeLockoutView(lockoutEntry, durationFor(instanceId), t);
    if (existingLockout.locked) {
      return reject('instance_locked', {
        instanceId,
        remainingMs: existingLockout.remainingMs,
        expiresAtMs: existingLockout.expiresAtMs,
      });
    }

    const candidateGroup = new GroupPartyModel({ clock: () => t });
    let invalidCount = 0;
    if (roster !== undefined) {
      if (!Array.isArray(roster)) {
        return reject('invalid_roster');
      }
      for (const rawMember of roster) {
        if (!rawMember || typeof rawMember !== 'object' || Array.isArray(rawMember)) {
          invalidCount += 1;
          continue;
        }
        if (!isSafeKey(rawMember.key)) {
          invalidCount += 1;
          continue;
        }
        if (rawMember.level !== undefined && (typeof rawMember.level !== 'number' || !Number.isFinite(rawMember.level) || rawMember.level < 1)) {
          invalidCount += 1;
          continue;
        }
        const added = candidateGroup.addMember({
          key: rawMember.key,
          name: sanitizeText(rawMember.name ?? rawMember.key, 48, rawMember.key),
          level: rawMember.level === undefined ? def.minLevel : Math.trunc(rawMember.level),
          profession: sanitizeText(rawMember.profession ?? '', 32, ''),
          online: rawMember.online !== false,
        });
        if (!added.ok) invalidCount += 1;
      }
    }

    const groupSnap = candidateGroup.getSnapshot({ now: t });
    const readiness = evaluateGroupReadiness(def, groupSnap, invalidCount);
    if (enforceReadiness && !readiness.ready) {
      return reject('group_not_ready', { instanceId, readiness });
    }

    groupModel = candidateGroup;
    lastInvalidRosterCount = invalidCount;
    selectedInstanceId = instanceId;

    const objectives = [];
    const bosses = [];
    for (const phase of def.phases) {
      for (const obj of phase.objectives) {
        objectives.push({
          id: obj.id,
          phase: phase.index,
          label: obj.label,
          completed: false,
          completedAtMs: null,
        });
      }
      bosses.push({
        id: phase.boss.id,
        phase: phase.index,
        name: phase.boss.name,
        state: phase.index === 0 ? 'active' : 'waiting',
        defeatedAtMs: null,
        mechanics: [...phase.boss.mechanics],
      });
    }

    activeRun = {
      instanceId,
      status: 'active',
      startedAtMs: t,
      completedAtMs: null,
      phaseIndex: 0,
      objectives,
      bosses,
      alerts: [],
    };

    const openingBoss = bosses[0];
    if (openingBoss) {
      const mechHint = openingBoss.mechanics[0] ?? 'Special Attack';
      pushAlert('mechanic', `${openingBoss.name} engaged — watch for ${mechHint}.`, openingBoss.id, 0, t);
    }

    const dur = durationFor(instanceId);
    const expiresAtMs = t + dur;
    lockoutEntry.startedAtMs = t;
    lockoutEntry.expiresAtMs = Number.isFinite(expiresAtMs) && expiresAtMs <= Number.MAX_SAFE_INTEGER
      ? expiresAtMs
      : Number.MAX_SAFE_INTEGER;
    lockoutEntry.durationMs = dur;

    stats.totalRunsStarted += 1;
    notify();

    return deepFreeze({
      ok: true,
      instanceId,
      phaseIndex: 0,
      lockout: computeLockoutView(lockoutEntry, dur, t),
      readiness,
    });
  }

  function completeObjective(objId) {
    if (!activeRun || activeRun.status !== 'active') {
      return reject('no_active_run');
    }
    if (!isSafeKey(objId)) {
      return reject('invalid_objective');
    }
    const obj = activeRun.objectives.find((o) => o.id === objId);
    if (!obj) {
      return reject('unknown_objective', { objectiveId: objId });
    }
    if (obj.completed) {
      return reject('already_completed', { objectiveId: objId });
    }
    const t = readNow();
    obj.completed = true;
    obj.completedAtMs = t;
    stats.totalObjectivesCompleted += 1;
    pushAlert('objective', `Objective complete: ${obj.label}.`, null, obj.phase, t);
    advancePhaseIfReady(t);
    notify();
    return deepFreeze({
      ok: true,
      objectiveId: objId,
      phaseIndex: activeRun.phaseIndex,
      runStatus: activeRun.status,
    });
  }

  function recordBossDefeat(bossId) {
    if (!activeRun || activeRun.status !== 'active') {
      return reject('no_active_run');
    }
    if (!isSafeKey(bossId)) {
      return reject('invalid_boss');
    }
    const boss = activeRun.bosses.find((b) => b.id === bossId);
    if (!boss) {
      return reject('unknown_boss', { bossId });
    }
    if (boss.state === 'defeated') {
      return reject('already_defeated', { bossId });
    }
    if (boss.state !== 'active' || boss.phase !== activeRun.phaseIndex) {
      return reject('boss_not_active', { bossId, phase: boss.phase, currentPhase: activeRun.phaseIndex });
    }
    const t = readNow();
    boss.state = 'defeated';
    boss.defeatedAtMs = t;
    stats.totalBossesDefeated += 1;
    pushAlert('boss_defeat', `${boss.name} defeated!`, boss.id, boss.phase, t);
    advancePhaseIfReady(t);
    notify();
    return deepFreeze({
      ok: true,
      bossId,
      phaseIndex: activeRun.phaseIndex,
      runStatus: activeRun.status,
    });
  }

  function recordTokenReward(tokenType, qty) {
    if (!isSafeKey(tokenType)) {
      return reject('invalid_token_type');
    }
    if (typeof qty !== 'number' || !Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
      return reject('invalid_qty');
    }
    if (!tokenTotals.has(tokenType) && tokenTotals.size >= maxTokenTypes) {
      return reject('token_type_cap_exceeded');
    }
    const prev = tokenTotals.get(tokenType) ?? 0;
    const next = prev + qty;
    if (!Number.isSafeInteger(next) || next > maxTokenQty) {
      return reject('token_cap_exceeded', { tokenType, max: maxTokenQty });
    }
    const t = readNow();
    tokenTotals.set(tokenType, next);
    ledgerSeq += 1;
    tokenLedger.push({
      seq: ledgerSeq,
      tokenType,
      label: TOKEN_LABEL_MAP.get(tokenType) ?? tokenType,
      qty,
      balanceAfter: next,
      instanceId: activeRun?.instanceId ?? selectedInstanceId,
      atMs: t,
    });
    if (tokenLedger.length > maxLedgerEntries) {
      tokenLedger.splice(0, tokenLedger.length - maxLedgerEntries);
    }
    notify();
    return deepFreeze({
      ok: true,
      tokenType,
      qty,
      balance: next,
    });
  }

  function resetLockout(instanceId) {
    if (!isSafeKey(instanceId) || !INSTANCE_MAP.has(instanceId)) {
      return reject('invalid_instance');
    }
    const entry = lockouts.get(instanceId);
    entry.startedAtMs = null;
    entry.expiresAtMs = null;
    stats.totalLockoutsReset += 1;
    notify();
    return deepFreeze({ ok: true, instanceId });
  }

  function tick(nowMs) {
    if (!isFiniteNonNeg(nowMs)) {
      return reject('invalid_time');
    }
    if (nowMs < currentNowMs) {
      return reject('non_monotonic_time', { nowMs: currentNowMs });
    }
    currentNowMs = nowMs;
    const expired = expireLockoutsAt(currentNowMs);
    groupModel.pruneInvites(currentNowMs);
    notify();
    return deepFreeze({
      ok: true,
      nowMs: currentNowMs,
      expiredInstanceIds: expired,
    });
  }

  function getSnapshot(nowMs) {
    if (nowMs !== undefined) {
      if (!isFiniteNonNeg(nowMs)) {
        return buildSnapshot(currentNowMs);
      }
      return buildSnapshot(Math.max(currentNowMs, nowMs));
    }
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (subscribers.size >= HEROIC_LOCKOUT_LIMITS.maxSubscribers) return () => {};
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    currentNowMs = initialTime();
    selectedInstanceId = HEROIC_INSTANCES[0].id;
    activeRun = null;
    groupModel = new GroupPartyModel({ clock: () => currentNowMs });
    lastInvalidRosterCount = 0;
    alertSeq = 0;
    ledgerSeq = 0;
    tokenTotals.clear();
    tokenLedger = [];
    stats = {
      totalRunsStarted: 0,
      totalRunsCompleted: 0,
      totalBossesDefeated: 0,
      totalObjectivesCompleted: 0,
      totalLockoutsExpired: 0,
      totalLockoutsReset: 0,
      rejectedOperations: 0,
    };
    initInstanceMaps();
    notify();
    return deepFreeze({ ok: true });
  }

  return Object.freeze({
    selectInstance,
    startRun,
    completeObjective,
    recordBossDefeat,
    recordTokenReward,
    resetLockout,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

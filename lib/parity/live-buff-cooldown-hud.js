// Live Buff Display, Debuff, DoT & Cooldown HUD runtime.
// Wired directly to canonical lib/parity/ codecs and pure state models:
//   - ui-mediators.js        (BuffDisplayModel, HudCooldownTracker, SWG_BUFF_LIMITS)
//   - hud-messages.js        (parseHudMessage, parseHudControllerMessage, CM_commandTimer)
//   - combat-state-rules.js  (CREATURE_STATES, CREATURE_STATE_NAMES, POSTURES,
//                             decodeStateBitmask, getPostureName)
//   - controller-wave4.js    (CONTROLLER_WAVE4_CODES: CM_slowDownEffect, CM_combatAction)
//   - controller-wave7.js    (CONTROLLER_WAVE7_CODES: CM_removeSlowDownEffect)
//   - index.js               (parseParityMessage, parseParityControllerPayload,
//                             parseParityObjectMessage)
//
// Pure, zero-host-path ESM: zero Node built-in imports, zero DOM globals, Uint8Array/DataView only.
// Deterministic with injectable opts.clock / opts.initialNowMs / tick(nowMs).

import { opcode } from '../login.js';
import {
  BuffDisplayModel,
  DEFAULT_GLOBAL_COOLDOWN_GROUP,
  HudCooldownTracker,
  SWG_BUFF_LIMITS,
} from './ui-mediators.js';
import {
  HUD_CONTROLLER_MESSAGE_IDS,
  parseHudControllerMessage,
  parseHudMessage,
} from './hud-messages.js';
import {
  CREATURE_STATES,
  CREATURE_STATE_NAMES,
  POSTURES,
  decodePvpFlags,
  decodeStateBitmask,
  getPostureName,
} from './combat-state-rules.js';
import { CONTROLLER_WAVE4_CODES } from './controller-wave4.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

export const DEFAULT_GCD_GROUP = DEFAULT_GLOBAL_COOLDOWN_GROUP;
export const DOT_KINDS = Object.freeze(['bleed', 'poison', 'disease', 'fire']);

const DOT_KIND_SET = new Set(DOT_KINDS);
const DOT_ALIAS_MAP = Object.freeze({
  bleed: 'bleed',
  bleeding: 'bleed',
  poison: 'poison',
  poisoned: 'poison',
  disease: 'disease',
  diseased: 'disease',
  fire: 'fire',
  onfire: 'fire',
  on_fire: 'fire',
  burn: 'fire',
  burning: 'fire',
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-z0-9_.:-]{1,64}$/i;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const DECIMAL_ID_RE = /^-?\d{1,20}$/;

const MAX_UINT32 = 0xffffffff;
const MAX_UINT64 = (1n << 64n) - 1n;

const DEFAULT_LIMITS = Object.freeze({
  maxBuffs: SWG_BUFF_LIMITS.maxBuffs,
  maxDebuffs: SWG_BUFF_LIMITS.maxDebuffs,
  maxDots: 16,
  maxStates: SWG_BUFF_LIMITS.maxStates,
  maxTotal: SWG_BUFF_LIMITS.maxTotal,
  maxCooldowns: 64,
  maxCooldownGroups: 64,
  maxSubscribers: 64,
  maxStacks: SWG_BUFF_LIMITS.maxStacks,
  blinkThresholdMs: SWG_BUFF_LIMITS.blinkThresholdMs,
});

const STATE_ALERT_META_BY_BIT = Object.freeze({
  [CREATURE_STATES.Cover]: Object.freeze({ category: 'combat', severity: 'info', label: 'Cover' }),
  [CREATURE_STATES.Combat]: Object.freeze({ category: 'combat', severity: 'warning', label: 'Combat' }),
  [CREATURE_STATES.Peace]: Object.freeze({ category: 'combat', severity: 'info', label: 'Peace' }),
  [CREATURE_STATES.Aiming]: Object.freeze({ category: 'combat', severity: 'info', label: 'Aiming' }),
  [CREATURE_STATES.Meditate]: Object.freeze({ category: 'status', severity: 'info', label: 'Alert' }),
  [CREATURE_STATES.Berserk]: Object.freeze({ category: 'combat', severity: 'warning', label: 'Berserk' }),
  [CREATURE_STATES.FeignDeath]: Object.freeze({ category: 'combat', severity: 'info', label: 'Feign Death' }),
  [CREATURE_STATES.Tumbling]: Object.freeze({ category: 'combat', severity: 'info', label: 'Tumbling' }),
  [CREATURE_STATES.Rallied]: Object.freeze({ category: 'buff', severity: 'info', label: 'Rallied' }),
  [CREATURE_STATES.Stunned]: Object.freeze({ category: 'cc', severity: 'danger', label: 'Stunned' }),
  [CREATURE_STATES.Blinded]: Object.freeze({ category: 'cc', severity: 'warning', label: 'Blinded' }),
  [CREATURE_STATES.Dizzy]: Object.freeze({ category: 'cc', severity: 'warning', label: 'Dizzy' }),
  [CREATURE_STATES.Intimidated]: Object.freeze({ category: 'cc', severity: 'warning', label: 'Intimidated' }),
  [CREATURE_STATES.Immobilized]: Object.freeze({ category: 'cc', severity: 'warning', label: 'Immobilized' }),
  [CREATURE_STATES.Frozen]: Object.freeze({ category: 'cc', severity: 'danger', label: 'Frozen' }),
  [CREATURE_STATES.MaskScent]: Object.freeze({ category: 'buff', severity: 'info', label: 'Mask Scent' }),
  [CREATURE_STATES.GlowingJedi]: Object.freeze({ category: 'status', severity: 'warning', label: 'Glowing Jedi' }),
  [CREATURE_STATES.Poisoned]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'poison', label: 'Poisoned' }),
  [CREATURE_STATES.Bleeding]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'bleed', label: 'Bleeding' }),
  [CREATURE_STATES.Diseased]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'disease', label: 'Diseased' }),
  [CREATURE_STATES.OnFire]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'fire', label: 'On Fire' }),
  [CREATURE_STATES.ElectricBurned]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'fire', label: 'Electric Burn' }),
  [CREATURE_STATES.ColdBurned]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'fire', label: 'Cold Burn' }),
  [CREATURE_STATES.AcidBurned]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'fire', label: 'Acid Burn' }),
  [CREATURE_STATES.EnergyBurned]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'fire', label: 'Energy Burn' }),
  [CREATURE_STATES.KineticBurned]: Object.freeze({ category: 'dot', severity: 'danger', dotType: 'fire', label: 'Kinetic Burn' }),
});

export const STATE_ALERT_SPECS = Object.freeze(
  CREATURE_STATE_NAMES.map((name, bit) => {
    const meta = STATE_ALERT_META_BY_BIT[bit];
    return Object.freeze({
      bit,
      name,
      label: meta?.label ?? name,
      category: meta?.category ?? 'status',
      severity: meta?.severity ?? 'info',
      dotType: meta?.dotType ?? null,
    });
  }),
);

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    FORBIDDEN_KEYS.has(value) ||
    FORBIDDEN_KEYS.has(trimmed) ||
    FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function sanitizeText(input, maxLength = 64) {
  if (typeof input !== 'string') {
    if (typeof input === 'number' && Number.isFinite(input)) return String(input);
    if (typeof input === 'bigint') return input.toString();
    return '';
  }
  const cleaned = input
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || isForbiddenKey(cleaned)) return '';
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function sanitizeId(input, maxLength = 64) {
  if (typeof input === 'number') {
    if (!Number.isInteger(input) || input < 0 || input > MAX_UINT32) return null;
    return String(input);
  }
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || isForbiddenKey(trimmed)) return null;
  const cleaned = trimmed.toWellFormed().replace(CONTROL_AND_BIDI_RE, '');
  if (!cleaned || isForbiddenKey(cleaned)) return null;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizeCooldownKey(cmdHash, globalGroup) {
  if (typeof cmdHash === 'number') {
    if (!Number.isFinite(cmdHash) || !Number.isInteger(cmdHash) || cmdHash < 0 || cmdHash > MAX_UINT32) {
      return null;
    }
    return { key: `cmd_${cmdHash >>> 0}`, hash: cmdHash >>> 0, isGlobal: false };
  }
  if (typeof cmdHash === 'string') {
    const trimmed = cmdHash.trim();
    if (!trimmed || isForbiddenKey(trimmed)) return null;
    if (trimmed === 'global' || trimmed === 'gcd' || trimmed === globalGroup) {
      return { key: globalGroup, hash: null, isGlobal: true };
    }
    if (!SAFE_KEY_RE.test(trimmed)) return null;
    return { key: trimmed, hash: null, isGlobal: false };
  }
  return null;
}

function normalizeDotType(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (!key || isForbiddenKey(key)) return null;
  if (DOT_KIND_SET.has(key)) return key;
  return Object.hasOwn(DOT_ALIAS_MAP, key) ? DOT_ALIAS_MAP[key] : null;
}

function normalizeTargetId(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'bigint') return value === 0n ? null : value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value === 0) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!DECIMAL_ID_RE.test(trimmed)) return null;
    const n = BigInt(trimmed);
    return n === 0n ? null : n.toString();
  }
  return null;
}

function normalizeStateMask(input) {
  if (input === undefined || input === null) return null;
  if (typeof input === 'bigint') {
    if (input < 0n || input > MAX_UINT64) return null;
    return input;
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || !Number.isSafeInteger(input) || input < 0) return null;
    return BigInt(input);
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const stripped = trimmed.replace(/^0+/, '');
    if (stripped.length > 20) return null;
    const mask = BigInt(trimmed);
    if (mask < 0n || mask > MAX_UINT64) return null;
    return mask;
  }
  return null;
}

function clampCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function isFiniteNonNeg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function readU8Slice(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    const backing = bytes.buffer;
    if (!backing || backing.detached) return null;
    return bytes;
  } catch {
    return null;
  }
}

function clampFraction(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function freezeCooldownView(base, meta, extra = {}) {
  const durationMs = isFiniteNonNeg(base.durationMs) ? base.durationMs : 0;
  const elapsedMs = isFiniteNonNeg(base.elapsedMs) ? base.elapsedMs : 0;
  const remainingMs = isFiniteNonNeg(base.remainingMs) ? base.remainingMs : 0;
  const remainingFraction = clampFraction(base.remainingFraction);
  const readyFraction = clampFraction(base.readyFraction);
  return Object.freeze({
    key: meta?.key ?? base.group ?? null,
    cmdHash: meta?.hash ?? null,
    group: base.group ?? meta?.group ?? null,
    label: meta?.label ?? (base.group ?? ''),
    isGlobal: Boolean(meta?.isGlobal),
    active: Boolean(base.active),
    ready: Boolean(base.ready),
    durationMs,
    elapsedMs,
    remainingMs,
    remainingFraction,
    readyFraction,
    swgProgressPercent: Number.isFinite(base.swgProgressPercent) ? base.swgProgressPercent : 0,
    blockedByGlobal: Boolean(extra.blockedByGlobal),
    blockingGroup: extra.blockingGroup ?? (base.active ? base.group : null),
    effectiveRemainingMs: isFiniteNonNeg(extra.effectiveRemainingMs)
      ? extra.effectiveRemainingMs
      : remainingMs,
  });
}

function makeEmptyGcd(globalGroup) {
  return Object.freeze({
    key: globalGroup,
    cmdHash: null,
    group: globalGroup,
    label: 'GCD',
    isGlobal: true,
    active: false,
    ready: true,
    durationMs: 0,
    elapsedMs: 0,
    remainingMs: 0,
    remainingFraction: 0,
    readyFraction: 1,
    swgProgressPercent: 0,
    blockedByGlobal: false,
    blockingGroup: null,
    effectiveRemainingMs: 0,
  });
}

function compareCooldownViews(a, b) {
  if (b.remainingMs !== a.remainingMs) return b.remainingMs - a.remainingMs;
  const ak = a.key ?? '';
  const bk = b.key ?? '';
  return ak < bk ? -1 : ak > bk ? 1 : 0;
}

/**
 * Create a live Buff Display, Debuff, DoT & Cooldown HUD runtime.
 *
 * @param {object} [opts]
 * @returns {Readonly<{
 *   applyPacket(bytes: Uint8Array): object,
 *   applyMessage(msg: object): object,
 *   tick(nowMs: number): object,
 *   upsertBuff(buff: object): object,
 *   removeBuff(id: string): object,
 *   startCooldown(cmdHash: number|string|object, durationMs?: number, label?: string|object): object,
 *   clearCooldown(cmdHash: number|string): object,
 *   getSnapshot(nowMs?: number): object,
 *   subscribe(fn: Function): Function,
 *   reset(): object,
 * }>}
 */
export function createBuffCooldownHudRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const hasClockFn = typeof options.clock === 'function';
  const clockFn = hasClockFn ? options.clock : null;
  const initialNowMs =
    typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
      ? options.initialNowMs
      : 0;

  const playerId = normalizeTargetId(options.playerId);
  const globalGroup = (() => {
    const raw = typeof options.globalCooldownGroup === 'string'
      ? options.globalCooldownGroup.trim()
      : DEFAULT_GLOBAL_COOLDOWN_GROUP;
    if (!raw || isForbiddenKey(raw) || !SAFE_KEY_RE.test(raw)) {
      return DEFAULT_GLOBAL_COOLDOWN_GROUP;
    }
    return raw;
  })();

  const maxBuffs = clampCap(options.maxBuffs, DEFAULT_LIMITS.maxBuffs, 0, 64);
  const maxDebuffs = clampCap(options.maxDebuffs, DEFAULT_LIMITS.maxDebuffs, 0, 64);
  const maxDots = clampCap(options.maxDots, DEFAULT_LIMITS.maxDots, 1, 64);
  const maxStates = clampCap(options.maxStates, DEFAULT_LIMITS.maxStates, 0, 128);
  const maxTotal = clampCap(options.maxTotal, DEFAULT_LIMITS.maxTotal, 1, 256);
  const maxCooldowns = clampCap(options.maxCooldowns, DEFAULT_LIMITS.maxCooldowns, 1, 256);
  const maxCooldownGroups = clampCap(options.maxCooldownGroups, DEFAULT_LIMITS.maxCooldownGroups, 1, 256);
  const maxSubscribers = clampCap(options.maxSubscribers, DEFAULT_LIMITS.maxSubscribers, 1, 256);
  const maxStacks = clampCap(options.maxStacks, DEFAULT_LIMITS.maxStacks, 1, SWG_BUFF_LIMITS.maxStacks);
  const blinkThresholdMs = isFiniteNonNeg(options.blinkThresholdMs)
    ? options.blinkThresholdMs
    : DEFAULT_LIMITS.blinkThresholdMs;

  let currentNowMs = initialNowMs;
  let lastVersion = 0;
  let posture = POSTURES.Upright;
  let stateMask = 0n;
  let pvpFlags = 0;
  let lastPacketSeq = 0;

  const sharedClock = () => currentNowMs;

  let buffDisplay = createBuffModel();
  let cooldownTracker = createCooldownModel();
  const buffMeta = new Map();
  const cooldownMeta = new Map();
  const cooldownGroupMeta = new Map();
  const subscribers = new Set();

  function createBuffModel() {
    return new BuffDisplayModel({
      maxBuffs,
      maxDebuffs,
      maxStates,
      maxTotal,
      blinkThresholdMs,
      clock: sharedClock,
    });
  }

  function createCooldownModel() {
    return new HudCooldownTracker({
      maxEntries: maxCooldowns + maxCooldownGroups + 1,
      globalGroup,
      clock: sharedClock,
    });
  }

  function readNow(explicitNowMs) {
    let candidate = currentNowMs;
    if (explicitNowMs !== undefined) {
      if (typeof explicitNowMs === 'number' && Number.isFinite(explicitNowMs)) {
        candidate = explicitNowMs;
      }
    } else if (clockFn) {
      const polled = clockFn();
      if (typeof polled === 'number' && Number.isFinite(polled)) {
        candidate = polled;
      }
    }
    if (candidate > currentNowMs) {
      currentNowMs = candidate;
    }
    return currentNowMs;
  }

  function sweepBuffMeta(t) {
    let removed = buffDisplay.prune(t);
    for (const [id, meta] of buffMeta) {
      if (meta.expiresAtMs !== null && t >= meta.expiresAtMs) {
        buffMeta.delete(id);
      }
    }
    return removed;
  }

  function sweepCooldownMeta(t) {
    const removed = cooldownTracker.prune(t);
    for (const [key] of cooldownMeta) {
      const state = cooldownTracker.getState(key, { now: t });
      if (!state.active) {
        cooldownMeta.delete(key);
      }
    }
    for (const [group] of cooldownGroupMeta) {
      const state = cooldownTracker.getState(group, { now: t });
      if (!state.active) {
        cooldownGroupMeta.delete(group);
      }
    }
    return removed;
  }

  function buildStateView() {
    const decoded = decodeStateBitmask(stateMask);
    const alerts = [];
    for (let i = 0; i < decoded.bits.length; i += 1) {
      const bit = decoded.bits[i];
      const name = decoded.names[i];
      const meta = STATE_ALERT_META_BY_BIT[bit];
      const category = meta?.category ?? 'status';
      const severity = meta?.severity ?? 'info';
      const dotType = meta?.dotType ?? null;
      const alert = severity === 'danger' || severity === 'warning' || category === 'dot' || category === 'cc';
      alerts.push(Object.freeze({
        bit,
        name,
        label: meta?.label ?? name,
        category,
        severity,
        dotType,
        alert,
      }));
    }
    const frozenAlerts = Object.freeze(alerts);
    return Object.freeze({
      raw: decoded.raw.toString(),
      bits: Object.freeze([...decoded.bits]),
      names: Object.freeze([...decoded.names]),
      activeCount: decoded.bits.length,
      hasUnknownBits: decoded.hasUnknownBits,
      alerts: frozenAlerts,
    });
  }

  function projectBuffEntry(entry) {
    const meta = buffMeta.get(entry.id);
    const durationMs = meta?.durationMs ?? null;
    const remainingMs = entry.remainingMs;
    const progressRatio =
      durationMs !== null && durationMs > 0 && remainingMs !== null
        ? clampFraction(remainingMs / durationMs)
        : null;
    return Object.freeze({
      id: entry.id,
      name: entry.name,
      group: entry.group,
      kind: entry.kind,
      stacks: entry.stacks,
      priority: entry.priority,
      appliedAtMs: entry.appliedAtMs,
      expiresAtMs: entry.expiresAtMs,
      durationMs,
      remainingMs,
      remainingFraction: progressRatio,
      blinking: Boolean(entry.blinking),
      slotIndex: entry.slotIndex,
      icon: entry.icon ?? null,
      dotType: meta?.dotType ?? null,
      damagePerTick: meta?.damagePerTick ?? null,
      tickIntervalMs: meta?.tickIntervalMs ?? null,
      sourceId: meta?.sourceId ?? null,
    });
  }

  function buildSnapshot(t) {
    sweepBuffMeta(t);
    sweepCooldownMeta(t);

    const display = buffDisplay.getDisplay({ now: t });
    const buffs = display.buffs.map(projectBuffEntry);
    const debuffs = display.debuffs.map(projectBuffEntry);
    const dots = debuffs
      .filter((entry) => entry.dotType !== null)
      .slice(0, maxDots);

    const rawGcd = cooldownTracker.getState(globalGroup, { now: t });
    const globalCooldown = rawGcd.active
      ? freezeCooldownView(
          rawGcd,
          { key: globalGroup, hash: null, group: globalGroup, label: 'GCD', isGlobal: true },
          { blockedByGlobal: false, blockingGroup: globalGroup, effectiveRemainingMs: rawGcd.remainingMs },
        )
      : makeEmptyGcd(globalGroup);

    const cooldownList = [];
    for (const [key, meta] of cooldownMeta) {
      if (meta.isGlobal) continue;
      const state = cooldownTracker.getState(key, { now: t });
      if (!state.active) continue;
      const effective = cooldownTracker.getEffectiveState(key, { includeGlobal: true, now: t });
      cooldownList.push(
        freezeCooldownView(state, meta, {
          blockedByGlobal: effective.blockedByGlobal,
          blockingGroup: effective.blockingGroup,
          effectiveRemainingMs: effective.remainingMs,
        }),
      );
    }
    cooldownList.sort(compareCooldownViews);

    const groupList = [];
    for (const [group, meta] of cooldownGroupMeta) {
      const state = cooldownTracker.getState(group, { now: t });
      if (!state.active) continue;
      const effective = cooldownTracker.getEffectiveState(group, { includeGlobal: true, now: t });
      groupList.push(
        freezeCooldownView(state, meta, {
          blockedByGlobal: effective.blockedByGlobal,
          blockingGroup: effective.blockingGroup,
          effectiveRemainingMs: effective.remainingMs,
        }),
      );
    }
    groupList.sort(compareCooldownViews);

    const states = buildStateView();
    const stateAlerts = states.alerts.filter((entry) => entry.alert);

    let pvp = null;
    try {
      const decodedPvp = decodePvpFlags(pvpFlags >>> 0);
      pvp = Object.freeze({
        raw: decodedPvp.raw,
        overt: decodedPvp.overt,
        tef: decodedPvp.tef,
        attackable: decodedPvp.attackable,
        enemy: decodedPvp.enemy,
      });
    } catch {
      pvp = Object.freeze({ raw: 0, overt: false, tef: false, attackable: false, enemy: false });
    }

    return Object.freeze({
      nowMs: t,
      version: lastVersion,
      posture: Object.freeze({
        id: posture,
        name: getPostureName(posture) ?? 'upright',
      }),
      pvp,
      buffs: Object.freeze(buffs),
      debuffs: Object.freeze(debuffs),
      dots: Object.freeze(dots),
      overflowBuffs: display.overflowBuffs,
      overflowDebuffs: display.overflowDebuffs,
      overflowStates: display.overflowStates,
      globalCooldown,
      cooldowns: Object.freeze(cooldownList.slice(0, maxCooldowns)),
      cooldownGroups: Object.freeze(groupList.slice(0, maxCooldownGroups)),
      states,
      stateAlerts: Object.freeze(stateAlerts),
    });
  }

  function emit(t = currentNowMs) {
    lastVersion += 1;
    const snap = buildSnapshot(t);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Fault-isolate subscriber errors so state updates never break.
      }
    }
    return snap;
  }

  function enforceMapCap(map, cap) {
    while (map.size >= cap) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  function upsertBuffInternal(buff, t, { silent = false } = {}) {
    if (!buff || typeof buff !== 'object' || Array.isArray(buff)) {
      return { ok: false, reason: 'invalidBuff' };
    }
    const id = sanitizeId(buff.id, 64);
    if (!id) {
      return { ok: false, reason: 'invalidBuffId' };
    }

    const dotType = buff.dotType !== undefined && buff.dotType !== null
      ? normalizeDotType(buff.dotType)
      : buff.dot !== undefined && buff.dot !== null
        ? normalizeDotType(buff.dot)
        : null;
    if ((buff.dotType !== undefined && buff.dotType !== null) && !dotType) {
      return { ok: false, reason: 'invalidDotType' };
    }

    const existingMeta = buffMeta.get(id) ?? null;
    const existingLive = Boolean(existingMeta && (existingMeta.expiresAtMs === null || existingMeta.expiresAtMs > t));
    const effectiveDotType = dotType ?? (
      buff.dotType === null || buff.dot === null
        ? null
        : (existingLive ? existingMeta.dotType : null)
    );

    let kind = 'buff';
    if (buff.kind === 'debuff' || buff.kind === 'buff' || buff.kind === 'state') {
      kind = buff.kind;
    } else if (effectiveDotType) {
      kind = 'debuff';
    } else if (buff.isDebuff === true) {
      kind = 'debuff';
    } else if (buff.isDebuff !== false && existingLive && existingMeta.kind) {
      kind = existingMeta.kind;
    }

    // Validate duration / expiresAtMs strictly against non-finite values.
    let durationMs = null;
    let expiresAtMs = null;
    let appliedAtMs = t;

    if (buff.appliedAtMs !== undefined && buff.appliedAtMs !== null) {
      if (typeof buff.appliedAtMs !== 'number' || !Number.isFinite(buff.appliedAtMs)) {
        return { ok: false, reason: 'invalidAppliedAtMs' };
      }
      appliedAtMs = buff.appliedAtMs;
    }

    if (buff.expiresAtMs !== undefined && buff.expiresAtMs !== null) {
      if (typeof buff.expiresAtMs !== 'number' || !Number.isFinite(buff.expiresAtMs)) {
        return { ok: false, reason: 'invalidExpiresAtMs' };
      }
      if (buff.expiresAtMs <= t) {
        const removed = buffDisplay.remove(id);
        buffMeta.delete(id);
        if (removed && !silent) emit(t);
        return { ok: true, id, expired: true, entry: null };
      }
      expiresAtMs = buff.expiresAtMs;
      durationMs = Math.max(0, expiresAtMs - appliedAtMs);
    } else if (buff.durationMs !== undefined && buff.durationMs !== null) {
      if (typeof buff.durationMs !== 'number' || !Number.isFinite(buff.durationMs)) {
        return { ok: false, reason: 'invalidDurationMs' };
      }
      if (buff.durationMs <= 0) {
        const removed = buffDisplay.remove(id);
        buffMeta.delete(id);
        if (removed && !silent) emit(t);
        return { ok: true, id, expired: true, entry: null };
      }
      if (buff.refreshDuration === false && existingMeta && existingMeta.expiresAtMs !== null && existingMeta.expiresAtMs > t) {
        expiresAtMs = existingMeta.expiresAtMs;
        durationMs = existingMeta.durationMs;
        appliedAtMs = existingMeta.appliedAtMs;
      } else {
        durationMs = buff.durationMs;
        expiresAtMs = appliedAtMs + durationMs;
        if (!Number.isFinite(expiresAtMs)) {
          return { ok: false, reason: 'invalidExpiresAtMs' };
        }
      }
    } else if (existingMeta && (buff.refreshDuration === false || (buff.expiresAtMs === undefined && buff.durationMs === undefined && existingLive))) {
      expiresAtMs = existingMeta.expiresAtMs;
      durationMs = existingMeta.durationMs;
      appliedAtMs = existingMeta.appliedAtMs;
    }

    // Stacks handling: support explicit stacks or additive delta / increment mode.
    let stacks = existingMeta?.stacks ?? 1;
    if (buff.addStacks !== undefined) {
      if (typeof buff.addStacks !== 'number' || !Number.isFinite(buff.addStacks)) {
        return { ok: false, reason: 'invalidStacks' };
      }
      const base = existingMeta && (existingMeta.expiresAtMs === null || existingMeta.expiresAtMs > t)
        ? existingMeta.stacks
        : 0;
      stacks = Math.max(1, Math.min(maxStacks, Math.trunc(base + buff.addStacks)));
    } else if (buff.stackMode === 'increment') {
      const inc = buff.stacks !== undefined ? buff.stacks : 1;
      if (typeof inc !== 'number' || !Number.isFinite(inc) || inc <= 0) {
        return { ok: false, reason: 'invalidStacks' };
      }
      const base = existingMeta && (existingMeta.expiresAtMs === null || existingMeta.expiresAtMs > t)
        ? existingMeta.stacks
        : 0;
      stacks = Math.max(1, Math.min(maxStacks, Math.trunc(base + inc)));
    } else if (buff.stacks !== undefined) {
      if (typeof buff.stacks !== 'number' || !Number.isFinite(buff.stacks)) {
        return { ok: false, reason: 'invalidStacks' };
      }
      stacks = Math.max(1, Math.min(maxStacks, Math.trunc(buff.stacks)));
    } else if (!existingMeta) {
      stacks = 1;
    }

    let priority = existingMeta?.priority ?? (dotType ? 10 : 0);
    if (buff.priority !== undefined) {
      if (typeof buff.priority !== 'number' || !Number.isFinite(buff.priority)) {
        return { ok: false, reason: 'invalidPriority' };
      }
      priority = buff.priority;
    }

    const name = sanitizeText(buff.name ?? existingMeta?.name ?? id, 128) || id;
    const group = sanitizeText(buff.group ?? existingMeta?.group ?? (dotType ? `dot:${dotType}` : id), 64) || id;
    const icon = buff.icon !== undefined
      ? (buff.icon ? sanitizeText(buff.icon, 128) || null : null)
      : (existingMeta?.icon ?? null);

    let damagePerTick = existingMeta?.damagePerTick ?? null;
    if (buff.damagePerTick !== undefined && buff.damagePerTick !== null) {
      if (typeof buff.damagePerTick !== 'number' || !Number.isFinite(buff.damagePerTick) || buff.damagePerTick < 0) {
        return { ok: false, reason: 'invalidDamagePerTick' };
      }
      damagePerTick = buff.damagePerTick;
    }

    let tickIntervalMs = existingMeta?.tickIntervalMs ?? null;
    if (buff.tickIntervalMs !== undefined && buff.tickIntervalMs !== null) {
      if (typeof buff.tickIntervalMs !== 'number' || !Number.isFinite(buff.tickIntervalMs) || buff.tickIntervalMs <= 0) {
        return { ok: false, reason: 'invalidTickIntervalMs' };
      }
      tickIntervalMs = buff.tickIntervalMs;
    }

    const sourceId = buff.sourceId !== undefined
      ? normalizeTargetId(buff.sourceId)
      : (existingMeta?.sourceId ?? null);

    const saved = buffDisplay.upsert(
      {
        id,
        name,
        group,
        kind,
        stacks,
        priority,
        appliedAtMs,
        expiresAtMs,
        visible: buff.visible !== false,
        icon,
      },
      { now: t },
    );

    if (!saved) {
      return { ok: false, reason: 'rejectedByModel' };
    }

    if (!buffMeta.has(id) && buffMeta.size >= maxTotal) {
      enforceMapCap(buffMeta, maxTotal);
    }
    buffMeta.delete(id);
    buffMeta.set(id, {
      id,
      name: saved.name,
      group: saved.group,
      kind: saved.kind,
      stacks: saved.stacks,
      priority: saved.priority,
      appliedAtMs: saved.appliedAtMs,
      expiresAtMs: saved.expiresAtMs,
      durationMs,
      icon: saved.icon,
      dotType: dotType ?? existingMeta?.dotType ?? null,
      damagePerTick,
      tickIntervalMs,
      sourceId,
    });

    const projected = projectBuffEntry({
      ...saved,
      slotIndex: 0,
      remainingMs: saved.expiresAtMs === null ? null : Math.max(0, saved.expiresAtMs - t),
      blinking: saved.expiresAtMs !== null && Math.max(0, saved.expiresAtMs - t) <= blinkThresholdMs,
    });

    if (!silent) emit(t);
    return { ok: true, id, entry: projected };
  }

  function removeBuffInternal(id, t, { silent = false } = {}) {
    const key = sanitizeId(id, 64);
    if (!key) return { ok: false, reason: 'invalidBuffId', removed: false };
    const removedModel = buffDisplay.remove(key);
    const removedMeta = buffMeta.delete(key);
    const removed = removedModel || removedMeta;
    if (removed && !silent) emit(t);
    return { ok: removed, id: key, removed };
  }

  function startCooldownInternal(cmdHash, durationMs, labelOrOpts, t, { silent = false } = {}) {
    let rawCmd = cmdHash;
    let rawDur = durationMs;
    let rawLabel = labelOrOpts;
    let rawOpts = {};

    if (cmdHash && typeof cmdHash === 'object' && !Array.isArray(cmdHash)) {
      rawOpts = cmdHash;
      rawCmd = rawOpts.cmdHash ?? rawOpts.group ?? (rawOpts.isGlobal ? globalGroup : null);
      rawDur = rawOpts.durationMs;
      rawLabel = rawOpts.label;
    } else if (labelOrOpts && typeof labelOrOpts === 'object' && !Array.isArray(labelOrOpts)) {
      rawOpts = labelOrOpts;
      rawLabel = rawOpts.label;
    }

    const parsedKey = rawOpts.isGlobal
      ? { key: globalGroup, hash: null, isGlobal: true }
      : normalizeCooldownKey(rawCmd, globalGroup);
    if (!parsedKey) {
      return { ok: false, reason: 'invalidCooldownKey' };
    }

    if (typeof rawDur !== 'number' || !Number.isFinite(rawDur)) {
      return { ok: false, reason: 'invalidDurationMs' };
    }

    const label = sanitizeText(
      rawLabel ?? (parsedKey.isGlobal ? 'GCD' : parsedKey.key),
      64,
    ) || (parsedKey.isGlobal ? 'GCD' : parsedKey.key);

    if (rawDur <= 0) {
      cooldownTracker.clear(parsedKey.key);
      cooldownMeta.delete(parsedKey.key);
      if (!silent) emit(t);
      return { ok: true, key: parsedKey.key, cleared: true, cooldown: null };
    }

    let globalDur = undefined;
    const rawGlobal = rawOpts.globalDurationMs ?? rawOpts.gcdMs;
    if (rawGlobal !== undefined && rawGlobal !== null) {
      if (typeof rawGlobal !== 'number' || !Number.isFinite(rawGlobal) || rawGlobal < 0) {
        return { ok: false, reason: 'invalidGlobalDurationMs' };
      }
      globalDur = rawGlobal;
    }

    const currentMs = rawOpts.currentMs;
    if (currentMs !== undefined && currentMs !== null) {
      if (typeof currentMs !== 'number' || !Number.isFinite(currentMs) || currentMs < 0) {
        return { ok: false, reason: 'invalidCurrentMs' };
      }
      if (!cooldownTracker.setProgress(parsedKey.key, currentMs, rawDur, { now: t })) {
        return { ok: false, reason: 'rejectedByModel' };
      }
      if (globalDur && globalDur > 0 && !parsedKey.isGlobal) {
        cooldownTracker.startGlobal(globalDur, { now: t });
      }
    } else if (parsedKey.isGlobal) {
      cooldownTracker.startGlobal(rawDur, { now: t });
    } else {
      cooldownTracker.start(parsedKey.key, rawDur, { now: t, globalDurationMs: globalDur });
    }

    if (!parsedKey.isGlobal) {
      const group = sanitizeId(rawOpts.group ?? parsedKey.key, 64) ?? parsedKey.key;
      const meta = {
        key: parsedKey.key,
        hash: parsedKey.hash,
        group,
        label,
        isGlobal: false,
        durationMs: rawDur,
      };
      if (!cooldownMeta.has(parsedKey.key) && cooldownMeta.size >= maxCooldowns) {
        sweepCooldownMeta(t);
        enforceMapCap(cooldownMeta, maxCooldowns);
      }
      cooldownMeta.delete(parsedKey.key);
      cooldownMeta.set(parsedKey.key, meta);
    }

    const state = cooldownTracker.getState(parsedKey.key, { now: t });
    const effective = cooldownTracker.getEffectiveState(parsedKey.key, {
      includeGlobal: !parsedKey.isGlobal,
      now: t,
    });
    const view = freezeCooldownView(
      state,
      parsedKey.isGlobal
        ? { key: globalGroup, hash: null, group: globalGroup, label, isGlobal: true }
        : cooldownMeta.get(parsedKey.key),
      {
        blockedByGlobal: effective.blockedByGlobal,
        blockingGroup: effective.blockingGroup,
        effectiveRemainingMs: effective.remainingMs,
      },
    );

    if (!silent) emit(t);
    return { ok: true, key: parsedKey.key, cooldown: view };
  }

  function clearCooldownInternal(cmdHash, t, { silent = false } = {}) {
    const parsedKey = normalizeCooldownKey(cmdHash, globalGroup);
    if (!parsedKey) {
      return { ok: false, reason: 'invalidCooldownKey', cleared: false };
    }
    const clearedTracker = cooldownTracker.clear(parsedKey.key);
    const clearedMeta = cooldownMeta.delete(parsedKey.key);
    const clearedGroup = cooldownGroupMeta.delete(parsedKey.key);
    const cleared = clearedTracker || clearedMeta || clearedGroup;
    if (cleared && !silent) emit(t);
    return { ok: cleared, key: parsedKey.key, cleared };
  }

  function applyCommandTimerMessage(msg, t) {
    const timers =
      msg.timers && typeof msg.timers === 'object'
        ? msg.timers
        : msg.times && typeof msg.times === 'object'
          ? msg.times
          : null;
    if (!timers) return { ok: false, reason: 'invalidCommandTimer' };

    const unitScale = msg.units === 'ms' ? 1 : 1000;
    const entry = timers.cooldown ?? timers.cooldown2 ?? timers.warmup ?? timers.execute;
    if (!entry || typeof entry !== 'object') {
      return { ok: false, reason: 'invalidCommandTimer' };
    }
    if (typeof entry.current !== 'number' || !Number.isFinite(entry.current)) {
      return { ok: false, reason: 'invalidCommandTimer' };
    }
    if (typeof entry.max !== 'number' || !Number.isFinite(entry.max)) {
      return { ok: false, reason: 'invalidCommandTimer' };
    }

    const curMs = Math.max(0, entry.current * unitScale);
    const maxMs = Math.max(0, entry.max * unitScale);
    const cmdCrc =
      typeof msg.commandNameCrc === 'number' && Number.isInteger(msg.commandNameCrc)
        ? msg.commandNameCrc >>> 0
        : null;
    const cmdLabel = sanitizeText(msg.label ?? (cmdCrc !== null ? `cmd_${cmdCrc}` : 'command'), 64);

    let applied = false;

    const groups = [];
    if (Number.isInteger(msg.cooldownGroup) && msg.cooldownGroup >= 0) {
      groups.push(String(msg.cooldownGroup));
    }
    if (Number.isInteger(msg.cooldownGroup2) && msg.cooldownGroup2 >= 0) {
      groups.push(String(msg.cooldownGroup2));
    }

    for (const g of groups) {
      if (cooldownTracker.setProgress(g, curMs, maxMs, { now: t })) {
        if (maxMs > 0 && curMs < maxMs) {
          if (!cooldownGroupMeta.has(g) && cooldownGroupMeta.size >= maxCooldownGroups) {
            enforceMapCap(cooldownGroupMeta, maxCooldownGroups);
          }
          cooldownGroupMeta.delete(g);
          cooldownGroupMeta.set(g, {
            key: g,
            hash: cmdCrc,
            group: g,
            label: sanitizeText(`group:${g}`, 64),
            isGlobal: g === globalGroup,
            durationMs: maxMs,
          });
        } else {
          cooldownGroupMeta.delete(g);
        }
        applied = true;
      }
    }

    if (cmdCrc !== null) {
      const cmdKey = `cmd_${cmdCrc}`;
      if (cooldownTracker.setProgress(cmdKey, curMs, maxMs, { now: t })) {
        if (maxMs > 0 && curMs < maxMs) {
          if (!cooldownMeta.has(cmdKey) && cooldownMeta.size >= maxCooldowns) {
            enforceMapCap(cooldownMeta, maxCooldowns);
          }
          cooldownMeta.delete(cmdKey);
          cooldownMeta.set(cmdKey, {
            key: cmdKey,
            hash: cmdCrc,
            group: groups[0] ?? cmdKey,
            label: cmdLabel,
            isGlobal: false,
            durationMs: maxMs,
          });
        } else {
          cooldownMeta.delete(cmdKey);
        }
        applied = true;
      }
    }

    if (!applied) return { ok: false, reason: 'invalidCommandTimer' };
    return { ok: true, type: 'CM_commandTimer' };
  }

  function applyStateMask(nextMask, t) {
    stateMask = nextMask;
    const decoded = decodeStateBitmask(stateMask);
    buffDisplay.syncStates(decoded.names, { now: t });
    return true;
  }

  function targetMatchesSelf(rawTarget) {
    if (!playerId) return true;
    const normalized = normalizeTargetId(rawTarget);
    if (!normalized) return true;
    return normalized === playerId;
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return { ok: false, reason: 'invalidMessage' };
    }
    const type = typeof msg.type === 'string' ? msg.type : '';
    if (!type || isForbiddenKey(type)) {
      return { ok: false, reason: 'invalidMessageType' };
    }

    const t = readNow(msg.nowMs);
    let changed = false;

    switch (type) {
      case 'CM_commandTimer': {
        const res = applyCommandTimerMessage(msg, t);
        if (!res.ok) return res;
        changed = true;
        break;
      }
      case 'CM_slowDownEffect': {
        if (msg.targetId !== undefined && !targetMatchesSelf(msg.targetId)) {
          return { ok: false, reason: 'targetMismatch', type };
        }
        const expireMs =
          typeof msg.expireTime === 'number' && Number.isFinite(msg.expireTime) && msg.expireTime > 0
            ? (msg.expireTime > 10_000 ? msg.expireTime : msg.expireTime * 1000)
            : 10_000;
        const res = upsertBuffInternal(
          {
            id: 'effect:slowdown',
            name: 'Slowdown',
            group: 'movement',
            kind: 'debuff',
            durationMs: expireMs,
            priority: 15,
          },
          t,
          { silent: true },
        );
        if (!res.ok) return res;
        changed = true;
        break;
      }
      case 'CM_removeSlowDownEffect': {
        const res = removeBuffInternal('effect:slowdown', t, { silent: true });
        changed = res.removed;
        break;
      }
      case 'CM_combatAction': {
        const attackerId = msg.attacker?.id ?? msg.attackerId;
        if (attackerId !== undefined && !targetMatchesSelf(attackerId)) {
          return { ok: false, reason: 'targetMismatch', type };
        }
        const endPosture = msg.attacker?.endPosture;
        if (Number.isInteger(endPosture) && endPosture >= 0 && endPosture < POSTURES.NumberOfPostures) {
          posture = endPosture;
          changed = true;
        }
        break;
      }
      case 'UpdatePostureMessage':
      case 'PostureUpdate': {
        if (msg.target !== undefined && !targetMatchesSelf(msg.target)) {
          return { ok: false, reason: 'targetMismatch', type };
        }
        if (!Number.isInteger(msg.posture) || msg.posture < 0 || msg.posture >= POSTURES.NumberOfPostures) {
          return { ok: false, reason: 'invalidPosture', type };
        }
        posture = msg.posture;
        changed = true;
        break;
      }
      case 'UpdatePvpStatusMessage': {
        if (msg.target !== undefined && !targetMatchesSelf(msg.target)) {
          return { ok: false, reason: 'targetMismatch', type };
        }
        if (!Number.isInteger(msg.flags) || msg.flags < 0 || msg.flags > MAX_UINT32) {
          return { ok: false, reason: 'invalidPvpFlags', type };
        }
        pvpFlags = msg.flags >>> 0;
        changed = true;
        break;
      }
      case 'BaselinesMessage':
      case 'DeltasMessage': {
        if (msg.wireTag !== 'OERC' || !msg.fields || typeof msg.fields !== 'object') {
          return { ok: false, reason: 'unsupportedObjectTag', type };
        }
        if (msg.target !== undefined && !targetMatchesSelf(msg.target)) {
          return { ok: false, reason: 'targetMismatch', type };
        }
        if (msg.fields.states !== undefined && msg.fields.states !== null) {
          const nextMask = normalizeStateMask(msg.fields.states);
          if (nextMask === null) return { ok: false, reason: 'invalidStateMask', type };
          applyStateMask(nextMask, t);
          changed = true;
        }
        if (
          Number.isInteger(msg.fields.serverPosture) &&
          msg.fields.serverPosture >= 0 &&
          msg.fields.serverPosture < POSTURES.NumberOfPostures
        ) {
          posture = msg.fields.serverPosture;
          changed = true;
        }
        break;
      }
      case 'StateUpdate': {
        if (msg.target !== undefined && !targetMatchesSelf(msg.target)) {
          return { ok: false, reason: 'targetMismatch', type };
        }
        const nextMask = normalizeStateMask(msg.states);
        if (nextMask === null) {
          return { ok: false, reason: 'invalidStateMask', type };
        }
        applyStateMask(nextMask, t);
        changed = true;
        break;
      }
      case 'BuffUpdate': {
        if (msg.clear) {
          buffDisplay.clear();
          buffMeta.clear();
          const decoded = decodeStateBitmask(stateMask);
          buffDisplay.syncStates(decoded.names, { now: t });
          changed = true;
        }
        if (msg.remove !== undefined && msg.remove !== null) {
          const list = Array.isArray(msg.remove) ? msg.remove : [msg.remove];
          for (const remId of list) {
            const res = removeBuffInternal(remId, t, { silent: true });
            if (res.removed) changed = true;
          }
        }
        if (Array.isArray(msg.buffs)) {
          for (const entry of msg.buffs) {
            const res = upsertBuffInternal(entry, t, { silent: true });
            if (res.ok) changed = true;
          }
        }
        if (msg.buff && typeof msg.buff === 'object') {
          const res = upsertBuffInternal(msg.buff, t, { silent: true });
          if (!res.ok) return res;
          changed = true;
        }
        break;
      }
      case 'DotTick': {
        const dotType = normalizeDotType(msg.dotType ?? msg.dot);
        if (!dotType) return { ok: false, reason: 'invalidDotType', type };
        const id = sanitizeId(msg.id ?? `dot:${dotType}`, 64);
        if (!id) return { ok: false, reason: 'invalidBuffId', type };
        const res = upsertBuffInternal(
          {
            id,
            name: msg.name ?? dotType[0].toUpperCase() + dotType.slice(1),
            group: `dot:${dotType}`,
            kind: 'debuff',
            dotType,
            stacks: msg.stacks,
            addStacks: msg.addStacks,
            stackMode: msg.stackMode ?? (msg.stacks === undefined && msg.addStacks === undefined ? 'increment' : undefined),
            durationMs: msg.durationMs ?? 12_000,
            damagePerTick: msg.damagePerTick ?? msg.damage,
            tickIntervalMs: msg.tickIntervalMs,
            sourceId: msg.sourceId,
          },
          t,
          { silent: true },
        );
        if (!res.ok) return res;
        changed = true;
        break;
      }
      case 'CooldownUpdate': {
        if (msg.clear) {
          const res = clearCooldownInternal(msg.cmdHash ?? msg.group ?? globalGroup, t, { silent: true });
          changed = res.cleared;
        } else {
          const res = startCooldownInternal(
            {
              cmdHash: msg.cmdHash ?? msg.group,
              group: msg.group,
              durationMs: msg.durationMs,
              currentMs: msg.currentMs,
              globalDurationMs: msg.globalDurationMs ?? msg.gcdMs,
              label: msg.label,
              isGlobal: Boolean(msg.isGlobal),
            },
            undefined,
            undefined,
            t,
            { silent: true },
          );
          if (!res.ok) return res;
          changed = true;
        }
        break;
      }
      default:
        return { ok: false, reason: 'unhandledMessage', type };
    }

    if (changed) emit(t);
    return { ok: true, type, changed };
  }

  function applyPacket(bytes) {
    const viewBytes = readU8Slice(bytes);
    if (!viewBytes || viewBytes.byteLength < 6) {
      return { ok: false, reason: 'invalidPacket' };
    }
    try {
      const dv = new DataView(viewBytes.buffer, viewBytes.byteOffset, viewBytes.byteLength);
      const memberCount = dv.getUint16(0, true);
      const cmd = dv.getUint32(2, true);
      lastPacketSeq += 1;

      if (cmd === OPCODE_OBJ_CONTROLLER) {
        if (memberCount !== 5 || viewBytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          return { ok: false, reason: 'invalidControllerEnvelope' };
        }
        const code = dv.getInt32(10, true);
        const target = dv.getBigInt64(14, true);
        const value = dv.getFloat32(22, true);
        const payload = viewBytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);

        if (code === HUD_CONTROLLER_MESSAGE_IDS.CM_commandTimer) {
          const decoded = parseHudControllerMessage(code, payload);
          if (!decoded) return { ok: false, reason: 'unsupportedControllerMessage', code };
          return applyMessage({ ...decoded, target: target.toString(), value });
        }

        const parsed = parseParityControllerPayload(code, payload);
        if (!parsed) return { ok: false, reason: 'unsupportedControllerMessage', code };

        if (
          code === CONTROLLER_WAVE4_CODES.CM_slowDownEffect ||
          code === CONTROLLER_WAVE7_CODES.CM_removeSlowDownEffect ||
          code === CONTROLLER_WAVE4_CODES.CM_combatAction
        ) {
          return applyMessage({ ...parsed, target: target.toString(), value });
        }

        return { ok: false, reason: 'unhandledControllerMessage', code };
      }

      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        const parsed = parseParityObjectMessage(viewBytes);
        if (!parsed) return { ok: false, reason: 'unsupportedObjectMessage' };
        return applyMessage(parsed);
      }

      const hudMsg = parseHudMessage(viewBytes);
      if (hudMsg) {
        return applyMessage(hudMsg);
      }

      const parityMsg = parseParityMessage(viewBytes);
      if (parityMsg) {
        return applyMessage(parityMsg);
      }

      return { ok: false, reason: 'unknownOpcode' };
    } catch {
      return { ok: false, reason: 'protocolError' };
    }
  }

  function tick(nowMs) {
    if (nowMs !== undefined && (typeof nowMs !== 'number' || !Number.isFinite(nowMs))) {
      return { ok: false, reason: 'invalidNowMs', nowMs: currentNowMs };
    }
    const t = readNow(nowMs);
    const expiredBuffs = sweepBuffMeta(t);
    const expiredCooldowns = sweepCooldownMeta(t);
    const changed = expiredBuffs > 0 || expiredCooldowns > 0;
    const snapshot = changed ? emit(t) : buildSnapshot(t);
    return Object.freeze({
      ok: true,
      nowMs: t,
      expiredBuffs,
      expiredCooldowns,
      changed,
      snapshot,
    });
  }

  function upsertBuff(buff) {
    const t = readNow(buff?.nowMs);
    return upsertBuffInternal(buff, t);
  }

  function removeBuff(id) {
    const t = readNow();
    return removeBuffInternal(id, t);
  }

  function startCooldown(cmdHash, durationMs, label) {
    const t = readNow(
      cmdHash && typeof cmdHash === 'object' ? cmdHash.nowMs : label && typeof label === 'object' ? label.nowMs : undefined,
    );
    return startCooldownInternal(cmdHash, durationMs, label, t);
  }

  function clearCooldown(cmdHash) {
    const t = readNow();
    return clearCooldownInternal(cmdHash, t);
  }

  function getSnapshot(nowMs) {
    const t = readNow(nowMs);
    return buildSnapshot(t);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      const oldest = subscribers.values().next().value;
      if (oldest !== undefined) subscribers.delete(oldest);
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    currentNowMs = initialNowMs;
    posture = POSTURES.Upright;
    stateMask = 0n;
    pvpFlags = 0;
    lastPacketSeq = 0;
    buffMeta.clear();
    cooldownMeta.clear();
    cooldownGroupMeta.clear();
    buffDisplay = createBuffModel();
    cooldownTracker = createCooldownModel();
    return emit(currentNowMs);
  }

  // Seed initial state mask if provided.
  if (options.initialStateMask !== undefined) {
    const mask = normalizeStateMask(options.initialStateMask);
    if (mask !== null) applyStateMask(mask, currentNowMs);
  }
  if (Number.isInteger(options.initialPosture) && options.initialPosture >= 0 && options.initialPosture < POSTURES.NumberOfPostures) {
    posture = options.initialPosture;
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    tick,
    upsertBuff,
    removeBuff,
    startCooldown,
    clearCooldown,
    getSnapshot,
    subscribe,
    reset,
  });
}

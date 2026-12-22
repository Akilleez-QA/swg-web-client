// Live R3 Droid Control, Pet Toolbar & Companion Manager runtime wired directly
// to SWG parity codecs and DroidCommandModel.
//
// Pure ESM, zero edits to existing modules, zero native/ dependencies.
// Deterministic when callers supply an explicit clock via opts.clock.

import { opcode, Reader } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
  parseParityObjectMessage,
} from './index.js';
import {
  OBJECT_TAGS,
  ObjectDeltaAccumulator,
} from './object-baselines.js';
import {
  CM_CODES,
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  encodeObjControllerMessage,
} from './controller-messages.js';
import {
  DroidCommandModel,
  SWG_DROID_LIMITS,
} from './ui-mediators-tier6.js';

const OBJ_CONTROLLER_HEADER_BYTES = 26;
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const COMPANION_HINT_RE = /\b(droid|pet|beast|astromech|gonk|mse|r2|r3|r4|r5|probot|krayt|dewback|bantha|bol|blurrg|chuba|voritor|control_device|deed)\b|\/(droid|pet|beast|pcd)\//i;
const DROID_HINT_RE = /\b(droid|astromech|gonk|mse|r2|r3|r4|r5|probot)\b|\/droid\//i;
const MAX_HISTORY_DEFAULT = 64;
const MAX_COMPANIONS_DEFAULT = 64;

export const PET_STATES = Object.freeze({
  STORED: 'stored',
  FOLLOW: 'follow',
  STAY: 'stay',
  GUARD: 'guard',
  ATTACK: 'attack',
  PATROL: 'patrol',
  DISMISSED: 'dismissed',
});

const ACTIVE_MODES = new Set([
  PET_STATES.STORED,
  PET_STATES.FOLLOW,
  PET_STATES.STAY,
  PET_STATES.GUARD,
  PET_STATES.ATTACK,
  PET_STATES.PATROL,
]);

function makeCommandSpec(key, label, swgCommand, cooldownMs, requiresTarget, mode, defaultPhrase) {
  return Object.freeze({
    key,
    slot: key,
    label,
    swgCommand,
    commandHash: opcode(swgCommand),
    cooldownMs,
    requiresTarget,
    mode,
    defaultPhrase,
  });
}

export const DROID_COMMANDS = Object.freeze({
  follow: makeCommandSpec('follow', 'Follow', 'petFollow', 1_000, false, PET_STATES.FOLLOW, 'follow'),
  stay: makeCommandSpec('stay', 'Stay', 'petStay', 1_000, false, PET_STATES.STAY, 'stay'),
  guard: makeCommandSpec('guard', 'Guard', 'petGuard', 1_500, false, PET_STATES.GUARD, 'guard'),
  attack: makeCommandSpec('attack', 'Attack', 'petAttack', 2_000, true, PET_STATES.ATTACK, 'attack'),
  patrol: makeCommandSpec('patrol', 'Patrol', 'petPatrol', 1_500, false, PET_STATES.PATROL, 'patrol'),
  followOther: makeCommandSpec('followOther', 'Follow Target', 'petFollowOther', 1_500, true, PET_STATES.FOLLOW, 'follow other'),
  trick: makeCommandSpec('trick', 'Trick', 'petTrick', 5_000, false, null, 'trick'),
  recharge: makeCommandSpec('recharge', 'Recharge', 'droidRecharge', 10_000, false, null, 'recharge'),
  repair: makeCommandSpec('repair', 'Repair', 'droidRepair', 10_000, true, null, 'repair'),
  harvest: makeCommandSpec('harvest', 'Harvest', 'droidHarvest', 5_000, true, null, 'harvest'),
  friend: makeCommandSpec('friend', 'Friend', 'petFriend', 1_000, true, null, 'friend'),
  store: makeCommandSpec('store', 'Store', 'petStore', 1_000, false, PET_STATES.STORED, 'store'),
});

const COMMAND_LIST = Object.freeze(Object.values(DROID_COMMANDS));
const COMMAND_BY_HASH = new Map(COMMAND_LIST.map((cmd) => [cmd.commandHash, cmd]));
const COMMAND_BY_LOWER = new Map(COMMAND_LIST.map((cmd) => [cmd.key.toLowerCase(), cmd]));

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, code, error, ...extra });
}

function sanitizeText(value, maxLen = 64) {
  if (typeof value !== 'string') {
    if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
      value = String(value);
    } else {
      return '';
    }
  }
  const cleaned = value
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : 64;
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

function normalizeId(value) {
  if (value === null || value === undefined || value === '' || value === 0 || value === 0n || value === '0') {
    return null;
  }
  if (typeof value === 'bigint') {
    const s = value.toString();
    return s === '0' ? null : s;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value === 0) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '0' || !SAFE_KEY_RE.test(trimmed) || FORBIDDEN_KEYS.has(trimmed)) {
      return null;
    }
    return trimmed;
  }
  return null;
}

function normalizeSlotKey(slot) {
  if (typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 && slot < SWG_DROID_LIMITS.maxSlots) {
    return `slot_${slot}`;
  }
  if (typeof slot !== 'string') return null;
  const trimmed = slot.trim();
  if (!SAFE_KEY_RE.test(trimmed) || FORBIDDEN_KEYS.has(trimmed)) return null;
  return trimmed;
}

function toUint8View(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    if (bytes.buffer?.detached) return null;
    return bytes;
  } catch {
    return null;
  }
}

function makeClock(clockFn) {
  const fn = typeof clockFn === 'function'
    ? clockFn
    : () => 0;
  let last = -Infinity;
  return () => {
    const raw = fn();
    const val = Number.isFinite(raw) ? raw : (last === -Infinity ? 0 : last);
    if (val < last) return last;
    last = val;
    return val;
  };
}

function classifyKind(info, existingKind) {
  if (info.kind === 'droid' || info.kind === 'pet') return info.kind;
  if (info.isBeast === true) return 'pet';
  const haystack = `${info.name ?? ''} ${info.appearanceData ?? ''} ${info.template ?? ''} ${info.nameKey ?? ''}`;
  if (DROID_HINT_RE.test(haystack)) return 'droid';
  if (existingKind === 'droid' || existingKind === 'pet') return existingKind;
  return info.isBeast === false ? 'droid' : 'pet';
}

function isCompanionObject(tagName, fields, ownerId, existing) {
  if (existing) return true;
  if (tagName !== 'CREO' && tagName !== 'TANO') return false;
  const masterId = normalizeId(fields.masterId);
  if (ownerId && masterId === ownerId) return true;
  if (masterId && !ownerId) return true;
  if (fields.isBeast === true) return true;
  const nameText = typeof fields.objectName === 'string' ? fields.objectName : '';
  const nameKey = typeof fields.nameStringId?.key === 'string' ? fields.nameStringId.key : '';
  const appearance = typeof fields.appearanceData === 'string' ? fields.appearanceData : '';
  const hint = `${nameText} ${nameKey} ${appearance}`;
  return COMPANION_HINT_RE.test(hint);
}

function extractVectorValue(field, index) {
  if (!field || typeof field !== 'object') return undefined;
  const values = Array.isArray(field.values) ? field.values : null;
  if (!values || index < 0 || index >= values.length) return undefined;
  const v = values[index];
  return Number.isFinite(v) ? v : undefined;
}

function cloneCommandSlot(entry, modelCmd) {
  return Object.freeze({
    slot: entry.slot,
    commandKey: entry.commandKey,
    label: entry.label,
    phrase: entry.phrase,
    cooldownMs: entry.cooldownMs,
    requiresTarget: entry.requiresTarget,
    commandHash: entry.commandHash,
    mode: entry.mode,
    remainingMs: modelCmd ? modelCmd.remainingMs : 0,
    ready: modelCmd ? modelCmd.ready : true,
  });
}

function cloneHistoryEntry(entry) {
  return Object.freeze({
    sequenceId: entry.sequenceId,
    direction: entry.direction,
    companionId: entry.companionId,
    commandKey: entry.commandKey,
    slot: entry.slot,
    phrase: entry.phrase,
    commandHash: entry.commandHash,
    targetId: entry.targetId,
    status: entry.status,
    packetBytes: entry.packetBytes,
    atMs: entry.atMs,
  });
}

export function createDroidPetRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const readNow = makeClock(options.clock);
  const maxHistory = Number.isInteger(options.maxHistory) && options.maxHistory > 0
    ? Math.min(options.maxHistory, 512)
    : MAX_HISTORY_DEFAULT;
  const maxCompanions = Number.isInteger(options.maxCompanions) && options.maxCompanions > 0
    ? Math.min(options.maxCompanions, 256)
    : MAX_COMPANIONS_DEFAULT;
  const maxSubscribers = Number.isInteger(options.maxSubscribers) && options.maxSubscribers > 0
    ? Math.min(options.maxSubscribers, 256)
    : 64;

  let ownerId = normalizeId(options.ownerId);
  let accumulator = new ObjectDeltaAccumulator({ maxObjects: maxCompanions * 4 });
  const companions = new Map();
  const subscribers = new Set();
  let selectedId = null;
  let toolbarOpen = Boolean(options.toolbarOpen);
  let history = [];
  let lastError = null;
  let seq = 0;
  let revision = 0;

  function pushHistory(entry) {
    if (history.length >= maxHistory) history.shift();
    history.push(entry);
  }

  function createCompanionRecord(id, overrides = {}) {
    const model = new DroidCommandModel({ clock: readNow });
    const trainedCommands = new Map();
    for (const cmd of COMMAND_LIST) {
      trainedCommands.set(cmd.slot, {
        slot: cmd.slot,
        commandKey: cmd.key,
        label: cmd.label,
        phrase: cmd.defaultPhrase,
        cooldownMs: cmd.cooldownMs,
        requiresTarget: cmd.requiresTarget,
        commandHash: cmd.commandHash,
        mode: cmd.mode,
      });
      model.setCommand(cmd.slot, {
        name: cmd.defaultPhrase,
        cooldownMs: cmd.cooldownMs,
        requiresTarget: cmd.requiresTarget,
      });
    }
    const mode = ACTIVE_MODES.has(overrides.mode) ? overrides.mode : PET_STATES.FOLLOW;
    const stored = Boolean(overrides.stored ?? mode === PET_STATES.STORED);
    model.setStored(stored);
    const targetId = normalizeId(overrides.targetId);
    model.setTarget(targetId);

    return {
      id,
      wireTag: overrides.wireTag ?? OBJECT_TAGS.CREO,
      tagName: overrides.tagName ?? 'CREO',
      name: sanitizeText(overrides.name || `Companion ${id}`, 64) || `Companion ${id}`,
      kind: classifyKind(overrides, null),
      masterId: normalizeId(overrides.masterId) ?? ownerId,
      level: Number.isFinite(overrides.level) ? Math.max(0, Math.trunc(overrides.level)) : 0,
      isBeast: overrides.isBeast === true,
      appearanceData: sanitizeText(overrides.appearanceData ?? '', 128),
      inCombat: Boolean(overrides.inCombat),
      health: Number.isFinite(overrides.health) ? Math.max(0, overrides.health) : null,
      maxHealth: Number.isFinite(overrides.maxHealth) ? Math.max(0, overrides.maxHealth) : null,
      condition: Number.isFinite(overrides.condition) ? Math.max(0, overrides.condition) : null,
      damageTaken: Number.isFinite(overrides.damageTaken) ? Math.max(0, overrides.damageTaken) : null,
      maxHitPoints: Number.isFinite(overrides.maxHitPoints) ? Math.max(0, overrides.maxHitPoints) : null,
      targetId,
      mode,
      stored,
      dismissed: false,
      lastCommand: null,
      trainedCommands,
      model,
    };
  }

  function ensureCompanion(id, overrides = {}) {
    let record = companions.get(id);
    if (!record) {
      if (companions.size >= maxCompanions) return null;
      record = createCompanionRecord(id, overrides);
      companions.set(id, record);
      if (!selectedId) selectedId = id;
    }
    return record;
  }

  function snapshotCompanion(record, now) {
    const modelSnap = record.model.getSnapshot({ now });
    const modelBySlot = new Map(modelSnap.commands.map((c) => [c.slotKey, c]));
    const trainedCommands = [...record.trainedCommands.values()].map((entry) =>
      cloneCommandSlot(entry, modelBySlot.get(entry.slot)),
    );
    return Object.freeze({
      id: record.id,
      wireTag: record.wireTag,
      tagName: record.tagName,
      name: record.name,
      kind: record.kind,
      masterId: record.masterId,
      level: record.level,
      isBeast: record.isBeast,
      appearanceData: record.appearanceData,
      inCombat: record.inCombat,
      health: record.health,
      maxHealth: record.maxHealth,
      condition: record.condition,
      damageTaken: record.damageTaken,
      maxHitPoints: record.maxHitPoints,
      targetId: record.targetId,
      mode: record.mode,
      stored: record.stored,
      dismissed: record.dismissed,
      lastCommand: record.lastCommand ? Object.freeze({ ...record.lastCommand }) : null,
      trainedCommands: Object.freeze(trainedCommands),
      modelState: modelSnap,
    });
  }

  function buildSnapshot() {
    const now = readNow();
    const active = [];
    const dismissed = [];
    const ordered = [...companions.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const record of ordered) {
      const snap = snapshotCompanion(record, now);
      if (record.dismissed) dismissed.push(snap);
      else active.push(snap);
    }
    const selected = active.find((c) => c.id === selectedId) ?? null;
    return Object.freeze({
      ownerId,
      selectedId: selected ? selected.id : null,
      toolbarOpen,
      companions: Object.freeze(active),
      dismissedCompanions: Object.freeze(dismissed),
      activeCount: active.length,
      dismissedCount: dismissed.length,
      selected,
      commands: COMMAND_LIST,
      commandHistory: Object.freeze(history.map(cloneHistoryEntry)),
      lastError: lastError ? Object.freeze({ ...lastError }) : null,
      revision,
    });
  }

  function notify() {
    revision += 1;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime updates continue.
      }
    }
    return snap;
  }

  function setError(code, error) {
    lastError = { code, error };
    notify();
    return fail(code, error);
  }

  function pickNextSelected() {
    const activeIds = [...companions.values()]
      .filter((c) => !c.dismissed)
      .map((c) => c.id)
      .sort();
    selectedId = activeIds.length > 0 ? activeIds[0] : null;
  }

  function applyObjectFields(targetId, wireTag, tagName, fields, rawObj) {
    if (!targetId || (ownerId && targetId === ownerId)) {
      return { ok: true, applied: false, reason: 'owner_or_invalid_id' };
    }
    const existing = companions.get(targetId);
    const mergedFields = rawObj?.fields ?? fields ?? {};
    if (!isCompanionObject(tagName, mergedFields, ownerId, existing)) {
      return { ok: true, applied: false, reason: 'not_companion' };
    }

    const masterId = normalizeId(mergedFields.masterId);
    const nameCandidate =
      (typeof mergedFields.objectName === 'string' && mergedFields.objectName.trim())
        ? mergedFields.objectName
        : (typeof mergedFields.nameStringId?.key === 'string' && mergedFields.nameStringId.key.trim())
          ? mergedFields.nameStringId.key
          : existing?.name;

    const record = ensureCompanion(targetId, {
      wireTag,
      tagName,
      name: nameCandidate,
      masterId,
      isBeast: mergedFields.isBeast,
      appearanceData: mergedFields.appearanceData,
    });
    if (!record) return fail('companion_limit', 'Maximum companion count reached.');

    record.wireTag = wireTag || record.wireTag;
    record.tagName = tagName || record.tagName;
    if (nameCandidate) {
      const cleanName = sanitizeText(nameCandidate, 64);
      if (cleanName) record.name = cleanName;
    }
    if (masterId) record.masterId = masterId;
    if (typeof mergedFields.isBeast === 'boolean') record.isBeast = mergedFields.isBeast;
    if (typeof mergedFields.appearanceData === 'string') {
      record.appearanceData = sanitizeText(mergedFields.appearanceData, 128);
    }
    record.kind = classifyKind(
      {
        name: record.name,
        isBeast: mergedFields.isBeast ?? record.isBeast,
        appearanceData: record.appearanceData,
        nameKey: mergedFields.nameStringId?.key,
      },
      record.kind,
    );
    if (typeof mergedFields.inCombat === 'boolean') record.inCombat = mergedFields.inCombat;
    if (Number.isFinite(mergedFields.level)) {
      record.level = Math.max(0, Math.trunc(mergedFields.level));
    }
    if (Number.isFinite(mergedFields.condition)) {
      record.condition = Math.max(0, mergedFields.condition);
    }
    if (Number.isFinite(mergedFields.damageTaken)) {
      record.damageTaken = Math.max(0, mergedFields.damageTaken);
    }
    if (Number.isFinite(mergedFields.maxHitPoints)) {
      record.maxHitPoints = Math.max(0, mergedFields.maxHitPoints);
    }

    const attrHealth = extractVectorValue(mergedFields.attributes, 0);
    if (attrHealth !== undefined) record.health = Math.max(0, attrHealth);
    const attrMaxHealth = extractVectorValue(mergedFields.maxAttributes, 0);
    if (attrMaxHealth !== undefined) record.maxHealth = Math.max(0, attrMaxHealth);

    if (Object.hasOwn(mergedFields, 'intendedTarget')) {
      record.targetId = normalizeId(mergedFields.intendedTarget);
      record.model.setTarget(record.targetId);
    } else if (Object.hasOwn(mergedFields, 'lookAtTarget') && !record.targetId) {
      record.targetId = normalizeId(mergedFields.lookAtTarget);
      record.model.setTarget(record.targetId);
    }

    if (record.dismissed && fields && Object.keys(fields).length > 0) {
      record.dismissed = false;
      record.stored = false;
      record.mode = PET_STATES.FOLLOW;
      record.model.setStored(false);
      if (!selectedId) selectedId = record.id;
    }

    lastError = null;
    notify();
    return Object.freeze({ ok: true, applied: true, kind: tagName, companionId: record.id });
  }

  function resolveCommandMatch(companion, commandHash, params) {
    if (Number.isInteger(commandHash) && COMMAND_BY_HASH.has(commandHash)) {
      const spec = COMMAND_BY_HASH.get(commandHash);
      const trained = companion?.trainedCommands.get(spec.slot);
      return trained ?? {
        slot: spec.slot,
        commandKey: spec.key,
        label: spec.label,
        phrase: spec.defaultPhrase,
        cooldownMs: spec.cooldownMs,
        requiresTarget: spec.requiresTarget,
        commandHash: spec.commandHash,
        mode: spec.mode,
      };
    }
    const cleanParams = sanitizeText(params ?? '', 64).toLowerCase();
    if (!cleanParams) return null;
    if (companion) {
      for (const entry of companion.trainedCommands.values()) {
        if (
          entry.phrase.toLowerCase() === cleanParams ||
          entry.slot.toLowerCase() === cleanParams ||
          entry.commandKey.toLowerCase() === cleanParams
        ) {
          return entry;
        }
      }
    }
    const byLower = COMMAND_BY_LOWER.get(cleanParams);
    if (byLower) {
      return {
        slot: byLower.slot,
        commandKey: byLower.key,
        label: byLower.label,
        phrase: byLower.defaultPhrase,
        cooldownMs: byLower.cooldownMs,
        requiresTarget: byLower.requiresTarget,
        commandHash: byLower.commandHash,
        mode: byLower.mode,
      };
    }
    return null;
  }

  function applyCommandQueueEnqueue(envelopeTarget, payload) {
    const envId = normalizeId(envelopeTarget);
    const payloadTargetId = normalizeId(payload?.targetId);
    let companion = null;
    if (envId && companions.has(envId)) {
      companion = companions.get(envId);
    } else if (payloadTargetId && companions.has(payloadTargetId)) {
      companion = companions.get(payloadTargetId);
    } else if (selectedId && companions.has(selectedId)) {
      companion = companions.get(selectedId);
    }

    const commandHash = Number.isInteger(payload?.commandHash) ? (payload.commandHash >>> 0) : 0;
    const params = sanitizeText(payload?.params ?? '', 64);
    const matched = resolveCommandMatch(companion, commandHash, params);
    const sequenceId = Number.isInteger(payload?.sequenceId) ? (payload.sequenceId >>> 0) : 0;
    const atMs = readNow();

    if (companion && !companion.dismissed) {
      if (payloadTargetId && payloadTargetId !== companion.id && (!ownerId || payloadTargetId !== ownerId)) {
        companion.targetId = payloadTargetId;
        companion.model.setTarget(payloadTargetId);
      }
      if (matched) {
        if (matched.mode === PET_STATES.STORED) {
          companion.stored = true;
          companion.mode = PET_STATES.STORED;
          companion.model.setStored(true);
        } else if (matched.mode && ACTIVE_MODES.has(matched.mode)) {
          companion.stored = false;
          companion.mode = matched.mode;
          companion.model.setStored(false);
        }
      }
      companion.lastCommand = {
        sequenceId,
        commandKey: matched?.commandKey ?? null,
        slot: matched?.slot ?? null,
        phrase: params || matched?.phrase || '',
        commandHash,
        targetId: payloadTargetId ?? companion.targetId,
        atMs,
      };
    }

    pushHistory({
      sequenceId,
      direction: 'inbound',
      companionId: companion?.id ?? null,
      commandKey: matched?.commandKey ?? null,
      slot: matched?.slot ?? null,
      phrase: params || matched?.phrase || '',
      commandHash,
      targetId: payloadTargetId,
      status: 'enqueued',
      packetBytes: null,
      atMs,
    });
    lastError = null;
    notify();
    return Object.freeze({
      ok: true,
      applied: true,
      kind: 'CM_commandQueueEnqueue',
      companionId: companion?.id ?? null,
      commandKey: matched?.commandKey ?? null,
      sequenceId,
    });
  }

  function applyCommandQueueRemove(payload) {
    const sequenceId = Number.isInteger(payload?.sequenceId) ? (payload.sequenceId >>> 0) : 0;
    const status = Number.isInteger(payload?.status) ? payload.status : 0;
    for (let i = history.length - 1; i >= 0; i -= 1) {
      if (history[i].sequenceId === sequenceId) {
        history[i] = { ...history[i], status: status === 0 ? 'completed' : `removed:${status}` };
        break;
      }
    }
    notify();
    return Object.freeze({ ok: true, applied: true, kind: 'CM_commandQueueRemove', sequenceId, status });
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return fail('invalid_message', 'Expected a message object.');
    }

    if (msg.type === 'BaselinesMessage' || msg.type === 'DeltasMessage') {
      if (!msg.supported || !msg.fields) {
        return Object.freeze({ ok: true, applied: false, reason: 'unsupported_object' });
      }
      const targetId = normalizeId(msg.target);
      const tagName = msg.tagName ?? (msg.wireTag === OBJECT_TAGS.CREO ? 'CREO' : msg.wireTag === OBJECT_TAGS.TANO ? 'TANO' : null);
      if (tagName !== 'CREO' && tagName !== 'TANO') {
        return Object.freeze({ ok: true, applied: false, reason: 'ignored_tag' });
      }
      accumulator.apply(msg);
      const merged = targetId ? accumulator.getObject(targetId) : null;
      return applyObjectFields(targetId, msg.wireTag, tagName, msg.fields, merged);
    }

    if (msg.type === 'ObjControllerMessage') {
      const code = msg.code;
      if (code === CM_CODES.CM_commandQueueEnqueue) {
        return applyCommandQueueEnqueue(msg.target, msg.payload);
      }
      if (code === CM_CODES.CM_commandQueueRemove) {
        return applyCommandQueueRemove(msg.payload);
      }
      return Object.freeze({ ok: true, applied: false, reason: 'ignored_controller_code', code });
    }

    if (msg.type === 'SceneDestroyObject') {
      const targetId = normalizeId(msg.networkId ?? msg.objectId ?? msg.id);
      if (!targetId || !companions.has(targetId)) {
        return Object.freeze({ ok: true, applied: false, reason: 'unknown_companion' });
      }
      const record = companions.get(targetId);
      record.dismissed = true;
      record.stored = true;
      record.mode = PET_STATES.DISMISSED;
      record.model.setStored(true);
      record.model.setTarget(null);
      if (selectedId === targetId) pickNextSelected();
      notify();
      return Object.freeze({ ok: true, applied: true, kind: 'SceneDestroyObject', companionId: targetId });
    }

    if (msg.type === 'companion' || msg.type === 'spawnCompanion') {
      const id = normalizeId(msg.id ?? msg.companionId);
      if (!id) return fail('invalid_id', 'Companion ID is invalid.');
      const record = ensureCompanion(id, msg);
      if (!record) return fail('companion_limit', 'Maximum companion count reached.');
      if (typeof msg.name === 'string') record.name = sanitizeText(msg.name, 64) || record.name;
      if (msg.targetId !== undefined) {
        record.targetId = normalizeId(msg.targetId);
        record.model.setTarget(record.targetId);
      }
      if (ACTIVE_MODES.has(msg.mode)) {
        record.mode = msg.mode;
        record.stored = msg.mode === PET_STATES.STORED;
        record.model.setStored(record.stored);
      }
      lastError = null;
      notify();
      return Object.freeze({ ok: true, applied: true, kind: 'companion', companionId: record.id });
    }

    return Object.freeze({ ok: true, applied: false, reason: 'unhandled_message' });
  }

  function applyPacket(bytes) {
    const view = toUint8View(bytes);
    if (!view || view.byteLength < 6) {
      return fail('invalid_packet', 'Packet must be a non-empty Uint8Array of at least 6 bytes.');
    }
    const r = new Reader(view);
    const members = r.u16();
    const cmd = r.u32();

    try {
      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        const parsed = parseParityObjectMessage(view);
        if (!parsed) return Object.freeze({ ok: true, applied: false, reason: 'unsupported_object' });
        return applyMessage(parsed);
      }

      if (members === 5 && cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        if (view.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          return fail('invalid_packet', 'ObjControllerMessage packet is truncated.');
        }
        const flags = r.u32();
        const code = r.int();
        const target = r.id();
        const value = r.float();
        const body = view.subarray(OBJ_CONTROLLER_HEADER_BYTES);
        const parsedPayload = parseParityControllerPayload(code, body);
        if (!parsedPayload) {
          return Object.freeze({ ok: true, applied: false, reason: 'unsupported_controller_code', code });
        }
        const payload = (
          typeof parsedPayload === 'object' &&
          Object.hasOwn(parsedPayload, 'decoded') &&
          Object.hasOwn(parsedPayload, 'payload')
        )
          ? parsedPayload.payload
          : parsedPayload;
        return applyMessage({
          type: 'ObjControllerMessage',
          flags,
          code,
          target,
          value,
          payload,
        });
      }

      const parsed = parseParityMessage(view);
      if (!parsed) return Object.freeze({ ok: true, applied: false, reason: 'unhandled_opcode' });
      return applyMessage(parsed);
    } catch (err) {
      return fail('protocol_error', err?.message ?? 'Failed to decode packet.');
    }
  }

  function resolveCompanion(id, { allowDismissed = false } = {}) {
    const targetId = id === undefined || id === null ? selectedId : normalizeId(id);
    if (!targetId) return { error: fail('unknown_companion', 'Companion not found.') };
    const record = companions.get(targetId);
    if (!record) return { error: fail('unknown_companion', 'Companion not found.') };
    if (!allowDismissed && record.dismissed) {
      return { error: fail('companion_dismissed', 'Companion has been dismissed.') };
    }
    return { record };
  }

  function selectCompanion(id) {
    const { record, error } = resolveCompanion(id);
    if (error) return setError(error.code, error.error);
    selectedId = record.id;
    lastError = null;
    notify();
    return Object.freeze({ ok: true, selectedId: record.id });
  }

  function trainCommand(id, slot, phrase) {
    const { record, error } = resolveCompanion(id);
    if (error) return setError(error.code, error.error);

    const slotKey = normalizeSlotKey(slot);
    if (!slotKey) return setError('invalid_slot', 'Command slot key is invalid.');

    const cleanPhrase = sanitizeText(phrase, 64);
    if (!cleanPhrase) return setError('invalid_phrase', 'Command phrase cannot be empty.');

    if (!record.trainedCommands.has(slotKey) && record.trainedCommands.size >= SWG_DROID_LIMITS.maxSlots) {
      return setError('slots_full', `Maximum of ${SWG_DROID_LIMITS.maxSlots} command slots reached.`);
    }

    const existing = record.trainedCommands.get(slotKey);
    const defaultSpec = Object.hasOwn(DROID_COMMANDS, slotKey) ? DROID_COMMANDS[slotKey] : null;
    const commandKey = existing?.commandKey ?? defaultSpec?.key ?? slotKey;
    const label = existing?.label ?? defaultSpec?.label ?? slotKey;
    const cooldownMs = existing?.cooldownMs ?? defaultSpec?.cooldownMs ?? 1_500;
    const requiresTarget = existing?.requiresTarget ?? defaultSpec?.requiresTarget ?? false;
    const commandHash = existing?.commandHash ?? defaultSpec?.commandHash ?? opcode(`droid_${slotKey}`);
    const mode = existing?.mode ?? defaultSpec?.mode ?? null;

    const okSet = record.model.setCommand(slotKey, {
      name: cleanPhrase,
      cooldownMs,
      requiresTarget,
    });
    if (!okSet) return setError('slots_full', 'Failed to register command slot.');

    record.trainedCommands.set(slotKey, {
      slot: slotKey,
      commandKey,
      label,
      phrase: cleanPhrase,
      cooldownMs,
      requiresTarget,
      commandHash,
      mode,
    });
    lastError = null;
    notify();
    return Object.freeze({
      ok: true,
      companionId: record.id,
      slot: slotKey,
      commandKey,
      phrase: cleanPhrase,
    });
  }

  function findCommandEntry(record, commandKey) {
    if (typeof commandKey !== 'string') return null;
    const trimmed = commandKey.trim();
    if (!trimmed) return null;
    if (record.trainedCommands.has(trimmed)) return record.trainedCommands.get(trimmed);
    const lower = trimmed.toLowerCase();
    for (const entry of record.trainedCommands.values()) {
      if (
        entry.commandKey.toLowerCase() === lower ||
        entry.phrase.toLowerCase() === lower
      ) {
        return entry;
      }
    }
    return null;
  }

  function setFollowMode(id, mode) {
    const { record, error } = resolveCompanion(id);
    if (error) return setError(error.code, error.error);

    const normalized = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
    if (!ACTIVE_MODES.has(normalized)) {
      return setError('invalid_mode', `Unsupported companion mode: ${normalized || String(mode)}.`);
    }
    record.mode = normalized;
    record.stored = normalized === PET_STATES.STORED;
    record.model.setStored(record.stored);
    lastError = null;
    notify();
    return Object.freeze({ ok: true, companionId: record.id, mode: record.mode, stored: record.stored });
  }

  function dismissCompanion(id) {
    const { record, error } = resolveCompanion(id, { allowDismissed: true });
    if (error) return setError(error.code, error.error);

    if (record.dismissed) {
      return Object.freeze({
        ok: true,
        companionId: record.id,
        mode: PET_STATES.DISMISSED,
        alreadyDismissed: true,
      });
    }

    record.dismissed = true;
    record.stored = true;
    record.mode = PET_STATES.DISMISSED;
    record.targetId = null;
    record.model.setStored(true);
    record.model.setTarget(null);
    if (selectedId === record.id) pickNextSelected();
    lastError = null;
    notify();
    return Object.freeze({ ok: true, companionId: record.id, mode: PET_STATES.DISMISSED });
  }

  function issueCommand(id, commandKey) {
    if (typeof commandKey === 'string' && commandKey.trim().toLowerCase() === PET_STATES.DISMISSED) {
      return dismissCompanion(id);
    }
    if (typeof commandKey === 'string' && commandKey.trim().toLowerCase() === 'dismiss') {
      return dismissCompanion(id);
    }

    const { record, error } = resolveCompanion(id);
    if (error) return setError(error.code, error.error);

    const entry = findCommandEntry(record, commandKey);
    if (!entry) return setError('unknown_command', `Unknown droid/pet command: ${String(commandKey)}.`);

    const nextSeq = seq + 1;
    const sequenceId = nextSeq >>> 0;
    const targetId = record.targetId ?? record.id;
    let packet;
    try {
      packet = encodeObjControllerMessage({
        flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
        code: CM_CODES.CM_commandQueueEnqueue,
        target: ownerId ?? record.id,
        payload: {
          sequenceId,
          commandHash: entry.commandHash,
          targetId,
          params: entry.phrase,
        },
      });
    } catch {
      return setError('invalid_network_id', 'Companion or target ID must be a valid numeric NetworkId.');
    }

    record.model.setTarget(record.targetId);
    const result = record.model.triggerCommand(entry.slot);
    if (!result.ok) {
      return setError(result.code, result.error);
    }

    seq = nextSeq;
    const atMs = readNow();

    if (entry.mode === PET_STATES.STORED) {
      record.stored = true;
      record.mode = PET_STATES.STORED;
      record.model.setStored(true);
    } else if (entry.mode && ACTIVE_MODES.has(entry.mode)) {
      record.stored = false;
      record.mode = entry.mode;
      record.model.setStored(false);
    }

    record.lastCommand = {
      sequenceId,
      commandKey: entry.commandKey,
      slot: entry.slot,
      phrase: entry.phrase,
      commandHash: entry.commandHash,
      targetId,
      atMs,
    };

    pushHistory({
      sequenceId,
      direction: 'outbound',
      companionId: record.id,
      commandKey: entry.commandKey,
      slot: entry.slot,
      phrase: entry.phrase,
      commandHash: entry.commandHash,
      targetId,
      status: 'sent',
      packetBytes: packet.byteLength,
      atMs,
    });

    lastError = null;
    notify();
    return Object.freeze({
      ok: true,
      companionId: record.id,
      commandKey: entry.commandKey,
      slot: entry.slot,
      phrase: entry.phrase,
      targetId,
      sequenceId,
      commandHash: entry.commandHash,
      readyAtMs: result.command.readyAtMs,
      packet: Uint8Array.from(packet),
    });
  }

  function togglePetToolbar(open) {
    toolbarOpen = open === undefined ? !toolbarOpen : Boolean(open);
    notify();
    return toolbarOpen;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe requires a function');
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      return () => {};
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    accumulator = new ObjectDeltaAccumulator({ maxObjects: maxCompanions * 4 });
    companions.clear();
    selectedId = null;
    toolbarOpen = Boolean(options.toolbarOpen);
    history = [];
    lastError = null;
    seq = 0;
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectCompanion,
    trainCommand,
    issueCommand,
    setFollowMode,
    togglePetToolbar,
    dismissCompanion,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

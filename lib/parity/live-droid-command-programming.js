// Live Droid Command Programming runtime (closes 1078 CM_droidCommandProgramming).
// Pure, zero-host-path ESM: no Node built-ins, no Node byte-buffer globals, no DOM globals.
// Reuses existing lib/parity/ exports:
//   - controller-wave5.js (CONTROLLER_WAVE5_CODES, CONTROLLER_WAVE5_NAMES_BY_CODE,
//                          parseDroidCommandProgramming, encodeDroidCommandProgramming)
//   - ui-mediators-tier6.js (DroidCommandModel, SWG_DROID_LIMITS)
//   - ui-mediators.js (SAFE_KEY_RE)
//   - index.js (getParityControllerOwner, parseParityControllerPayload)
//   - ../login.js (LoginError, opcode)

import { LoginError, opcode } from '../login.js';
import {
  CONTROLLER_WAVE5_CODES,
  CONTROLLER_WAVE5_NAMES_BY_CODE,
  encodeDroidCommandProgramming,
  parseDroidCommandProgramming,
} from './controller-wave5.js';
import {
  DroidCommandModel,
  SWG_DROID_LIMITS,
} from './ui-mediators-tier6.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import {
  getParityControllerOwner,
  parseParityControllerPayload,
} from './index.js';

export const DROID_COMMAND_PROGRAMMING_CODE =
  CONTROLLER_WAVE5_CODES.CM_droidCommandProgramming;

export const DROID_COMMAND_PROGRAMMING_NAME =
  CONTROLLER_WAVE5_NAMES_BY_CODE[DROID_COMMAND_PROGRAMMING_CODE];

export const DROID_COMMAND_PROGRAMMING_OWNER =
  getParityControllerOwner(DROID_COMMAND_PROGRAMMING_CODE);

export const DROID_COMMAND_PROGRAMMING_LIMITS = Object.freeze({
  maxSlots: SWG_DROID_LIMITS.maxSlots,
  maxPhraseLength: 64,
  maxMemoryBytes: 1024,
  maxMemoryCap: 65_536,
  maxChipsPerBatch: 64,
  maxChipsCap: 128,
  maxHistory: 64,
  maxHistoryCap: 512,
  maxListeners: 64,
  maxPacketBytes: 65_536,
});

export const DEFAULT_DROID_PHRASES = Object.freeze([
  '/follow',
  '/stay',
  '/guard',
  '/attack',
  '/patrol',
  '/store',
  '/recharge',
  '/repair',
]);

const OBJ_CONTROLLER_MESSAGE_OPCODE = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DECIMAL_INT_RE = /^(?:0|-?[1-9]\d{0,18})$/;
const CONTROL_OR_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;
const UNSAFE_PHRASE_RE = /[<>`]|(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i;
const UTF8_ENCODER = new TextEncoder();

function fail(code, error) {
  return Object.freeze({ ok: false, code, error });
}

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key.toLowerCase());
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isDenseArray(value) {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!Object.hasOwn(value, i)) return false;
  }
  return true;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  if (truncated < min) return min;
  if (truncated > max) return max;
  return truncated;
}

function utf8ByteLength(text) {
  return UTF8_ENCODER.encode(text).byteLength;
}

function makeSlotKey(index) {
  const key = `slot_${index}`;
  if (!SAFE_KEY_RE.test(key) || FORBIDDEN_KEYS.has(key)) {
    throw new RangeError(`Unsafe slot key: ${key}`);
  }
  return key;
}

function parseNetworkId(value, { allowZero = false } = {}) {
  let n;
  if (typeof value === 'bigint') {
    n = value;
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) return null;
    n = BigInt(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!DECIMAL_INT_RE.test(trimmed)) return null;
    n = BigInt(trimmed);
  } else if (value === null && allowZero) {
    return 0n;
  } else {
    return null;
  }
  if (n < INT64_MIN || n > INT64_MAX) return null;
  if (n < 0n) return null;
  if (!allowZero && n === 0n) return null;
  return n;
}

function formatDeviceId(n) {
  return n === null || n === 0n ? null : n.toString();
}

function validatePhrase(raw, maxPhraseLength) {
  if (typeof raw !== 'string') {
    return fail('invalid_phrase', 'Command phrase must be a string.');
  }
  if (typeof raw.isWellFormed === 'function' && !raw.isWellFormed()) {
    return fail('invalid_phrase', 'Command phrase must be well-formed Unicode.');
  }
  if (CONTROL_OR_BIDI_RE.test(raw)) {
    return fail('unsafe_phrase', 'Command phrase contains disallowed control or bidi characters.');
  }
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) {
    return fail('empty_phrase', 'Command phrase cannot be empty.');
  }
  if (normalized.length > maxPhraseLength) {
    return fail('phrase_too_long', `Command phrase exceeds max length of ${maxPhraseLength}.`);
  }
  if (isForbiddenKey(normalized)) {
    return fail('unsafe_phrase', 'Command phrase cannot be a reserved prototype key.');
  }
  if (UNSAFE_PHRASE_RE.test(normalized)) {
    return fail('unsafe_phrase', 'Command phrase contains disallowed markup or URI sequence.');
  }
  const byteLength = utf8ByteLength(normalized);
  return Object.freeze({ ok: true, phrase: normalized, byteLength });
}

function validateChipList(raw, maxChips, fieldName) {
  if (raw === undefined) return Object.freeze({ ok: true, ids: [] });
  if (!isDenseArray(raw)) {
    return fail('invalid_chips', `${fieldName} must be a dense array.`);
  }
  if (raw.length > maxChips) {
    return fail('chip_limit_exceeded', `${fieldName} exceeds limit of ${maxChips}.`);
  }
  const seen = new Set();
  const ids = [];
  for (let i = 0; i < raw.length; i += 1) {
    const parsed = parseNetworkId(raw[i], { allowZero: false });
    if (parsed === null) {
      return fail('invalid_chip_id', `${fieldName}[${i}] is not a valid positive NetworkId.`);
    }
    const idStr = parsed.toString();
    if (!seen.has(idStr)) {
      seen.add(idStr);
      ids.push(idStr);
    }
  }
  return Object.freeze({ ok: true, ids });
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

function defaultClock() {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

export function createDroidCommandProgrammingRuntime(opts = {}) {
  if (opts !== undefined && !isPlainObject(opts)) {
    throw new TypeError('createDroidCommandProgrammingRuntime options must be a plain object');
  }
  const options = opts ?? {};
  if (hasForbiddenOwnKey(options)) {
    throw new TypeError('Options contain forbidden prototype key');
  }

  const slotCount = clampInt(
    options.slotCount,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxSlots,
    1,
    SWG_DROID_LIMITS.maxSlots,
  );
  const maxPhraseLength = clampInt(
    options.maxPhraseLength,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxPhraseLength,
    1,
    256,
  );
  const maxMemoryBytes = clampInt(
    options.maxMemoryBytes,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxMemoryBytes,
    1,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxMemoryCap,
  );
  const maxChips = clampInt(
    options.maxChips,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxChipsPerBatch,
    1,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxChipsCap,
  );
  const maxHistory = clampInt(
    options.maxHistory,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxHistory,
    0,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxHistoryCap,
  );
  const maxListeners = clampInt(
    options.maxListeners,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxListeners,
    1,
    256,
  );
  const maxPacketBytes = clampInt(
    options.maxPacketBytes,
    DROID_COMMAND_PROGRAMMING_LIMITS.maxPacketBytes,
    16,
    1_048_576,
  );
  const clockFn = typeof options.clock === 'function' ? options.clock : defaultClock;

  function readNow() {
    const raw = clockFn();
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  }

  function createEmptySlots() {
    return Array.from({ length: slotCount }, (_, index) => ({
      index,
      key: makeSlotKey(index),
      phrase: '',
      byteLength: 0,
      occupied: false,
    }));
  }

  let slots = createEmptySlots();
  let selectedSlot = 0;
  let droidControlDevice = null;
  if (options.droidControlDevice !== undefined && options.droidControlDevice !== null) {
    const initialDevice = parseNetworkId(options.droidControlDevice, { allowZero: true });
    if (initialDevice === null) {
      throw new TypeError('Invalid initial droidControlDevice NetworkId');
    }
    droidControlDevice = formatDeviceId(initialDevice);
  }
  let chipsToAdd = [];
  let chipsToRemove = [];
  let revision = 0;
  let lastError = null;
  let history = [];
  let commandModel = new DroidCommandModel({ clock: readNow });
  const listeners = new Set();

  function syncCommandModel() {
    const nextModel = new DroidCommandModel({ clock: readNow });
    nextModel.setStored(droidControlDevice === null);
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      if (slot.occupied) {
        nextModel.setCommand(slot.key, {
          name: slot.phrase,
          cooldownMs: 0,
          requiresTarget: false,
        });
      }
    }
    commandModel = nextModel;
  }

  syncCommandModel();

  function computeUsedMemoryBytes() {
    let total = 0;
    for (let i = 0; i < slots.length; i += 1) {
      total += slots[i].byteLength;
    }
    return total;
  }

  function countOccupiedSlots() {
    let count = 0;
    for (let i = 0; i < slots.length; i += 1) {
      if (slots[i].occupied) count += 1;
    }
    return count;
  }

  function recordHistory(action, detail = {}) {
    if (maxHistory <= 0) return;
    history.push({
      seq: revision,
      timeMs: readNow(),
      action,
      ...detail,
    });
    if (history.length > maxHistory) {
      history = history.slice(history.length - maxHistory);
    }
  }

  function setError(result) {
    lastError = result.error;
    return result;
  }

  function buildSnapshot() {
    const usedMemoryBytes = computeUsedMemoryBytes();
    const occupiedCount = countOccupiedSlots();
    const snapshot = {
      code: DROID_COMMAND_PROGRAMMING_CODE,
      type: DROID_COMMAND_PROGRAMMING_NAME,
      owner: DROID_COMMAND_PROGRAMMING_OWNER,
      revision,
      droidControlDevice,
      selectedSlot,
      slotCount,
      occupiedCount,
      maxPhraseLength,
      usedMemoryBytes,
      remainingMemoryBytes: Math.max(0, maxMemoryBytes - usedMemoryBytes),
      maxMemoryBytes,
      chipsToAdd: [...chipsToAdd],
      chipsToRemove: [...chipsToRemove],
      slots: slots.map((slot) => ({
        index: slot.index,
        key: slot.key,
        phrase: slot.phrase,
        byteLength: slot.byteLength,
        occupied: slot.occupied,
        selected: slot.index === selectedSlot,
      })),
      commands: slots.filter((slot) => slot.occupied).map((slot) => slot.phrase),
      model: commandModel.getSnapshot(),
      lastError,
      history: history.map((entry) => ({ ...entry })),
    };
    return deepFreeze(snapshot);
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    const snapshotListeners = [...listeners];
    for (let i = 0; i < snapshotListeners.length; i += 1) {
      try {
        snapshotListeners[i](snap);
      } catch {
        // Isolate subscriber errors so runtime state and sibling listeners stay healthy.
      }
    }
  }

  function validateCommandPhrases(list) {
    if (!isDenseArray(list)) {
      return fail('invalid_commands', 'commands must be a dense array.');
    }
    if (list.length > slotCount) {
      return fail('slot_overflow', `Command count ${list.length} exceeds slot capacity ${slotCount}.`);
    }
    const seen = new Set();
    const validated = [];
    let totalBytes = 0;
    for (let i = 0; i < list.length; i += 1) {
      const check = validatePhrase(list[i], maxPhraseLength);
      if (!check.ok) return fail(check.code, `commands[${i}]: ${check.error}`);
      const key = check.phrase.toLowerCase();
      if (seen.has(key)) {
        return fail('duplicate_phrase', `Duplicate command phrase: ${check.phrase}`);
      }
      seen.add(key);
      totalBytes += check.byteLength;
      if (totalBytes > maxMemoryBytes) {
        return fail('memory_exceeded', `Program memory ${totalBytes} bytes exceeds cap ${maxMemoryBytes} bytes.`);
      }
      validated.push({ phrase: check.phrase, byteLength: check.byteLength });
    }
    return Object.freeze({ ok: true, entries: validated, totalBytes });
  }

  function applyMessage(msg, meta = null) {
    if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) {
      return setError(fail('invalid_message', 'Message must be a safe plain object.'));
    }

    let body = msg;
    if (Object.hasOwn(msg, 'payload') || Object.hasOwn(msg, 'decoded')) {
      if (msg.code !== undefined && msg.code !== DROID_COMMAND_PROGRAMMING_CODE) {
        return setError(fail('wrong_opcode', `Expected CM code ${DROID_COMMAND_PROGRAMMING_CODE}.`));
      }
      const inner = msg.decoded ?? msg.payload;
      if (!isPlainObject(inner) || hasForbiddenOwnKey(inner)) {
        return setError(fail('invalid_message', 'Message payload must be a safe plain object.'));
      }
      body = inner;
    }

    if (body.code !== undefined && body.code !== DROID_COMMAND_PROGRAMMING_CODE) {
      return setError(fail('wrong_opcode', `Expected CM code ${DROID_COMMAND_PROGRAMMING_CODE}.`));
    }
    if (body.type !== undefined && body.type !== DROID_COMMAND_PROGRAMMING_NAME) {
      return setError(fail('wrong_type', `Expected message type ${DROID_COMMAND_PROGRAMMING_NAME}.`));
    }

    const deviceParsed = parseNetworkId(body.droidControlDevice, { allowZero: true });
    if (deviceParsed === null) {
      return setError(fail('invalid_droid_id', 'droidControlDevice must be a valid non-negative NetworkId.'));
    }
    const nextDevice = formatDeviceId(deviceParsed);

    const commandCheck = validateCommandPhrases(body.commands);
    if (!commandCheck.ok) return setError(commandCheck);

    const addCheck = validateChipList(body.chipsToAdd, maxChips, 'chipsToAdd');
    if (!addCheck.ok) return setError(addCheck);

    const removeCheck = validateChipList(body.chipsToRemove, maxChips, 'chipsToRemove');
    if (!removeCheck.ok) return setError(removeCheck);

    const nextSlots = createEmptySlots();
    for (let i = 0; i < commandCheck.entries.length; i += 1) {
      nextSlots[i].phrase = commandCheck.entries[i].phrase;
      nextSlots[i].byteLength = commandCheck.entries[i].byteLength;
      nextSlots[i].occupied = true;
    }

    slots = nextSlots;
    droidControlDevice = nextDevice;
    chipsToAdd = addCheck.ids;
    chipsToRemove = removeCheck.ids;
    lastError = null;
    revision += 1;
    syncCommandModel();
    recordHistory(meta?.source === 'packet' ? 'apply_packet' : 'apply_message', {
      commandCount: commandCheck.entries.length,
      usedMemoryBytes: commandCheck.totalBytes,
      droidControlDevice: nextDevice,
    });
    notify();

    return Object.freeze({
      ok: true,
      code: DROID_COMMAND_PROGRAMMING_CODE,
      revision,
      commandCount: commandCheck.entries.length,
      usedMemoryBytes: commandCheck.totalBytes,
      remainingMemoryBytes: Math.max(0, maxMemoryBytes - commandCheck.totalBytes),
      droidControlDevice: nextDevice,
    });
  }

  function applyPacket(bytes) {
    if (!(bytes instanceof Uint8Array)) {
      return setError(fail('invalid_packet', 'Packet must be a Uint8Array.'));
    }
    if (bytes.buffer?.detached) {
      return setError(fail('invalid_packet', 'Packet backing ArrayBuffer is detached.'));
    }
    if (bytes.byteLength === 0 || bytes.byteLength > maxPacketBytes) {
      return setError(fail('invalid_packet', `Packet byte length ${bytes.byteLength} is out of bounds.`));
    }

    let decoded;
    let envelope = null;
    try {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const isObjController =
        bytes.byteLength >= OBJ_CONTROLLER_HEADER_BYTES &&
        view.getUint16(0, true) === 5 &&
        view.getUint32(2, true) === OBJ_CONTROLLER_MESSAGE_OPCODE;

      if (isObjController) {
        const flags = view.getUint32(6, true);
        const code = view.getInt32(10, true);
        const target = view.getBigInt64(14, true);
        const value = view.getFloat32(22, true);
        if (code !== DROID_COMMAND_PROGRAMMING_CODE) {
          return setError(fail('wrong_opcode', `Expected CM code ${DROID_COMMAND_PROGRAMMING_CODE}, got ${code}.`));
        }
        if (!Number.isFinite(value)) {
          return setError(fail('invalid_packet', 'ObjControllerMessage value must be finite.'));
        }
        envelope = { flags, code, target: target.toString(), value };
        decoded = parseParityControllerPayload(
          DROID_COMMAND_PROGRAMMING_CODE,
          bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES),
        );
      } else {
        decoded = parseDroidCommandProgramming(bytes);
      }
    } catch (err) {
      return setError(fail('protocol_error', err?.message || 'Failed to decode CM_droidCommandProgramming packet.'));
    }

    if (!decoded) {
      return setError(fail('protocol_error', 'Decoder returned empty payload.'));
    }
    return applyMessage(decoded, { source: 'packet', byteLength: bytes.byteLength, envelope });
  }

  function validateSlotIndex(idx) {
    if (typeof idx !== 'number' || !Number.isFinite(idx) || !Number.isInteger(idx)) {
      return fail('invalid_slot', 'Slot index must be a finite integer.');
    }
    if (idx < 0 || idx >= slotCount) {
      return fail('invalid_slot', `Slot index ${idx} is out of bounds (0..${slotCount - 1}).`);
    }
    return Object.freeze({ ok: true, index: idx });
  }

  function selectSlot(idx) {
    const check = validateSlotIndex(idx);
    if (!check.ok) return setError(check);
    const changed = selectedSlot !== check.index;
    selectedSlot = check.index;
    lastError = null;
    if (changed) {
      revision += 1;
      recordHistory('select_slot', { slotIndex: check.index });
      notify();
    }
    return Object.freeze({
      ok: true,
      selectedSlot: check.index,
      changed,
    });
  }

  function assignPhrase(idx, phrase) {
    const slotCheck = validateSlotIndex(idx);
    if (!slotCheck.ok) return setError(slotCheck);

    const phraseCheck = validatePhrase(phrase, maxPhraseLength);
    if (!phraseCheck.ok) return setError(phraseCheck);

    const candidateLower = phraseCheck.phrase.toLowerCase();
    for (let i = 0; i < slots.length; i += 1) {
      if (i === slotCheck.index || !slots[i].occupied) continue;
      if (slots[i].phrase.toLowerCase() === candidateLower) {
        return setError(fail('duplicate_phrase', `Phrase "${phraseCheck.phrase}" is already assigned to slot ${i}.`));
      }
    }

    const currentUsed = computeUsedMemoryBytes();
    const projectedUsed = currentUsed - slots[slotCheck.index].byteLength + phraseCheck.byteLength;
    if (projectedUsed > maxMemoryBytes) {
      return setError(fail('memory_exceeded', `Program memory ${projectedUsed} bytes exceeds cap ${maxMemoryBytes} bytes.`));
    }

    slots[slotCheck.index].phrase = phraseCheck.phrase;
    slots[slotCheck.index].byteLength = phraseCheck.byteLength;
    slots[slotCheck.index].occupied = true;
    selectedSlot = slotCheck.index;
    lastError = null;
    revision += 1;
    syncCommandModel();
    recordHistory('assign_phrase', {
      slotIndex: slotCheck.index,
      phrase: phraseCheck.phrase,
      byteLength: phraseCheck.byteLength,
    });
    notify();

    return Object.freeze({
      ok: true,
      slotIndex: slotCheck.index,
      phrase: phraseCheck.phrase,
      byteLength: phraseCheck.byteLength,
      usedMemoryBytes: projectedUsed,
      remainingMemoryBytes: Math.max(0, maxMemoryBytes - projectedUsed),
    });
  }

  function clearSlot(idx) {
    const slotCheck = validateSlotIndex(idx);
    if (!slotCheck.ok) return setError(slotCheck);

    const slot = slots[slotCheck.index];
    const cleared = slot.occupied;
    slot.phrase = '';
    slot.byteLength = 0;
    slot.occupied = false;
    lastError = null;
    revision += 1;
    syncCommandModel();
    recordHistory('clear_slot', { slotIndex: slotCheck.index, cleared });
    notify();

    const usedMemoryBytes = computeUsedMemoryBytes();
    return Object.freeze({
      ok: true,
      slotIndex: slotCheck.index,
      cleared,
      usedMemoryBytes,
      remainingMemoryBytes: Math.max(0, maxMemoryBytes - usedMemoryBytes),
    });
  }

  function buildProgrammingPacket(droidId, entries) {
    const rawDevice = droidId !== undefined ? droidId : droidControlDevice;
    const parsedDevice = parseNetworkId(rawDevice, { allowZero: false });
    if (parsedDevice === null) {
      throw new LoginError('invalid');
    }

    let commands;
    let addIds;
    let removeIds;

    if (entries === undefined) {
      commands = slots.filter((s) => s.occupied).map((s) => s.phrase);
      addIds = [...chipsToAdd];
      removeIds = [...chipsToRemove];
    } else if (Array.isArray(entries)) {
      if (!isDenseArray(entries) || entries.length > slotCount) {
        throw new LoginError('invalid');
      }
      const rawPhrases = [];
      const rawChips = [];
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (typeof entry === 'string') {
          rawPhrases.push(entry);
        } else if (isPlainObject(entry) && !hasForbiddenOwnKey(entry)) {
          rawPhrases.push(entry.phrase);
          if (entry.chipId !== undefined) rawChips.push(entry.chipId);
        } else {
          throw new LoginError('invalid');
        }
      }
      const phraseCheck = validateCommandPhrases(rawPhrases);
      if (!phraseCheck.ok) throw new LoginError('invalid');
      const chipCheck = validateChipList(rawChips, maxChips, 'chipsToAdd');
      if (!chipCheck.ok) throw new LoginError('invalid');
      commands = phraseCheck.entries.map((e) => e.phrase);
      addIds = chipCheck.ids;
      removeIds = [...chipsToRemove];
    } else if (isPlainObject(entries) && !hasForbiddenOwnKey(entries)) {
      const cmdSource =
        entries.commands !== undefined
          ? entries.commands
          : slots.filter((s) => s.occupied).map((s) => s.phrase);
      const phraseCheck = validateCommandPhrases(cmdSource);
      if (!phraseCheck.ok) throw new LoginError('invalid');
      const addCheck = validateChipList(
        entries.chipsToAdd !== undefined ? entries.chipsToAdd : chipsToAdd,
        maxChips,
        'chipsToAdd',
      );
      if (!addCheck.ok) throw new LoginError('invalid');
      const remCheck = validateChipList(
        entries.chipsToRemove !== undefined ? entries.chipsToRemove : chipsToRemove,
        maxChips,
        'chipsToRemove',
      );
      if (!remCheck.ok) throw new LoginError('invalid');
      commands = phraseCheck.entries.map((e) => e.phrase);
      addIds = addCheck.ids;
      removeIds = remCheck.ids;
    } else {
      throw new LoginError('invalid');
    }

    const encoded = encodeDroidCommandProgramming({
      commands,
      chipsToAdd: addIds,
      chipsToRemove: removeIds,
      droidControlDevice: parsedDevice.toString(),
    });
    return Uint8Array.from(encoded);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= maxListeners) {
      throw new RangeError(`Subscriber limit of ${maxListeners} reached`);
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
    slots = createEmptySlots();
    selectedSlot = 0;
    droidControlDevice = null;
    chipsToAdd = [];
    chipsToRemove = [];
    lastError = null;
    history = [];
    revision += 1;
    syncCommandModel();
    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectSlot,
    assignPhrase,
    clearSlot,
    buildProgrammingPacket,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

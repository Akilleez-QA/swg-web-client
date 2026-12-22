// Live NPC Conversation & STF Dialogue runtime.
// Pure, zero-host-path ESM (pure Uint8Array/DataView codecs, zero Node-only imports).
// Reuses existing lib/parity/ codecs and models:
//   - iff-format-helpers.js: formatStfToken, parseStfTable
//   - controller-wave2.js: CM_npcConversationStart (221), Stop (222), Message (223), Responses (224)
//   - controller-wave7.js: CM_npcConversationSelect (225), CM_forwardNpcConversationMessage (357)
//   - controller-messages.js: OBJ_CONTROLLER_MESSAGE_OPCODE, CM_FLAGS
//   - gameplay-workflows.js: NpcConversationModel
//   - index.js: parseParityControllerPayload, getParityControllerOwner

import { formatStfToken, parseStfTable } from './iff-format-helpers.js';
import {
  CONTROLLER_WAVE2_CODES,
  CONTROLLER_WAVE2_NAMES_BY_CODE,
} from './controller-wave2.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
} from './controller-messages.js';
import { NpcConversationModel } from './gameplay-workflows.js';
import {
  getParityControllerOwner,
  parseParityControllerPayload,
} from './index.js';

export const NPC_CONVERSATION_CM_CODES = Object.freeze({
  CM_npcConversationStart: CONTROLLER_WAVE2_CODES.CM_npcConversationStart, // 221
  CM_npcConversationStop: CONTROLLER_WAVE2_CODES.CM_npcConversationStop, // 222
  CM_npcConversationMessage: CONTROLLER_WAVE2_CODES.CM_npcConversationMessage, // 223
  CM_npcConversationResponses: CONTROLLER_WAVE2_CODES.CM_npcConversationResponses, // 224
  CM_npcConversationSelect: CONTROLLER_WAVE7_CODES.CM_npcConversationSelect, // 225
  CM_forwardNpcConversationMessage: CONTROLLER_WAVE7_CODES.CM_forwardNpcConversationMessage, // 357
});

const SUPPORTED_CODE_SET = new Set(Object.values(NPC_CONVERSATION_CM_CODES));

const CODE_BY_TYPE = Object.freeze({
  CM_npcConversationStart: 221,
  CM_npcConversationStop: 222,
  CM_npcConversationMessage: 223,
  CM_npcConversationResponses: 224,
  CM_npcConversationSelect: 225,
  CM_forwardNpcConversationMessage: 357,
});

const TYPE_BY_CODE = Object.freeze({
  221: CONTROLLER_WAVE2_NAMES_BY_CODE[221],
  222: CONTROLLER_WAVE2_NAMES_BY_CODE[222],
  223: CONTROLLER_WAVE2_NAMES_BY_CODE[223],
  224: CONTROLLER_WAVE2_NAMES_BY_CODE[224],
  225: 'CM_npcConversationSelect',
  357: 'CM_forwardNpcConversationMessage',
});

export const DEFAULT_NPC_CONVERSATION_LIMITS = Object.freeze({
  maxHistory: 64,
  maxResponses: 32,
  maxStfTables: 64,
  maxStfEntriesPerTable: 4096,
  maxMessageLength: 1024,
  maxResponseLength: 256,
  maxNameLength: 128,
  maxRange: 6,
  shortcutLimit: 9,
  maxSubscribers: 64,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_TABLE_NAME_RE = /^[a-z0-9_./-]{1,128}$/i;
const DECIMAL_ID_RE = /^(?:0|-?[1-9]\d{0,18})$/;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const FULL_STF_REF_RE = /^@([a-z0-9_./-]+):([a-z0-9_./-]+)$/i;
const INLINE_STF_REF_RE = /@([a-z0-9_./-]+):([a-z0-9_./-]+)/gi;
const HTML_ENTITY_RE = /&(amp|lt|gt|quot|#39);/g;
const HTML_ENTITY_MAP = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
});

const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const UINT32_MAX = 0xffffffff;
const OBJ_CONTROLLER_HEADER_BYTES = 26;

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function isForbiddenKey(key) {
  if (typeof key !== 'string') return true;
  const trimmed = key.trim();
  if (!trimmed) return true;
  return (
    FORBIDDEN_KEYS.has(key) ||
    FORBIDDEN_KEYS.has(trimmed) ||
    FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function isByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return Boolean(bytes.buffer && !bytes.buffer.detached);
  } catch {
    return false;
  }
}

function sanitizeText(value, maxLength = DEFAULT_NPC_CONVERSATION_LIMITS.maxMessageLength) {
  if (typeof value !== 'string' || value.length === 0) return '';
  const wellFormed = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function unescapeHtmlEntities(text) {
  if (typeof text !== 'string' || text.indexOf('&') === -1) return text;
  return text.replace(HTML_ENTITY_RE, (match, name) => (
    Object.prototype.hasOwnProperty.call(HTML_ENTITY_MAP, name) ? HTML_ENTITY_MAP[name] : match
  ));
}

function normalizeNetworkId(value, allowZero = false) {
  let n;
  if (typeof value === 'bigint') {
    n = value;
  } else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    n = BigInt(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!DECIMAL_ID_RE.test(trimmed)) return null;
    n = BigInt(trimmed);
  } else {
    return null;
  }
  if (n < INT64_MIN || n > INT64_MAX) return null;
  if (!allowZero && n === 0n) return null;
  return n.toString();
}

function normalizeTableName(tableName) {
  if (typeof tableName !== 'string') return null;
  const normalized = tableName.trim().toLowerCase();
  if (!normalized || isForbiddenKey(normalized) || !SAFE_TABLE_NAME_RE.test(normalized)) {
    return null;
  }
  return normalized;
}

function normalizeStfKey(key) {
  if (typeof key !== 'string') return null;
  const normalized = key.trim().toLowerCase();
  if (!normalized || isForbiddenKey(normalized) || normalized.length > 200) {
    return null;
  }
  if (CONTROL_AND_BIDI_RE.test(normalized)) {
    CONTROL_AND_BIDI_RE.lastIndex = 0;
    return null;
  }
  return normalized;
}

function createEmptySpeaker() {
  return {
    id: null,
    life: null,
    name: '',
    title: '',
    conversationName: '',
    starter: 0,
    appearanceOverrideTemplateCrc: 0,
  };
}

function encodeSelectConversationPacket(targetId, index) {
  const idStr = normalizeNetworkId(targetId, true) ?? '0';
  const safeIndex = Number.isInteger(index) && index >= 0 ? index : 0;
  const out = new Uint8Array(OBJ_CONTROLLER_HEADER_BYTES);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const flags = CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER;
  view.setUint16(0, 5, true);
  view.setUint32(2, OBJ_CONTROLLER_MESSAGE_OPCODE, true);
  view.setUint32(6, flags >>> 0, true);
  view.setInt32(10, NPC_CONVERSATION_CM_CODES.CM_npcConversationSelect, true);
  view.setBigInt64(14, BigInt(idStr), true);
  view.setFloat32(22, safeIndex, true);
  return out;
}

function parseObjControllerHeader(bytes) {
  if (!isByteView(bytes)) return { ok: false, reason: 'invalidPacket' };
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
    return { ok: false, reason: 'truncatedPacket' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const memberCount = view.getUint16(0, true);
  const op = view.getUint32(2, true);
  if (memberCount !== 5 || op !== OBJ_CONTROLLER_MESSAGE_OPCODE) {
    return { ok: false, reason: 'invalidEnvelope' };
  }
  const flags = view.getUint32(6, true);
  const code = view.getInt32(10, true);
  const target = view.getBigInt64(14, true);
  const value = view.getFloat32(22, true);
  if (!Number.isFinite(value)) {
    return { ok: false, reason: 'nonFiniteEnvelopeValue' };
  }
  return {
    ok: true,
    flags,
    code,
    target: target.toString(),
    value,
    payload: bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES),
  };
}

function isValidStringId(sid) {
  return Boolean(
    sid &&
    typeof sid === 'object' &&
    typeof sid.table === 'string' &&
    sid.table.length > 0 &&
    typeof sid.name === 'string' &&
    sid.name.length > 0,
  );
}

function sanitizeProseArgs(proseArgs) {
  const out = Object.create(null);
  if (!proseArgs || typeof proseArgs !== 'object' || Array.isArray(proseArgs)) {
    return out;
  }
  const entries = proseArgs instanceof Map ? proseArgs.entries() : Object.entries(proseArgs);
  for (const [rawKey, rawVal] of entries) {
    if (isForbiddenKey(rawKey)) continue;
    if (rawVal === undefined || rawVal === null || typeof rawVal === 'symbol') continue;
    if (typeof rawVal === 'number' && !Number.isFinite(rawVal)) continue;
    out[rawKey] = sanitizeText(String(rawVal), DEFAULT_NPC_CONVERSATION_LIMITS.maxResponseLength);
  }
  return out;
}

function buildProseArgsFromPackage(prosePackage, resolveStringId) {
  const out = Object.create(null);
  if (!prosePackage || typeof prosePackage !== 'object') return out;

  const participantText = (p) => {
    if (!p || typeof p !== 'object') return '';
    if (typeof p.str === 'string' && p.str.trim().length > 0) {
      return sanitizeText(p.str, DEFAULT_NPC_CONVERSATION_LIMITS.maxNameLength);
    }
    if (isValidStringId(p.stringId)) {
      const resolved = resolveStringId(p.stringId, null);
      if (resolved.resolved) return resolved.text;
    }
    return '';
  };

  const actor = participantText(prosePackage.actor);
  const target = participantText(prosePackage.target);
  const other = participantText(prosePackage.other);
  if (actor) out.TU = actor;
  if (target) out.TT = target;
  if (other) out.TO = other;
  if (typeof prosePackage.digitInteger === 'number' && Number.isFinite(prosePackage.digitInteger)) {
    out.DI = String(Math.trunc(prosePackage.digitInteger));
  }
  if (typeof prosePackage.digitFloat === 'number' && Number.isFinite(prosePackage.digitFloat)) {
    out.DF = String(prosePackage.digitFloat);
  }
  return out;
}

function freezeSnapshot(stateObj) {
  const speaker = Object.freeze({ ...stateObj.speaker });
  const responses = Object.freeze(stateObj.responses.map((item) => Object.freeze({ ...item })));
  const choices = Object.freeze(stateObj.responses.map((item) => item.text));
  const history = Object.freeze(stateObj.history.map((item) => Object.freeze({ ...item })));
  const stfTables = Object.freeze([...stateObj.stfTables]);

  return Object.freeze({
    active: stateObj.state !== 'idle',
    state: stateObj.state,
    token: stateObj.token,
    speaker,
    currentMessage: stateObj.currentMessage,
    rawMessage: stateObj.rawMessage,
    prompt: stateObj.currentMessage,
    endLabel: stateObj.endLabel,
    responses,
    choices,
    history,
    stfTables,
    stfTableCount: stfTables.length,
    packetCount: stateObj.packetCount,
    rejectedCount: stateObj.rejectedCount,
    lastCode: stateObj.lastCode,
    lastType: stateObj.lastType,
  });
}

export function createNpcConversationRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const maxHistory = clampInt(options.maxHistory, DEFAULT_NPC_CONVERSATION_LIMITS.maxHistory, 4, 256);
  const maxResponses = clampInt(options.maxResponses, DEFAULT_NPC_CONVERSATION_LIMITS.maxResponses, 1, 64);
  const maxStfTables = clampInt(options.maxStfTables, DEFAULT_NPC_CONVERSATION_LIMITS.maxStfTables, 1, 512);
  const maxStfEntriesPerTable = clampInt(
    options.maxStfEntriesPerTable,
    DEFAULT_NPC_CONVERSATION_LIMITS.maxStfEntriesPerTable,
    1,
    50000,
  );
  const maxMessageLength = clampInt(
    options.maxMessageLength,
    DEFAULT_NPC_CONVERSATION_LIMITS.maxMessageLength,
    32,
    4096,
  );
  const maxResponseLength = clampInt(
    options.maxResponseLength,
    DEFAULT_NPC_CONVERSATION_LIMITS.maxResponseLength,
    16,
    1024,
  );
  const maxNameLength = clampInt(
    options.maxNameLength,
    DEFAULT_NPC_CONVERSATION_LIMITS.maxNameLength,
    16,
    256,
  );
  const maxRange = typeof options.maxRange === 'number' && Number.isFinite(options.maxRange)
    ? Math.max(1, options.maxRange)
    : DEFAULT_NPC_CONVERSATION_LIMITS.maxRange;

  let model = new NpcConversationModel({
    maxHistory,
    maxChoices: maxResponses,
    maxRange,
  });

  const stfTables = new Map();
  const listeners = new Set();

  let speaker = createEmptySpeaker();
  let currentMessage = '';
  let rawMessage = '';
  let responses = [];
  let history = [];
  let seq = 0;
  let clock = 0;
  let packetCount = 0;
  let rejectedCount = 0;
  let lastCode = null;
  let lastType = null;

  function nextTime(candidate) {
    if (candidate !== undefined) {
      if (typeof candidate !== 'number' || !Number.isFinite(candidate)) return null;
      if (candidate >= clock) clock = candidate;
      return candidate;
    }
    clock += 1;
    return clock;
  }

  function pushHistory(entry) {
    seq += 1;
    history.push({
      seq,
      role: entry.role,
      speakerId: entry.speakerId ?? null,
      speakerName: sanitizeText(entry.speakerName ?? '', maxNameLength),
      text: sanitizeText(entry.text ?? '', maxMessageLength),
      rawText: sanitizeText(entry.rawText ?? '', maxMessageLength),
      index: entry.index === undefined ? null : entry.index,
      code: entry.code === undefined ? null : entry.code,
      time: entry.time ?? clock,
    });
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
  }

  function resolveToken(tableName, keyName, proseArgs, maxLen = maxMessageLength) {
    const tName = normalizeTableName(tableName);
    const kName = normalizeStfKey(keyName);
    if (!tName || !kName) return { resolved: false, text: '' };
    const table = stfTables.get(tName);
    if (!table) return { resolved: false, text: '' };
    const formatted = formatStfToken(table, kName, sanitizeProseArgs(proseArgs));
    if (!formatted) return { resolved: false, text: '' };
    const plain = sanitizeText(unescapeHtmlEntities(formatted), maxLen);
    return { resolved: true, text: plain };
  }

  function resolveStringId(sid, proseArgs, maxLen = maxMessageLength) {
    if (!isValidStringId(sid)) return { resolved: false, text: '' };
    const res = resolveToken(sid.table, sid.name, proseArgs, maxLen);
    if (res.resolved) return res;
    const fallback = `@${sanitizeText(sid.table, 64)}:${sanitizeText(sid.name, 128)}`;
    return { resolved: false, text: sanitizeText(fallback, maxLen) };
  }

  function resolveTextOrStf(input, proseArgs, maxLen = maxMessageLength) {
    const raw = sanitizeText(typeof input === 'string' ? input : '', maxLen);
    if (!raw) return { resolved: false, raw: '', text: '' };

    const fullMatch = FULL_STF_REF_RE.exec(raw);
    if (fullMatch) {
      const hit = resolveToken(fullMatch[1], fullMatch[2], proseArgs, maxLen);
      if (hit.resolved) {
        return { resolved: true, raw, text: hit.text };
      }
      return { resolved: false, raw, text: raw };
    }

    let anyResolved = false;
    const replaced = raw.replace(INLINE_STF_REF_RE, (match, tableName, keyName) => {
      const hit = resolveToken(tableName, keyName, proseArgs, maxLen);
      if (hit.resolved) {
        anyResolved = true;
        return hit.text;
      }
      return match;
    });
    return { resolved: anyResolved, raw, text: sanitizeText(replaced, maxLen) };
  }

  function buildResponses(list) {
    const next = [];
    const count = Math.min(list.length, maxResponses);
    for (let i = 0; i < count; i += 1) {
      const rawText = Object.prototype.hasOwnProperty.call(list, i)
        ? sanitizeText(list[i], maxResponseLength)
        : '';
      const resolved = resolveTextOrStf(rawText, null, maxResponseLength);
      const text = resolved.text || rawText;
      const key = i < DEFAULT_NPC_CONVERSATION_LIMITS.shortcutLimit ? String(i + 1) : null;
      next.push({
        index: i,
        key,
        text,
        rawText: rawText || text,
      });
    }
    return next;
  }

  function getSnapshot() {
    const modelSnap = model.snapshot();
    const sortedTables = [...stfTables.keys()].sort();
    return freezeSnapshot({
      state: modelSnap.state,
      token: modelSnap.token,
      speaker,
      currentMessage,
      rawMessage,
      endLabel: modelSnap.endLabel,
      responses,
      history,
      stfTables: sortedTables,
      packetCount,
      rejectedCount,
      lastCode,
      lastType,
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function reject(reason, extra = {}) {
    rejectedCount += 1;
    return { ok: false, reason, ...extra };
  }

  function registerStfTable(tableName, entries) {
    const normalizedName = normalizeTableName(tableName);
    if (!normalizedName) return reject('invalidTableName');
    if (!stfTables.has(normalizedName) && stfTables.size >= maxStfTables) {
      return reject('maxStfTablesExceeded');
    }

    const nextMap = new Map();

    if (entries instanceof Uint8Array) {
      if (!isByteView(entries)) return reject('invalidStfBytes');
      const parsed = parseStfTable(entries, { maxEntries: maxStfEntriesPerTable });
      if (!parsed.ok) return reject('invalidStfTable', { error: parsed.error });
      for (const [k, v] of parsed.entries.entries()) {
        if (nextMap.size >= maxStfEntriesPerTable) break;
        const nk = normalizeStfKey(k);
        if (!nk || typeof v !== 'string') continue;
        nextMap.set(nk, v);
      }
    } else if (entries instanceof Map) {
      for (const [k, v] of entries.entries()) {
        if (nextMap.size >= maxStfEntriesPerTable) break;
        const nk = normalizeStfKey(k);
        if (!nk || typeof v !== 'string') continue;
        nextMap.set(nk, v);
      }
    } else if (Array.isArray(entries)) {
      for (let i = 0; i < entries.length && nextMap.size < maxStfEntriesPerTable; i += 1) {
        if (!Object.prototype.hasOwnProperty.call(entries, i)) continue;
        const item = entries[i];
        if (!item || typeof item !== 'object') continue;
        const nk = normalizeStfKey(item.key);
        if (!nk || typeof item.value !== 'string') continue;
        nextMap.set(nk, item.value);
      }
    } else if (entries && typeof entries === 'object') {
      for (const [k, v] of Object.entries(entries)) {
        if (nextMap.size >= maxStfEntriesPerTable) break;
        const nk = normalizeStfKey(k);
        if (!nk || typeof v !== 'string') continue;
        nextMap.set(nk, v);
      }
    } else {
      return reject('invalidStfEntries');
    }

    stfTables.set(normalizedName, nextMap);
    notify();
    return {
      ok: true,
      tableName: normalizedName,
      entryCount: nextMap.size,
    };
  }

  function startConversation(npcId, startOpts = {}) {
    const id = normalizeNetworkId(npcId, false);
    if (!id) return reject('invalidTarget');
    const sOpts = startOpts && typeof startOpts === 'object' && !Array.isArray(startOpts) ? startOpts : {};
    const t = nextTime(sOpts.now);
    if (t === null) return reject('nonFiniteTime');
    if (sOpts.range !== undefined && (typeof sOpts.range !== 'number' || !Number.isFinite(sOpts.range))) {
      return reject('nonFiniteRange');
    }
    if (sOpts.timeoutMs !== undefined && (typeof sOpts.timeoutMs !== 'number' || !Number.isFinite(sOpts.timeoutMs))) {
      return reject('nonFiniteTimeout');
    }

    const modelSnap = model.snapshot();
    if (modelSnap.state === 'final' || (sOpts.force && modelSnap.state !== 'idle')) {
      model.stop();
    }

    const name = sanitizeText(sOpts.name ?? '', maxNameLength);
    const title = sanitizeText(sOpts.title ?? '', maxNameLength);
    const openRes = model.beginOpen({
      targetId: id,
      targetLife: sOpts.life ?? id,
      targetName: name,
      range: sOpts.range ?? 0,
      now: t,
      timeoutMs: sOpts.timeoutMs ?? 8000,
    });
    if (!openRes.ok) return reject(openRes.reason);

    speaker = {
      id,
      life: sOpts.life ?? id,
      name,
      title,
      conversationName: sanitizeText(sOpts.conversationName ?? '', maxNameLength),
      starter: 0,
      appearanceOverrideTemplateCrc: 0,
    };
    currentMessage = '';
    rawMessage = '';
    responses = [];
    notify();
    return {
      ok: true,
      npcId: id,
      state: model.snapshot().state,
      token: openRes.token,
      snapshot: getSnapshot(),
    };
  }

  function applyStart(msg, meta) {
    const npcId = normalizeNetworkId(msg.npcId, false);
    if (!npcId) return reject('invalidTarget');
    if (msg.starter !== undefined && (!Number.isInteger(msg.starter) || msg.starter < 0 || msg.starter > 255)) {
      return reject('invalidStarter');
    }
    if (
      msg.appearanceOverrideTemplateCrc !== undefined &&
      (!Number.isInteger(msg.appearanceOverrideTemplateCrc) ||
        msg.appearanceOverrideTemplateCrc < 0 ||
        msg.appearanceOverrideTemplateCrc > UINT32_MAX)
    ) {
      return reject('invalidAppearanceCrc');
    }
    const t = nextTime(meta.now);
    if (t === null) return reject('nonFiniteTime');

    const prev = model.snapshot();
    const speakerName = sanitizeText(
      msg.speakerName ?? meta.speakerName ?? (prev.speakerId === npcId ? speaker.name : ''),
      maxNameLength,
    );
    const speakerTitle = sanitizeText(
      msg.speakerTitle ?? meta.speakerTitle ?? (prev.speakerId === npcId ? speaker.title : ''),
      maxNameLength,
    );
    const startRange = msg.range !== undefined ? msg.range : meta.range;
    if (startRange !== undefined && (typeof startRange !== 'number' || !Number.isFinite(startRange))) {
      return reject('nonFiniteRange');
    }

    const res = model.receive(
      {
        type: 'npcStart',
        id: npcId,
        life: msg.life ?? (prev.speakerId === npcId ? prev.speakerLife : npcId),
        name: speakerName,
        range: startRange,
      },
      t,
    );
    if (!res.ok) return reject(res.reason);

    speaker = {
      id: npcId,
      life: msg.life ?? (prev.speakerId === npcId ? prev.speakerLife : npcId),
      name: speakerName,
      title: speakerTitle,
      conversationName: sanitizeText(msg.conversationName ?? '', maxNameLength),
      starter: msg.starter ?? 0,
      appearanceOverrideTemplateCrc: msg.appearanceOverrideTemplateCrc ?? 0,
    };
    currentMessage = '';
    rawMessage = '';
    responses = [];
    lastCode = 221;
    lastType = TYPE_BY_CODE[221];
    notify();
    return {
      ok: true,
      code: 221,
      type: lastType,
      owner: getParityControllerOwner(221),
      state: res.state,
      token: res.token,
    };
  }

  function applyStop(msg, meta) {
    const npcId = msg.npcId !== undefined ? normalizeNetworkId(msg.npcId, false) : speaker.id;
    if (msg.npcId !== undefined && !npcId) return reject('invalidTarget');
    const t = nextTime(meta.now);
    if (t === null) return reject('nonFiniteTime');

    let finalResolved = { resolved: false, raw: '', text: '' };
    if (isValidStringId(msg.finalMessageId)) {
      const sidRes = resolveStringId(msg.finalMessageId, null, maxMessageLength);
      if (sidRes.resolved) {
        finalResolved = {
          resolved: true,
          raw: `@${sanitizeText(msg.finalMessageId.table, 64)}:${sanitizeText(msg.finalMessageId.name, 128)}`,
          text: sidRes.text,
        };
      }
    }
    if (!finalResolved.resolved && typeof msg.finalMessageProse === 'string' && msg.finalMessageProse.trim().length > 0) {
      finalResolved = resolveTextOrStf(msg.finalMessageProse, null, maxMessageLength);
    }
    if (!finalResolved.resolved && isValidStringId(msg.finalMessageId)) {
      const fallback = `@${sanitizeText(msg.finalMessageId.table, 64)}:${sanitizeText(msg.finalMessageId.name, 128)}`;
      finalResolved = { resolved: false, raw: fallback, text: fallback };
    }

    const endResp = resolveTextOrStf(msg.finalResponse ?? '', null, maxNameLength);
    const res = model.receive(
      {
        type: 'npcStop',
        id: npcId ?? undefined,
        life: msg.life,
        final: finalResolved.text,
        response: endResp.text,
      },
      t,
    );
    if (!res.ok) return reject(res.reason);

    responses = [];
    if (res.state === 'idle') {
      speaker = createEmptySpeaker();
      currentMessage = '';
      rawMessage = '';
    } else {
      const snap = model.snapshot();
      currentMessage = snap.prompt;
      rawMessage = finalResolved.raw || snap.prompt;
      pushHistory({
        role: 'npc',
        speakerId: speaker.id,
        speakerName: speaker.name,
        text: snap.prompt,
        rawText: rawMessage,
        code: 222,
        time: t,
      });
    }
    lastCode = 222;
    lastType = TYPE_BY_CODE[222];
    notify();
    return {
      ok: true,
      code: 222,
      type: lastType,
      owner: getParityControllerOwner(222),
      state: res.state,
      token: res.token,
    };
  }

  function applyNpcText(rawText, resolvedText, code, meta) {
    const t = nextTime(meta.now);
    if (t === null) return reject('nonFiniteTime');

    const res = model.receive(
      {
        type: 'npcText',
        value: resolvedText,
      },
      t,
    );
    if (!res.ok) return reject(res.reason);

    const snap = model.snapshot();
    currentMessage = snap.prompt;
    rawMessage = rawText || snap.prompt;
    responses = [];
    pushHistory({
      role: 'npc',
      speakerId: speaker.id,
      speakerName: speaker.name,
      text: snap.prompt,
      rawText: rawMessage,
      code,
      time: t,
    });
    lastCode = code;
    lastType = TYPE_BY_CODE[code];
    notify();
    return {
      ok: true,
      code,
      type: lastType,
      owner: getParityControllerOwner(code),
      state: res.state,
      token: res.token,
      resolved: resolvedText !== rawText,
    };
  }

  function applyMessageText(msg, meta) {
    if (typeof msg.message !== 'string') return reject('invalidMessageText');
    const resolved = resolveTextOrStf(msg.message, msg.proseArgs, maxMessageLength);
    return applyNpcText(resolved.raw, resolved.text, 223, meta);
  }

  function applyForwardMessage(msg, meta) {
    const pp = msg.prosePackage;
    if (pp && typeof pp === 'object') {
      if (pp.digitInteger !== undefined && !Number.isFinite(pp.digitInteger)) {
        return reject('nonFiniteProseValue');
      }
      if (pp.digitFloat !== undefined && !Number.isFinite(pp.digitFloat)) {
        return reject('nonFiniteProseValue');
      }
    }

    const proseArgs = pp
      ? buildProseArgsFromPackage(pp, (sid, args) => resolveStringId(sid, args, maxNameLength))
      : Object.create(null);

    let resolved = { resolved: false, raw: '', text: '' };

    if (pp && isValidStringId(pp.stringId)) {
      const ppRaw = `@${sanitizeText(pp.stringId.table, 64)}:${sanitizeText(pp.stringId.name, 128)}`;
      const ppHit = resolveStringId(pp.stringId, proseArgs, maxMessageLength);
      if (ppHit.resolved) {
        resolved = { resolved: true, raw: ppRaw, text: ppHit.text };
      } else {
        resolved = { resolved: false, raw: ppRaw, text: ppHit.text };
      }
    }

    if (!resolved.resolved && isValidStringId(msg.stringId)) {
      const sidRaw = `@${sanitizeText(msg.stringId.table, 64)}:${sanitizeText(msg.stringId.name, 128)}`;
      const sidHit = resolveStringId(msg.stringId, proseArgs, maxMessageLength);
      if (sidHit.resolved || !resolved.raw) {
        resolved = { resolved: sidHit.resolved, raw: sidRaw, text: sidHit.text };
      }
    }

    if (!resolved.resolved && typeof msg.text === 'string' && msg.text.trim().length > 0) {
      const textHit = resolveTextOrStf(msg.text, proseArgs, maxMessageLength);
      resolved = textHit;
    }

    return applyNpcText(resolved.raw, resolved.text, 357, meta);
  }

  function applyResponses(msg, meta) {
    if (!Array.isArray(msg.responses)) return reject('invalidResponses');
    const t = nextTime(meta.now);
    if (t === null) return reject('nonFiniteTime');

    const built = buildResponses(msg.responses);
    const res = model.receive(
      {
        type: 'npcChoices',
        choices: built.map((item) => item.text),
      },
      t,
    );
    if (!res.ok) return reject(res.reason);

    responses = built;
    lastCode = 224;
    lastType = TYPE_BY_CODE[224];
    notify();
    return {
      ok: true,
      code: 224,
      type: lastType,
      owner: getParityControllerOwner(224),
      state: res.state,
      token: res.token,
      responseCount: responses.length,
    };
  }

  function selectResponse(index, selectOpts = {}) {
    if (typeof index !== 'number' || !Number.isInteger(index)) {
      return reject('invalidChoice');
    }
    const sOpts = selectOpts && typeof selectOpts === 'object' && !Array.isArray(selectOpts) ? selectOpts : {};
    const t = nextTime(sOpts.now);
    if (t === null) return reject('nonFiniteTime');
    if (sOpts.range !== undefined && (typeof sOpts.range !== 'number' || !Number.isFinite(sOpts.range))) {
      return reject('nonFiniteRange');
    }
    if (sOpts.timeoutMs !== undefined && (typeof sOpts.timeoutMs !== 'number' || !Number.isFinite(sOpts.timeoutMs))) {
      return reject('nonFiniteTimeout');
    }

    const modelSnap = model.snapshot();
    const chosen = responses[index] ?? null;
    const res = model.selectChoice({
      token: sOpts.token ?? modelSnap.token,
      index,
      range: sOpts.range ?? 0,
      now: t,
      timeoutMs: sOpts.timeoutMs ?? 10000,
    });
    if (!res.ok) return reject(res.reason);

    const packet = encodeSelectConversationPacket(speaker.id ?? '0', index);
    responses = [];
    pushHistory({
      role: 'player',
      speakerId: 'player',
      speakerName: 'You',
      text: res.text,
      rawText: chosen ? chosen.rawText : res.text,
      index,
      code: 225,
      time: t,
    });
    lastCode = 225;
    lastType = TYPE_BY_CODE[225];
    notify();
    return {
      ok: true,
      code: 225,
      type: lastType,
      index,
      text: res.text,
      token: res.token,
      packet,
    };
  }

  function applyMessage(msg, meta = {}) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return reject('invalidMessage');
    }
    const m = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
    const code = Number.isInteger(msg.code)
      ? msg.code
      : (typeof msg.type === 'string' && Object.prototype.hasOwnProperty.call(CODE_BY_TYPE, msg.type)
        ? CODE_BY_TYPE[msg.type]
        : null);

    if (code === null || !SUPPORTED_CODE_SET.has(code)) {
      return reject('unsupportedMessage');
    }

    switch (code) {
      case 221:
        return applyStart(msg, m);
      case 222:
        return applyStop(msg, m);
      case 223:
        return applyMessageText(msg, m);
      case 224:
        return applyResponses(msg, m);
      case 225: {
        const idx = msg.index !== undefined
          ? msg.index
          : (m.value !== undefined && Number.isInteger(m.value) ? m.value : 0);
        return selectResponse(idx, { now: m.now, range: msg.range ?? m.range });
      }
      case 357:
        return applyForwardMessage(msg, m);
      default:
        return reject('unsupportedMessage');
    }
  }

  function applyPacket(bytes, meta = {}) {
    const header = parseObjControllerHeader(bytes);
    if (!header.ok) return reject(header.reason);
    if (!SUPPORTED_CODE_SET.has(header.code)) {
      return reject('unsupportedCode', { code: header.code });
    }

    let decoded;
    try {
      decoded = parseParityControllerPayload(header.code, header.payload);
    } catch (err) {
      return reject('protocolError', { code: header.code, error: err?.message || 'protocol' });
    }

    if (!decoded) {
      return reject('protocolError', { code: header.code });
    }

    const enriched = header.code === 225
      ? {
        ...decoded,
        index: Number.isInteger(header.value) && header.value >= 0 ? header.value : 0,
      }
      : decoded;

    const m = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
    const result = applyMessage(enriched, { ...m, value: header.value, target: header.target });
    if (result.ok) {
      packetCount += 1;
    }
    return result;
  }

  function stopConversation() {
    const res = model.stop();
    if (!res.ok) return reject(res.reason);
    speaker = createEmptySpeaker();
    currentMessage = '';
    rawMessage = '';
    responses = [];
    lastCode = 222;
    lastType = TYPE_BY_CODE[222];
    notify();
    return {
      ok: true,
      state: 'idle',
      token: res.token,
      snapshot: getSnapshot(),
    };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= DEFAULT_NPC_CONVERSATION_LIMITS.maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${DEFAULT_NPC_CONVERSATION_LIMITS.maxSubscribers})`);
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function loadInitialTables() {
    if (options.stfTables && typeof options.stfTables === 'object' && !Array.isArray(options.stfTables)) {
      const entries = options.stfTables instanceof Map
        ? options.stfTables.entries()
        : Object.entries(options.stfTables);
      for (const [name, tableData] of entries) {
        registerStfTable(name, tableData);
      }
    }
  }

  function reset() {
    model = new NpcConversationModel({
      maxHistory,
      maxChoices: maxResponses,
      maxRange,
    });
    stfTables.clear();
    speaker = createEmptySpeaker();
    currentMessage = '';
    rawMessage = '';
    responses = [];
    history = [];
    seq = 0;
    clock = 0;
    packetCount = 0;
    rejectedCount = 0;
    lastCode = null;
    lastType = null;
    loadInitialTables();
    notify();
    return getSnapshot();
  }

  loadInitialTables();

  return Object.freeze({
    applyPacket,
    applyMessage,
    startConversation,
    selectResponse,
    stopConversation,
    registerStfTable,
    getSnapshot,
    subscribe,
    reset,
  });
}

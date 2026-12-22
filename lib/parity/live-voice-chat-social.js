// Live Voice Chat Channels, Broadcasts & Who-List Social runtime.
// Pure, zero-DOM, zero-host-path ESM (no Node-only imports or globals) wired to:
//   - lib/login.js (opcode, LoginError)
//   - lib/parity/index.js (parseParityMessage, parseParityControllerPayload)
//   - lib/parity/chat-voice-messages.js (CHAT_VOICE_MESSAGE_NAMES, VOICE_CHANNEL_FLAGS,
//       VOICE_GET_ACCOUNT_RESULT, VOICE_STATUS_CODES, ChatVoiceStateModel)
//   - lib/parity/galaxy-messages.js (GalaxyMapTravelModel for WhoListMessage::MESSAGE_TYPE)
//   - lib/parity/controller-messages.js (OBJ_CONTROLLER_MESSAGE_OPCODE, CM_CODES, SOCIAL_FLAGS)
//   - lib/parity/controller-wave3.js (CM_changeRoleIconChoice = 1101 via index.js)
//   - lib/parity/controller-wave7.js (CM_characterMatchRetrieved = 487 via index.js)

import { opcode, LoginError } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
} from './index.js';
import {
  VOICE_CHANNEL_FLAGS,
  VOICE_GET_ACCOUNT_RESULT,
  VOICE_STATUS_CODES,
  ChatVoiceStateModel,
} from './chat-voice-messages.js';
import { GalaxyMapTravelModel } from './galaxy-messages.js';
import {
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  CM_CODES,
  SOCIAL_FLAGS,
} from './controller-messages.js';

export {
  VOICE_CHANNEL_FLAGS,
  VOICE_GET_ACCOUNT_RESULT,
  VOICE_STATUS_CODES,
  SOCIAL_FLAGS,
};

export const REDACTED_TOKEN = '[REDACTED]';

export const VOICE_CHAT_SOCIAL_MESSAGE_NAMES = Object.freeze([
  'VCBroadcastMessage',
  'VoiceChatChannelInfo',
  'VoiceChatInvite',
  'VoiceChatKick',
  'VoiceChatOnGetAccount',
  'VoiceChatOnGetChannel',
  'VoiceChatStatus',
  'WhoListMessage::MESSAGE_TYPE',
]);

export const VOICE_CHAT_SOCIAL_CM_CODES = Object.freeze({
  CM_socialReceive: CM_CODES.CM_socialReceive, // 302
  CM_characterMatchRetrieved: CM_CODES.CM_characterMatchRetrieved, // 487
  CM_changeRoleIconChoice: CM_CODES.CM_changeRoleIconChoice, // 1101
});

export const VOICE_CHAT_SOCIAL_LIMITS = Object.freeze({
  maxVoiceEvents: 256,
  maxVoiceChannels: 128,
  maxSpeakers: 128,
  maxWhoList: 512,
  maxMatches: 256,
  maxSocialEvents: 256,
  maxSubscribers: 64,
  maxTextLength: 512,
  maxChannelNameLength: 128,
  maxSpeakerIdLength: 64,
  maxFilterLength: 64,
  maxInterestBytes: 64,
  maxGroupMembers: 64,
});

const VOICE_WIRE_MESSAGE_SET = new Set([
  'VCBroadcastMessage',
  'VoiceChatChannelInfo',
  'VoiceChatInvite',
  'VoiceChatKick',
  'VoiceChatOnGetAccount',
  'VoiceChatOnGetChannel',
  'VoiceChatStatus',
]);

const VOICE_STATUS_NAMES = Object.freeze([
  'SC_VoiceEnabled',
  'SC_VoiceStatusUnknown',
  'SC_VoiceServerDisabled',
  'SC_VoiceClientIsTrial',
]);

const VOICE_ACCOUNT_RESULT_NAMES = Object.freeze([
  'GAR_SUCCESS',
  'GAR_FAILURE',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SENSITIVE_FIELD_NAMES = new Set([
  'password',
  'channelpassword',
  'token',
  'authtoken',
  'sessiontoken',
  'accesstoken',
  'refreshtoken',
  'secret',
  'credentials',
]);
const URI_USERINFO_RE = /^([a-z][a-z0-9+.-]*:(?:\/\/)?)([^/@?\s]+:[^/@?\s]*)@/i;
const URI_SECRET_PARAM_RE = /([?&;](?:token|auth|authtoken|auth_token|password|passwd|pwd|secret|session|sessiontoken|access_token)=)([^&;#\s]*)/gi;
const BEARER_OR_JWT_RE = /\b(?:bearer\s+)[A-Za-z0-9._~+/=-]+|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gi;
const KEY_VAL_SECRET_RE = /\b(password|passwd|pwd|token|auth_token|authtoken|secret|session_token|access_token)\s*([:=])\s*([^\s;,]+)/gi;

const WHO_OPCODE = opcode('WhoListMessage::MESSAGE_TYPE');

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value) || Object.isFrozen(value)) return value;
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

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isFiniteInt(value, min = 0, max = 0xffffffff) {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function clampCap(value, fallback, min = 1, max = 4096) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function isUsableByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    if (bytes.buffer?.detached) return false;
    return true;
  } catch {
    return false;
  }
}

function toWellFormedString(value) {
  if (typeof value !== 'string') return '';
  return typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
}

function sanitizeText(value, maxLen = VOICE_CHAT_SOCIAL_LIMITS.maxTextLength) {
  if (typeof value !== 'string') return '';
  const cleaned = toWellFormedString(value)
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeKey(value, maxLen = VOICE_CHAT_SOCIAL_LIMITS.maxChannelNameLength) {
  const clean = sanitizeText(value, maxLen);
  if (!clean || isForbiddenKey(clean) || isForbiddenKey(clean.toLowerCase())) return '';
  return clean;
}

function sanitizeSecretText(value, maxLen = VOICE_CHAT_SOCIAL_LIMITS.maxTextLength) {
  const clean = sanitizeText(value, maxLen);
  if (!clean) return '';
  return clean
    .replace(BEARER_OR_JWT_RE, REDACTED_TOKEN)
    .replace(KEY_VAL_SECRET_RE, (_, key, sep) => `${key}${sep}${REDACTED_TOKEN}`);
}

function redactUri(raw) {
  const clean = sanitizeText(raw, VOICE_CHAT_SOCIAL_LIMITS.maxTextLength);
  if (!clean) return { uri: '', redacted: false };
  let redacted = false;
  let next = clean.replace(URI_USERINFO_RE, (_, scheme) => {
    redacted = true;
    return `${scheme}${REDACTED_TOKEN}@`;
  });
  next = next.replace(URI_SECRET_PARAM_RE, (_, prefix, val) => {
    if (val) redacted = true;
    return `${prefix}${val ? REDACTED_TOKEN : ''}`;
  });
  return { uri: next, redacted };
}

function redactTokenValue(raw) {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { value: '', present: false };
  }
  return { value: REDACTED_TOKEN, present: true };
}

function hasAnySensitiveField(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (isForbiddenKey(k)) continue;
    if (SENSITIVE_FIELD_NAMES.has(k.toLowerCase())) {
      const val = obj[k];
      if (typeof val === 'string' && val.length > 0) return true;
    }
  }
  return false;
}

function normalizeId(value) {
  if (typeof value === 'bigint') return value.toString(10);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d{1,20}$/.test(trimmed)) return trimmed;
  }
  return null;
}

function normalizeSpeakerId(value, maxLen = VOICE_CHAT_SOCIAL_LIMITS.maxSpeakerIdLength) {
  if (typeof value === 'bigint') return value.toString(10);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return '';
    return String(value);
  }
  if (typeof value !== 'string') return '';
  const clean = sanitizeText(value, maxLen);
  if (!clean || isForbiddenKey(clean) || isForbiddenKey(clean.toLowerCase())) return '';
  return clean;
}

function setBoundedMap(map, key, value, maxSize) {
  map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function pushBounded(arr, item, maxSize) {
  arr.push(item);
  if (arr.length > maxSize) {
    arr.splice(0, arr.length - maxSize);
  }
}

function parseWhoEntry(rawLine, maxTextLength) {
  const raw = sanitizeText(rawLine, maxTextLength);
  if (!raw) return null;

  let name = raw;
  let planet = '';
  let profession = '';
  let lfg = false;

  if (raw.includes('|')) {
    const parts = raw.split('|').map((p) => p.trim());
    name = parts[0] || raw;
    planet = parts[1] || '';
    profession = parts[2] || '';
    const flagPart = parts.slice(3).join(' ').toLowerCase();
    lfg = /\blfg\b/.test(flagPart) || flagPart === '1' || flagPart === 'true';
  } else if (raw.includes(';') && raw.includes('=')) {
    const pairs = raw.split(';');
    let foundName = '';
    for (let i = 0; i < pairs.length; i += 1) {
      const idx = pairs[i].indexOf('=');
      if (idx <= 0) continue;
      const k = pairs[i].slice(0, idx).trim().toLowerCase();
      if (isForbiddenKey(k)) continue;
      const v = pairs[i].slice(idx + 1).trim();
      if (k === 'name') foundName = v;
      else if (k === 'planet') planet = v;
      else if (k === 'profession' || k === 'prof') profession = v;
      else if (k === 'lfg') lfg = v === '1' || v.toLowerCase() === 'true' || v.toLowerCase() === 'yes';
    }
    if (foundName) name = foundName;
  }

  return {
    raw,
    name: sanitizeText(name, VOICE_CHAT_SOCIAL_LIMITS.maxFilterLength * 2) || raw,
    planet: sanitizeText(planet, VOICE_CHAT_SOCIAL_LIMITS.maxFilterLength),
    profession: sanitizeText(profession, VOICE_CHAT_SOCIAL_LIMITS.maxFilterLength),
    lfg: Boolean(lfg),
  };
}

function normalizeWhoFilter(input, fallback = null) {
  const base = fallback ?? { name: '', planet: '', profession: '', lfgOnly: false };
  if (input === null) {
    return { name: '', planet: '', profession: '', lfgOnly: false };
  }
  if (!isPlainObject(input)) return null;

  const next = { ...base };
  const keys = Object.keys(input);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (isForbiddenKey(k)) return null;
    if (k === 'name') {
      if (input.name !== undefined && input.name !== null && typeof input.name !== 'string') return null;
      next.name = sanitizeText(input.name ?? '', VOICE_CHAT_SOCIAL_LIMITS.maxFilterLength);
    } else if (k === 'planet') {
      if (input.planet !== undefined && input.planet !== null && typeof input.planet !== 'string') return null;
      next.planet = sanitizeText(input.planet ?? '', VOICE_CHAT_SOCIAL_LIMITS.maxFilterLength);
    } else if (k === 'profession') {
      if (input.profession !== undefined && input.profession !== null && typeof input.profession !== 'string' && typeof input.profession !== 'number') {
        return null;
      }
      if (typeof input.profession === 'number' && !Number.isFinite(input.profession)) return null;
      next.profession = input.profession === undefined || input.profession === null
        ? ''
        : sanitizeText(String(input.profession), VOICE_CHAT_SOCIAL_LIMITS.maxFilterLength);
    } else if (k === 'lfgOnly') {
      if (input.lfgOnly !== undefined && typeof input.lfgOnly !== 'boolean') return null;
      if (input.lfgOnly !== undefined) next.lfgOnly = input.lfgOnly;
    }
  }
  return next;
}

function matchesWhoFilter(entry, filter) {
  if (filter.lfgOnly && !entry.lfg) return false;
  if (filter.name) {
    const needle = filter.name.toLowerCase();
    const nameHay = String(entry.name ?? entry.characterName ?? '').toLowerCase();
    const rawHay = String(entry.raw ?? '').toLowerCase();
    const guildHay = String(entry.guildName ?? '').toLowerCase();
    if (!nameHay.includes(needle) && !rawHay.includes(needle) && !guildHay.includes(needle)) {
      return false;
    }
  }
  if (filter.planet) {
    const needle = filter.planet.toLowerCase();
    const planetHay = String(entry.planet ?? entry.locationPlanet ?? '').toLowerCase();
    if (!planetHay.includes(needle)) return false;
  }
  if (filter.profession) {
    const needle = filter.profession.toLowerCase();
    const profHay = String(entry.profession ?? '').toLowerCase();
    if (!profHay.includes(needle)) return false;
  }
  return true;
}

function buildVoiceStatusMessage(msg) {
  if (!isFiniteInt(msg.status)) return null;
  const statusName = msg.status < VOICE_STATUS_NAMES.length
    ? VOICE_STATUS_NAMES[msg.status]
    : 'Unknown';
  return {
    type: 'VoiceChatStatus',
    status: msg.status,
    statusName,
  };
}

function buildVoiceAccountMessage(msg) {
  if (!isFiniteInt(msg.result)) return null;
  const ok = typeof msg.ok === 'boolean'
    ? msg.ok
    : msg.result === VOICE_GET_ACCOUNT_RESULT.GAR_SUCCESS;
  const resultName = msg.result < VOICE_ACCOUNT_RESULT_NAMES.length
    ? VOICE_ACCOUNT_RESULT_NAMES[msg.result]
    : 'Unknown';
  const pwdInfo = redactTokenValue(msg.password);
  const extraSensitive = hasAnySensitiveField(msg);
  return {
    normalized: {
      type: 'VoiceChatOnGetAccount',
      result: msg.result,
      resultName,
      ok,
      loginName: ok ? sanitizeText(msg.loginName ?? '', 128) : '',
      password: ok ? pwdInfo.value : '',
      connectionServerAddress: ok ? sanitizeText(msg.connectionServerAddress ?? '', 256) : '',
    },
    meta: {
      hasPassword: ok && pwdInfo.present,
      tokenRedacted: ok && (pwdInfo.present || extraSensitive),
    },
  };
}

function buildVoiceChannelInfoMessage(msg) {
  const channelName = sanitizeKey(msg.channelName);
  if (!channelName) return null;
  const flags = isFiniteInt(msg.flags) ? msg.flags : 0;
  const isLeaveChannelCommand = typeof msg.isLeaveChannelCommand === 'boolean'
    ? msg.isLeaveChannelCommand
    : (flags & VOICE_CHANNEL_FLAGS.CIF_LeaveChannel) !== 0;
  const isAutoJoin = typeof msg.isAutoJoin === 'boolean'
    ? msg.isAutoJoin
    : (flags & VOICE_CHANNEL_FLAGS.CIF_AutoJoin) !== 0;
  const channelExists = typeof msg.channelExists === 'boolean'
    ? msg.channelExists
    : (flags & VOICE_CHANNEL_FLAGS.CIF_ChannelDoesNotExist) === 0;
  const targetIsModerator = typeof msg.targetIsModerator === 'boolean'
    ? msg.targetIsModerator
    : (flags & VOICE_CHANNEL_FLAGS.CIF_TargetModerator) !== 0;
  const forcedShortlist = typeof msg.forcedShortlist === 'boolean'
    ? msg.forcedShortlist
    : (flags & VOICE_CHANNEL_FLAGS.CIF_ForcedShortlist) !== 0;

  const pwdInfo = redactTokenValue(msg.channelPassword ?? msg.password);
  const uriInfo = redactUri(msg.channelUri ?? msg.uri ?? '');
  const extraSensitive = hasAnySensitiveField(msg);

  return {
    normalized: {
      type: 'VoiceChatChannelInfo',
      flags,
      channelName,
      displayName: sanitizeText(msg.displayName ?? '', 128),
      channelUri: uriInfo.uri,
      channelPassword: pwdInfo.value,
      announceText: sanitizeSecretText(msg.announceText ?? '', VOICE_CHAT_SOCIAL_LIMITS.maxTextLength),
      isLeaveChannelCommand,
      isAutoJoin,
      channelExists,
      targetIsModerator,
      forcedShortlist,
    },
    meta: {
      hasPassword: pwdInfo.present,
      tokenRedacted: pwdInfo.present || uriInfo.redacted || extraSensitive,
    },
  };
}

function buildVoiceOnGetChannelMessage(msg) {
  const roomName = sanitizeKey(msg.roomName);
  if (!roomName) return null;
  if (typeof msg.success !== 'boolean') return null;
  const pwdInfo = redactTokenValue(msg.password);
  const uriInfo = redactUri(msg.uri ?? '');
  const extraSensitive = hasAnySensitiveField(msg);
  return {
    normalized: {
      type: 'VoiceChatOnGetChannel',
      roomName,
      uri: uriInfo.uri,
      password: pwdInfo.value,
      isPublic: Boolean(msg.isPublic),
      persistent: Boolean(msg.persistent),
      success: msg.success,
    },
    meta: {
      hasPassword: pwdInfo.present,
      tokenRedacted: pwdInfo.present || uriInfo.redacted || extraSensitive,
    },
  };
}

function buildVoiceInviteMessage(msg) {
  const channelName = sanitizeKey(msg.channelName);
  const requester = normalizeId(msg.requester);
  const inviteeId = normalizeId(msg.inviteeId);
  if (!channelName || requester === null || inviteeId === null) return null;
  const uriInfo = redactUri(msg.channelUri ?? '');
  return {
    type: 'VoiceChatInvite',
    requester,
    channelName,
    inviteeId,
    inviteeName: sanitizeText(msg.inviteeName ?? '', 128),
    channelUri: uriInfo.uri,
    tokenRedacted: uriInfo.redacted || hasAnySensitiveField(msg),
  };
}

function buildVoiceKickMessage(msg) {
  const channelName = sanitizeKey(msg.channelName);
  const requester = normalizeId(msg.requester);
  const kickeeId = normalizeId(msg.kickeeId);
  if (!channelName || requester === null || kickeeId === null) return null;
  return {
    type: 'VoiceChatKick',
    requester,
    channelName,
    kickeeId,
    kickeeName: sanitizeText(msg.kickeeName ?? '', 128),
  };
}

function normalizeCharacterInterests(raw) {
  if (!raw || typeof raw !== 'object') {
    return { numInUseBytes: 0, numInUseBits: 0, bytes: [], hasInterests: false, isLfg: false };
  }
  const srcBytes = Array.isArray(raw.bytes) ? raw.bytes : [];
  const cap = Math.min(srcBytes.length, VOICE_CHAT_SOCIAL_LIMITS.maxInterestBytes);
  const bytes = [];
  let hasInterests = false;
  for (let i = 0; i < cap; i += 1) {
    const b = srcBytes[i];
    const v = isFiniteInt(b, 0, 255) ? b : 0;
    bytes.push(v);
    if (v !== 0) hasInterests = true;
  }
  const numInUseBytes = isFiniteInt(raw.numInUseBytes, 0, VOICE_CHAT_SOCIAL_LIMITS.maxInterestBytes)
    ? raw.numInUseBytes
    : bytes.length;
  const numInUseBits = isFiniteInt(raw.numInUseBits, 0, VOICE_CHAT_SOCIAL_LIMITS.maxInterestBytes * 8)
    ? raw.numInUseBits
    : bytes.length * 8;
  return {
    numInUseBytes,
    numInUseBits,
    bytes,
    hasInterests,
    isLfg: Boolean((bytes[0] ?? 0) & 0x01),
  };
}

function parseObjControllerEnvelope(bytes) {
  if (bytes.byteLength < 6) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const memberCount = dv.getUint16(0, true);
  const cmd = dv.getUint32(2, true);
  if (cmd !== OBJ_CONTROLLER_MESSAGE_OPCODE) return undefined;
  if (memberCount !== 5 || bytes.byteLength < 26) return null;
  const flags = dv.getUint32(6, true);
  const code = dv.getInt32(10, true);
  const target = dv.getBigInt64(14, true);
  const value = dv.getFloat32(22, true);
  if (!Number.isFinite(value)) return null;
  const payloadBytes = bytes.subarray(26);
  return { flags, code, target, value, payloadBytes };
}

export function createVoiceChatSocialRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const maxVoiceEvents = clampCap(options.maxVoiceEvents, VOICE_CHAT_SOCIAL_LIMITS.maxVoiceEvents);
  const maxVoiceChannels = clampCap(options.maxVoiceChannels, VOICE_CHAT_SOCIAL_LIMITS.maxVoiceChannels);
  const maxSpeakers = clampCap(options.maxSpeakers, VOICE_CHAT_SOCIAL_LIMITS.maxSpeakers);
  const maxWhoList = clampCap(options.maxWhoList, VOICE_CHAT_SOCIAL_LIMITS.maxWhoList);
  const maxMatches = clampCap(options.maxMatches, VOICE_CHAT_SOCIAL_LIMITS.maxMatches);
  const maxSocialEvents = clampCap(options.maxSocialEvents, VOICE_CHAT_SOCIAL_LIMITS.maxSocialEvents);
  const maxSubscribers = clampCap(options.maxSubscribers, VOICE_CHAT_SOCIAL_LIMITS.maxSubscribers, 1, 256);
  const maxTextLength = clampCap(options.maxTextLength, VOICE_CHAT_SOCIAL_LIMITS.maxTextLength, 16, 4096);

  const voiceModel = new ChatVoiceStateModel({ maxVoiceEvents, maxVoiceChannels });
  let galaxyModel = new GalaxyMapTravelModel({ maxEntries: maxWhoList });

  const channelMeta = new Map(); // lower(name) -> { hasPassword, tokenRedacted }
  const ownedChannelMeta = new Map(); // lower(name) -> { hasPassword, tokenRedacted }
  let accountMeta = { hasPassword: false, tokenRedacted: false };
  const inviteMeta = [];
  const activeSpeakers = new Map(); // speakerId -> { speakerId, channelName, speaking }
  let whoEntries = [];
  let matches = [];
  let hasMoreMatches = false;
  let socialEvents = [];
  let roleIcon = null;

  let selectedChannel = null;
  let muted = false;
  let deafened = false;
  let whoFilter = { name: '', planet: '', profession: '', lfgOnly: false };

  let stats = {
    packetsApplied: 0,
    packetsRejected: 0,
    messagesApplied: 0,
    messagesRejected: 0,
    tokensRedacted: 0,
  };

  let subscribers = new Set();
  let cachedSnapshot = null;

  function invalidate() {
    cachedSnapshot = null;
  }

  function buildSnapshot() {
    const voiceSnap = voiceModel.snapshot().voice;
    const status = voiceSnap.status
      ? {
          status: voiceSnap.status.status,
          statusName: voiceSnap.status.statusName,
          enabled: voiceSnap.status.status === VOICE_STATUS_CODES.SC_VoiceEnabled,
        }
      : null;

    const account = voiceSnap.account
      ? {
          result: voiceSnap.account.result,
          resultName: voiceSnap.account.resultName,
          ok: voiceSnap.account.ok,
          loginName: voiceSnap.account.loginName,
          password: voiceSnap.account.password ? REDACTED_TOKEN : '',
          hasPassword: Boolean(accountMeta.hasPassword),
          tokenRedacted: Boolean(accountMeta.tokenRedacted),
          connectionServerAddress: voiceSnap.account.connectionServerAddress,
        }
      : null;

    const channels = voiceSnap.channels.map((ch) => {
      const meta = channelMeta.get(ch.name.toLowerCase()) ?? { hasPassword: false, tokenRedacted: false };
      return {
        name: ch.name,
        displayName: ch.displayName,
        uri: ch.uri,
        password: ch.password ? REDACTED_TOKEN : '',
        hasPassword: Boolean(meta.hasPassword),
        tokenRedacted: Boolean(meta.tokenRedacted),
        announceText: ch.announceText,
        flags: ch.flags,
        canRemoveFromShortlist: ch.canRemoveFromShortlist,
        isModerator: ch.isModerator,
        autoJoin: ch.autoJoin,
        selected: selectedChannel !== null && ch.name.toLowerCase() === selectedChannel.toLowerCase(),
      };
    });

    const ownedChannels = voiceSnap.ownedChannels.map((ch) => {
      const meta = ownedChannelMeta.get(ch.roomName.toLowerCase()) ?? { hasPassword: false, tokenRedacted: false };
      return {
        roomName: ch.roomName,
        uri: ch.uri,
        password: ch.password ? REDACTED_TOKEN : '',
        hasPassword: Boolean(meta.hasPassword),
        tokenRedacted: Boolean(meta.tokenRedacted),
        isPublic: ch.isPublic,
        persistent: ch.persistent,
      };
    });

    const invites = voiceSnap.invites.map((inv, idx) => ({
      requester: inv.requester,
      channelName: inv.channelName,
      inviteeId: inv.inviteeId,
      inviteeName: inv.inviteeName,
      channelUri: inv.channelUri,
      tokenRedacted: Boolean(inviteMeta[idx]?.tokenRedacted),
    }));

    const kicks = voiceSnap.kicks.map((kick) => ({
      requester: kick.requester,
      channelName: kick.channelName,
      kickeeId: kick.kickeeId,
      kickeeName: kick.kickeeName,
    }));

    const broadcasts = voiceSnap.broadcasts.slice();
    const speakers = Array.from(activeSpeakers.values(), (sp) => ({
      speakerId: sp.speakerId,
      channelName: sp.channelName,
      speaking: sp.speaking,
    }));

    const filteredWho = whoEntries
      .filter((entry) => matchesWhoFilter(entry, whoFilter))
      .map((entry) => ({ ...entry }));

    const filteredMatches = matches
      .filter((entry) => matchesWhoFilter(entry, whoFilter))
      .map((entry) => ({
        ...entry,
        ctsSourceGalaxy: [...entry.ctsSourceGalaxy],
        characterInterests: {
          ...entry.characterInterests,
          bytes: [...entry.characterInterests.bytes],
        },
        groupMembers: entry.groupMembers.map((m) => ({ ...m })),
      }));

    return deepFreeze({
      voice: {
        status,
        account,
        selectedChannel,
        muted,
        deafened,
        effectiveMuted: muted || deafened,
        channels,
        ownedChannels,
        invites,
        kicks,
        broadcasts,
        activeSpeakers: speakers,
      },
      social: {
        events: socialEvents.map((ev) => ({ ...ev })),
        roleIcon: roleIcon ? { ...roleIcon } : null,
      },
      who: {
        raw: galaxyModel.getWhoList(),
        entries: whoEntries.map((entry) => ({ ...entry })),
        filtered: filteredWho,
        matches: matches.map((entry) => ({
          ...entry,
          ctsSourceGalaxy: [...entry.ctsSourceGalaxy],
          characterInterests: {
            ...entry.characterInterests,
            bytes: [...entry.characterInterests.bytes],
          },
          groupMembers: entry.groupMembers.map((m) => ({ ...m })),
        })),
        filteredMatches,
        hasMoreMatches,
        filter: { ...whoFilter },
        totalWhoCount: whoEntries.length,
        filteredWhoCount: filteredWho.length,
        totalMatchesCount: matches.length,
        filteredMatchesCount: filteredMatches.length,
      },
      stats: { ...stats },
    });
  }

  function getSnapshot() {
    if (!cachedSnapshot) {
      cachedSnapshot = buildSnapshot();
    }
    return cachedSnapshot;
  }

  function emit() {
    invalidate();
    const snap = getSnapshot();
    for (const fn of Array.from(subscribers)) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so state updates remain consistent.
      }
    }
  }

  function applySocialReceive(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const sourceId = normalizeId(payload.sourceId);
    const targetId = normalizeId(payload.targetId);
    if (sourceId === null || targetId === null) return false;
    if (!isFiniteInt(payload.socialType)) return false;
    if (!isFiniteInt(payload.flags, 0, 255)) return false;
    pushBounded(socialEvents, {
      code: CM_CODES.CM_socialReceive,
      type: 'CM_socialReceive',
      sourceId,
      targetId,
      socialType: payload.socialType,
      flags: payload.flags,
      animationOk: typeof payload.animationOk === 'boolean'
        ? payload.animationOk
        : (payload.flags & SOCIAL_FLAGS.F_animationOk) !== 0,
      textOk: typeof payload.textOk === 'boolean'
        ? payload.textOk
        : (payload.flags & SOCIAL_FLAGS.F_textOk) !== 0,
    }, maxSocialEvents);
    return true;
  }

  function applyCharacterMatchRetrieved(msg) {
    if (!msg || typeof msg !== 'object') return false;
    if (!Array.isArray(msg.matchingCharacterData)) return false;

    const bioById = new Map();
    if (Array.isArray(msg.matchingCharacterBiography)) {
      for (let i = 0; i < msg.matchingCharacterBiography.length && i < maxMatches; i += 1) {
        if (!Object.hasOwn(msg.matchingCharacterBiography, i)) continue;
        const bio = msg.matchingCharacterBiography[i];
        if (!bio || typeof bio !== 'object') continue;
        const cid = normalizeId(bio.characterId);
        if (cid !== null) {
          bioById.set(cid, sanitizeSecretText(bio.biography ?? '', maxTextLength));
        }
      }
    }

    const groupById = new Map();
    if (Array.isArray(msg.matchingCharacterGroup)) {
      for (let i = 0; i < msg.matchingCharacterGroup.length && i < maxMatches; i += 1) {
        if (!Object.hasOwn(msg.matchingCharacterGroup, i)) continue;
        const grp = msg.matchingCharacterGroup[i];
        if (!grp || typeof grp !== 'object') continue;
        const cid = normalizeId(grp.characterId);
        if (cid === null || !Array.isArray(grp.members)) continue;
        const members = [];
        const mCap = Math.min(grp.members.length, VOICE_CHAT_SOCIAL_LIMITS.maxGroupMembers);
        for (let j = 0; j < mCap; j += 1) {
          if (!Object.hasOwn(grp.members, j)) continue;
          const m = grp.members[j];
          if (!m || typeof m !== 'object') continue;
          const mid = normalizeId(m.groupMemberId);
          if (mid === null) continue;
          if (!isFiniteInt(m.groupMemberLevel, -2147483648, 2147483647)) continue;
          if (!isFiniteInt(m.groupMemberProfession, 0, 255)) continue;
          members.push({
            groupMemberId: mid,
            groupMemberName: sanitizeText(m.groupMemberName ?? '', 128),
            groupMemberLevel: m.groupMemberLevel,
            groupMemberProfession: m.groupMemberProfession,
          });
        }
        groupById.set(cid, members);
      }
    }

    const nextMatches = [];
    const cap = Math.min(msg.matchingCharacterData.length, maxMatches);
    for (let i = 0; i < cap; i += 1) {
      if (!Object.hasOwn(msg.matchingCharacterData, i)) continue;
      const d = msg.matchingCharacterData[i];
      if (!d || typeof d !== 'object') continue;
      const characterId = normalizeId(d.characterId);
      if (characterId === null) continue;
      if (!isFiniteInt(d.species, 0, 65535)) continue;
      if (!isFiniteInt(d.profession, 0, 255)) continue;
      if (!isFiniteInt(d.level, -32768, 32767)) continue;
      if (!isFiniteInt(d.faction)) continue;
      const groupId = normalizeId(d.groupId) ?? '0';
      const galaxies = Array.isArray(d.ctsSourceGalaxy)
        ? d.ctsSourceGalaxy
            .slice(0, 16)
            .filter((g) => typeof g === 'string')
            .map((g) => sanitizeText(g, 64))
        : [];
      const characterInterests = normalizeCharacterInterests(d.characterInterests);
      nextMatches.push({
        characterId,
        characterName: sanitizeText(d.characterName ?? '', 128),
        species: d.species,
        profession: d.profession,
        level: d.level,
        faction: d.faction,
        guildName: sanitizeText(d.guildName ?? '', 128),
        guildAbbrev: sanitizeText(d.guildAbbrev ?? '', 32),
        groupId,
        locationPlanet: sanitizeText(d.locationPlanet ?? '', 64),
        locationRegion: sanitizeText(d.locationRegion ?? '', 128),
        locationPlayerCity: sanitizeText(d.locationPlayerCity ?? '', 128),
        ctsSourceGalaxy: galaxies,
        characterInterests,
        lfg: characterInterests.isLfg,
        biography: bioById.get(characterId) ?? '',
        groupMembers: groupById.get(characterId) ?? [],
      });
    }

    matches = nextMatches;
    hasMoreMatches = Boolean(msg.hasMoreMatches);
    return true;
  }

  function applyChangeRoleIconChoice(msg) {
    if (!msg || typeof msg !== 'object') return false;
    if (!isFiniteInt(msg.roleIconChoice, -2147483648, 2147483647)) return false;
    if (!isFiniteInt(msg.sequenceId, 0, 255)) return false;
    roleIcon = {
      code: CM_CODES.CM_changeRoleIconChoice,
      type: 'CM_changeRoleIconChoice',
      roleIconChoice: msg.roleIconChoice,
      sequenceId: msg.sequenceId,
    };
    return true;
  }

  function applyNormalizedMessage(msg, fromPacket = false) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      stats.messagesRejected += 1;
      return false;
    }

    let ok = false;

    if (typeof msg.type === 'string' && VOICE_WIRE_MESSAGE_SET.has(msg.type)) {
      switch (msg.type) {
        case 'VCBroadcastMessage': {
          if (typeof msg.text !== 'string') break;
          const sanitized = sanitizeSecretText(msg.text, maxTextLength);
          if (hasAnySensitiveField(msg) || sanitized !== sanitizeText(msg.text, maxTextLength)) {
            stats.tokensRedacted += 1;
          }
          ok = voiceModel.apply({ type: 'VCBroadcastMessage', text: sanitized });
          break;
        }

        case 'VoiceChatStatus': {
          const normalized = buildVoiceStatusMessage(msg);
          if (!normalized) break;
          ok = voiceModel.apply(normalized);
          break;
        }

        case 'VoiceChatOnGetAccount': {
          const built = buildVoiceAccountMessage(msg);
          if (!built) break;
          accountMeta = built.meta;
          if (built.meta.tokenRedacted) stats.tokensRedacted += 1;
          ok = voiceModel.apply(built.normalized);
          break;
        }

        case 'VoiceChatChannelInfo': {
          const built = buildVoiceChannelInfoMessage(msg);
          if (!built) break;
          const key = built.normalized.channelName.toLowerCase();
          if (built.meta.tokenRedacted) stats.tokensRedacted += 1;
          ok = voiceModel.apply(built.normalized);
          if (ok) {
            if (built.normalized.isLeaveChannelCommand) {
              channelMeta.delete(key);
              if (selectedChannel && selectedChannel.toLowerCase() === key) {
                selectedChannel = null;
              }
              for (const [sid, sp] of Array.from(activeSpeakers.entries())) {
                if (sp.channelName && sp.channelName.toLowerCase() === key) {
                  activeSpeakers.delete(sid);
                }
              }
            } else if (built.normalized.channelExists) {
              setBoundedMap(channelMeta, key, built.meta, maxVoiceChannels);
              if (!selectedChannel && built.normalized.isAutoJoin) {
                selectedChannel = built.normalized.channelName;
              }
            }
          }
          break;
        }

        case 'VoiceChatOnGetChannel': {
          const built = buildVoiceOnGetChannelMessage(msg);
          if (!built) break;
          if (built.meta.tokenRedacted) stats.tokensRedacted += 1;
          ok = voiceModel.apply(built.normalized);
          if (ok && built.normalized.success) {
            setBoundedMap(ownedChannelMeta, built.normalized.roomName.toLowerCase(), built.meta, maxVoiceChannels);
          }
          break;
        }

        case 'VoiceChatInvite': {
          const normalized = buildVoiceInviteMessage(msg);
          if (!normalized) break;
          if (normalized.tokenRedacted) stats.tokensRedacted += 1;
          ok = voiceModel.apply(normalized);
          if (ok) {
            pushBounded(inviteMeta, { tokenRedacted: normalized.tokenRedacted }, maxVoiceEvents);
          }
          break;
        }

        case 'VoiceChatKick': {
          const normalized = buildVoiceKickMessage(msg);
          if (!normalized) break;
          ok = voiceModel.apply(normalized);
          if (ok) {
            activeSpeakers.delete(normalized.kickeeId);
            if (normalized.kickeeName) {
              activeSpeakers.delete(normalized.kickeeName);
            }
          }
          break;
        }
      }
    } else if (msg.type === 'WhoListMessage::MESSAGE_TYPE') {
      if (!Array.isArray(msg.data)) {
        stats.messagesRejected += 1;
        return false;
      }
      const capped = [];
      const parsed = [];
      const limit = Math.min(msg.data.length, maxWhoList);
      for (let i = 0; i < limit; i += 1) {
        if (!Object.hasOwn(msg.data, i)) continue;
        const item = msg.data[i];
        if (typeof item !== 'string') continue;
        const clean = sanitizeText(item, maxTextLength);
        capped.push(clean);
        const entry = parseWhoEntry(clean, maxTextLength);
        if (entry) parsed.push(entry);
      }
      ok = galaxyModel.apply({ type: 'WhoListMessage::MESSAGE_TYPE', data: capped });
      if (ok) whoEntries = parsed;
    } else if (msg.type === 'CM_socialReceive' || msg.code === CM_CODES.CM_socialReceive) {
      const payload = msg.decoded === true && isPlainObject(msg.payload)
        ? msg.payload
        : isPlainObject(msg.payload) ? msg.payload : msg;
      ok = applySocialReceive(payload);
    } else if (msg.type === 'CM_characterMatchRetrieved' || msg.code === CM_CODES.CM_characterMatchRetrieved) {
      const payload = isPlainObject(msg.payload) ? msg.payload : msg;
      ok = applyCharacterMatchRetrieved(payload);
    } else if (msg.type === 'CM_changeRoleIconChoice' || msg.code === CM_CODES.CM_changeRoleIconChoice) {
      const payload = isPlainObject(msg.payload) ? msg.payload : msg;
      ok = applyChangeRoleIconChoice(payload);
    }

    if (ok) {
      stats.messagesApplied += 1;
      if (fromPacket) stats.packetsApplied += 1;
      emit();
      return true;
    }
    stats.messagesRejected += 1;
    return false;
  }

  function applyMessage(msg) {
    return applyNormalizedMessage(msg);
  }

  function applyPacket(bytes) {
    if (!isUsableByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsRejected += 1;
      return false;
    }

    // Check ObjControllerMessage envelope first for CM_ 302 / 487 / 1101
    const envelope = parseObjControllerEnvelope(bytes);
    if (envelope === null) {
      stats.packetsRejected += 1;
      return false;
    }
    if (envelope !== undefined) {
      const { code, payloadBytes } = envelope;
      if (
        code !== CM_CODES.CM_socialReceive &&
        code !== CM_CODES.CM_characterMatchRetrieved &&
        code !== CM_CODES.CM_changeRoleIconChoice
      ) {
        stats.packetsRejected += 1;
        return false;
      }
      try {
        const parsed = parseParityControllerPayload(code, payloadBytes);
        if (!parsed) {
          stats.packetsRejected += 1;
          return false;
        }
        let ok = false;
        if (code === CM_CODES.CM_socialReceive) {
          const inner = parsed.decoded === true ? parsed.payload : parsed;
          ok = applyNormalizedMessage({ type: 'CM_socialReceive', code, payload: inner }, true);
        } else if (code === CM_CODES.CM_characterMatchRetrieved) {
          ok = applyNormalizedMessage(parsed, true);
        } else if (code === CM_CODES.CM_changeRoleIconChoice) {
          ok = applyNormalizedMessage(parsed, true);
        }
        if (ok) {
          return true;
        }
        stats.packetsRejected += 1;
        return false;
      } catch (err) {
        if (err instanceof LoginError) {
          stats.packetsRejected += 1;
          return false;
        }
        stats.packetsRejected += 1;
        return false;
      }
    }

    // Standard GameNetworkMessage via unified parity dispatcher
    let dv;
    try {
      dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } catch {
      stats.packetsRejected += 1;
      return false;
    }
    const cmd = dv.getUint32(2, true);
    if (cmd !== WHO_OPCODE && !VOICE_WIRE_OPCODE_SET.has(cmd)) {
      stats.packetsRejected += 1;
      return false;
    }

    try {
      const parsed = parseParityMessage(bytes);
      if (!parsed) {
        stats.packetsRejected += 1;
        return false;
      }
      const ok = applyNormalizedMessage(parsed, true);
      if (ok) {
        return true;
      }
      stats.packetsRejected += 1;
      return false;
    } catch {
      stats.packetsRejected += 1;
      return false;
    }
  }

  function selectChannel(channelName) {
    if (channelName === null || channelName === '') {
      if (selectedChannel !== null) {
        selectedChannel = null;
        emit();
      }
      return true;
    }
    const clean = sanitizeKey(channelName);
    if (!clean) return false;
    const key = clean.toLowerCase();
    const snapVoice = voiceModel.snapshot().voice;
    const matched = snapVoice.channels.find((ch) => ch.name.toLowerCase() === key);
    if (matched) {
      selectedChannel = matched.name;
      emit();
      return true;
    }
    const owned = snapVoice.ownedChannels.find((ch) => ch.roomName.toLowerCase() === key);
    if (owned) {
      selectedChannel = owned.roomName;
      emit();
      return true;
    }
    return false;
  }

  function setMuted(nextMuted) {
    if (typeof nextMuted !== 'boolean') return false;
    if (muted !== nextMuted) {
      muted = nextMuted;
      emit();
    }
    return true;
  }

  function setDeafened(nextDeafened) {
    if (typeof nextDeafened !== 'boolean') return false;
    if (deafened !== nextDeafened) {
      deafened = nextDeafened;
      emit();
    }
    return true;
  }

  function setSpeaking(speakerId, speaking) {
    const id = normalizeSpeakerId(speakerId);
    if (!id || typeof speaking !== 'boolean') return false;
    if (speaking) {
      setBoundedMap(activeSpeakers, id, {
        speakerId: id,
        channelName: selectedChannel,
        speaking: true,
      }, maxSpeakers);
    } else if (!activeSpeakers.delete(id)) {
      return true;
    }
    emit();
    return true;
  }

  function setWhoFilter(filter) {
    const normalized = normalizeWhoFilter(filter, whoFilter);
    if (!normalized) return false;
    whoFilter = normalized;
    emit();
    return true;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (subscribers.size >= maxSubscribers && !subscribers.has(fn)) {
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
    voiceModel.reset();
    galaxyModel = new GalaxyMapTravelModel({ maxEntries: maxWhoList });
    channelMeta.clear();
    ownedChannelMeta.clear();
    accountMeta = { hasPassword: false, tokenRedacted: false };
    inviteMeta.length = 0;
    activeSpeakers.clear();
    whoEntries = [];
    matches = [];
    hasMoreMatches = false;
    socialEvents = [];
    roleIcon = null;
    selectedChannel = null;
    muted = false;
    deafened = false;
    whoFilter = { name: '', planet: '', profession: '', lfgOnly: false };
    stats = {
      packetsApplied: 0,
      packetsRejected: 0,
      messagesApplied: 0,
      messagesRejected: 0,
      tokensRedacted: 0,
    };
    emit();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectChannel,
    setMuted,
    setDeafened,
    setSpeaking,
    setWhoFilter,
    getSnapshot,
    subscribe,
    reset,
  });
}

const VOICE_WIRE_OPCODE_SET = new Set([
  opcode('VCBroadcastMessage'),
  opcode('VoiceChatChannelInfo'),
  opcode('VoiceChatInvite'),
  opcode('VoiceChatKick'),
  opcode('VoiceChatOnGetAccount'),
  opcode('VoiceChatOnGetChannel'),
  opcode('VoiceChatStatus'),
]);

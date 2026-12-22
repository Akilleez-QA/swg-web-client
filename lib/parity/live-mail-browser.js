// Live Persistent Mail Browser & Composer runtime wiring real wire codecs
// and PersistentMailModel from lib/parity/ into a reactive session.
//
// Zero DOM globals, zero external deps, ESM-safe.
import { parseParityMessage } from './index.js';
import {
  CHAT_SOCIAL_MESSAGE_NAMES,
  parseChatSocialMessage,
} from './chat-social-messages.js';
import {
  MAIL_MISC_MESSAGE_NAMES,
  MAX_PERSISTENT_MESSAGE_SIZE,
  encodeChatPersistentMessageToServer,
  encodeChatRequestPersistentMessage,
  parseMailMiscMessage,
} from './mail-misc-messages.js';
import {
  encodeChatDeletePersistentMessage,
  parseChatDeletePersistentMessage,
} from './crafting-buff-messages.js';
import {
  PersistentMailModel,
  SWG_MAIL_LIMITS,
} from './ui-mediators-tier6.js';

const CHAT_SOCIAL_SET = new Set(CHAT_SOCIAL_MESSAGE_NAMES);
const MAIL_MISC_SET = new Set(MAIL_MISC_MESSAGE_NAMES);

const STATUS_CHAR_READ = 82; // 'R'
const STATUS_CHAR_NEW = 78; // 'N'
const STATUS_CHAR_UNREAD = 85; // 'U'
const MAX_OOB_ITEMS = 16;
const MAX_OOB_UTF16_CHARS = 8192;

// OutOfBandPackager.h:31-41
const OOB_TYPES = Object.freeze({
  OBJECT: 0,
  PROSE_PACKAGE: 1,
  AUCTION_TOKEN: 2,
  OBJECT_ATTRIBUTES: 3,
  WAYPOINT_DATA: 4,
  STRING_ID: 5,
  STRING: 6,
});

// Waypoint.cpp:32-44
const WAYPOINT_COLOR_NAMES = Object.freeze([
  'invisible',
  'blue',
  'green',
  'orange',
  'yellow',
  'purple',
  'white',
  'space',
  'small',
  'entrance',
]);

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

function isUint32(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function isByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function sanitizeText(input, maxLen = 128) {
  if (typeof input !== 'string' || !input) return '';
  const well = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function statusCodeToChar(status) {
  if (typeof status !== 'number' || !Number.isInteger(status)) return null;
  if (status >= 32 && status <= 126) return String.fromCharCode(status);
  return null;
}

function isUnreadStatus(statusChar) {
  return statusChar === 'N' || statusChar === 'U';
}

function readStringId(r) {
  const table = r.text();
  const index = r.u32();
  const key = r.text();
  return { table, index, key };
}

function readProseParticipant(r) {
  const id = r.id();
  const stringId = readStringId(r);
  const literal = r.wide();
  return {
    id,
    stringId,
    name: sanitizeText(literal, 64),
  };
}

function readBoolStrict(r) {
  const b = r.byte();
  if (b !== 0 && b !== 1) throw new RangeError('invalid bool');
  return b === 1;
}

function formatCoord(value) {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value));
}

function formatStringId(sid) {
  if (!sid || (!sid.table && !sid.key)) return '';
  if (sid.table && sid.key) return `@${sanitizeText(sid.table, 48)}:${sanitizeText(sid.key, 64)}`;
  return sanitizeText(sid.key || sid.table, 64);
}

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: false });
const UTF16LE_DECODER = new TextDecoder('utf-16le', { fatal: false });

function encodeUtf16Le(str) {
  const bytes = new Uint8Array(str.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < str.length; i += 1) {
    view.setUint16(i * 2, str.charCodeAt(i), true);
  }
  return bytes;
}

class MailByteReader {
  pos = 0;
  constructor(packet) {
    this.packet = packet;
    this.view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  }
  take(n) {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('protocol');
    const end = this.pos + n;
    if (end > this.packet.byteLength) throw new RangeError('protocol');
    const start = this.pos;
    this.pos = end;
    return this.packet.subarray(start, end);
  }
  u16() {
    const start = this.pos;
    this.take(2);
    return this.view.getUint16(start, true);
  }
  u32() {
    const start = this.pos;
    this.take(4);
    return this.view.getUint32(start, true);
  }
  int() {
    const start = this.pos;
    this.take(4);
    return this.view.getInt32(start, true);
  }
  byte() { return this.take(1)[0]; }
  id() {
    const start = this.pos;
    this.take(8);
    return this.view.getBigInt64(start, true).toString();
  }
  wide() { return UTF16LE_DECODER.decode(this.take(this.u32() * 2)); }
  float() {
    const start = this.pos;
    this.take(4);
    const value = this.view.getFloat32(start, true);
    if (!Number.isFinite(value)) throw new RangeError('protocol');
    return value;
  }
  text() {
    const n = this.u16();
    return UTF8_DECODER.decode(this.take(n === 65535 ? this.u32() : n));
  }
}

/**
 * Safely unpack SWG OutOfBandPackager UTF-16LE binary attachment frames
 * (waypoints, prose packages, attributes, strings) into frozen summaries.
 * Never throws on malformed or plain-text OOB strings.
 */
export function summarizeMailOob(oob) {
  if (typeof oob !== 'string' || oob.length === 0) {
    return Object.freeze({
      hasOob: false,
      count: 0,
      items: Object.freeze([]),
      waypoints: Object.freeze([]),
      prose: Object.freeze([]),
      attributes: Object.freeze([]),
      rawPreview: '',
    });
  }

  const bounded = oob.length > MAX_OOB_UTF16_CHARS ? oob.slice(0, MAX_OOB_UTF16_CHARS) : oob;
  const buf = encodeUtf16Le(bounded);
  const items = [];
  const waypoints = [];
  const prose = [];
  const attributes = [];

  try {
    const r = new MailByteReader(buf);
    while (r.pos < r.packet.length && items.length < MAX_OOB_ITEMS) {
      if (r.packet.length - r.pos < 7) break;
      const skipRemainder = r.u16();
      if (skipRemainder > 1) break;
      const typeId = r.byte();
      const position = r.int();

      if (typeId === OOB_TYPES.WAYPOINT_DATA) {
        const appearanceNameCrc = r.u32();
        const x = r.float();
        const y = r.float();
        const z = r.float();
        const cell = r.id();
        const sceneIdCrc = r.u32();
        const rawName = r.wide();
        const networkId = r.id();
        const colorCode = r.byte();
        const active = readBoolStrict(r);
        const name = sanitizeText(rawName, 64) || 'Waypoint';
        const color = WAYPOINT_COLOR_NAMES[colorCode] ?? `color-${colorCode}`;
        const coords = `${formatCoord(x)}, ${formatCoord(y)}, ${formatCoord(z)}`;
        const summary = `${name} (${coords}) [${color}]`;
        const wp = Object.freeze({
          kind: 'waypoint',
          position,
          appearanceNameCrc,
          name,
          x: Number.isFinite(x) ? Math.round(x * 100) / 100 : 0,
          y: Number.isFinite(y) ? Math.round(y * 100) / 100 : 0,
          z: Number.isFinite(z) ? Math.round(z * 100) / 100 : 0,
          cell,
          sceneIdCrc,
          networkId,
          colorCode,
          color,
          active,
          summary,
        });
        waypoints.push(wp);
        items.push(wp);
      } else if (typeId === OOB_TYPES.PROSE_PACKAGE) {
        const stringId = readStringId(r);
        const actor = readProseParticipant(r);
        const target = readProseParticipant(r);
        const other = readProseParticipant(r);
        const digitInteger = r.int();
        const digitFloatRaw = r.float();
        const digitFloat = Number.isFinite(digitFloatRaw) ? Math.round(digitFloatRaw * 100) / 100 : 0;
        const complexGrammar = r.byte() !== 0;
        const label = formatStringId(stringId) || 'prose';
        const parts = [label];
        if (actor.name) parts.push(`actor=${actor.name}`);
        if (target.name) parts.push(`target=${target.name}`);
        if (other.name) parts.push(`other=${other.name}`);
        if (digitInteger !== 0) parts.push(`DI=${digitInteger}`);
        if (digitFloat !== 0) parts.push(`DF=${digitFloat}`);
        const entry = Object.freeze({
          kind: 'prose',
          position,
          stringId: Object.freeze({
            table: sanitizeText(stringId.table, 48),
            index: stringId.index,
            key: sanitizeText(stringId.key, 64),
          }),
          label,
          actor: actor.name || formatStringId(actor.stringId) || '',
          target: target.name || formatStringId(target.stringId) || '',
          other: other.name || formatStringId(other.stringId) || '',
          digitInteger,
          digitFloat,
          complexGrammar,
          summary: parts.join(' '),
        });
        prose.push(entry);
        items.push(entry);
      } else if (typeId === OOB_TYPES.OBJECT_ATTRIBUTES) {
        const count = r.u32();
        if (count > 64) break;
        const pairs = [];
        for (let i = 0; i < count; i += 1) {
          const name = sanitizeText(r.text(), 48);
          const value = sanitizeText(r.wide(), 128);
          if (name || value) {
            const pair = Object.freeze({ name, value });
            pairs.push(pair);
            attributes.push(pair);
          }
        }
        items.push(Object.freeze({
          kind: 'attributes',
          position,
          pairs: Object.freeze(pairs),
          summary: pairs.map((p) => `${p.name}: ${p.value}`).join(', ') || 'Attributes',
        }));
      } else if (typeId === OOB_TYPES.STRING_ID) {
        const stringId = readStringId(r);
        const label = formatStringId(stringId) || 'stringId';
        const entry = Object.freeze({
          kind: 'prose',
          position,
          stringId: Object.freeze({
            table: sanitizeText(stringId.table, 48),
            index: stringId.index,
            key: sanitizeText(stringId.key, 64),
          }),
          label,
          actor: '',
          target: '',
          other: '',
          digitInteger: 0,
          digitFloat: 0,
          complexGrammar: false,
          summary: label,
        });
        prose.push(entry);
        items.push(entry);
      } else if (typeId === OOB_TYPES.STRING) {
        const value = sanitizeText(r.text(), 160);
        items.push(Object.freeze({
          kind: 'string',
          position,
          value,
          summary: value || '(empty)',
        }));
      } else {
        break;
      }

      if (skipRemainder > 0) {
        if (r.packet.length - r.pos < skipRemainder) break;
        r.take(skipRemainder);
      }
    }
  } catch {
    // Graceful fallback below if stream is truncated or non-binary.
  }

  const rawPreview = items.length === 0 ? sanitizeText(bounded, 128) : '';
  return Object.freeze({
    hasOob: true,
    count: items.length > 0 ? items.length : 1,
    items: Object.freeze(items),
    waypoints: Object.freeze(waypoints),
    prose: Object.freeze(prose),
    attributes: Object.freeze(attributes),
    rawPreview,
  });
}

function normalizeAvatar(to, defaultGameCode, defaultCluster) {
  if (to && typeof to === 'object' && !Array.isArray(to)) {
    const name = sanitizeText(to.name, SWG_MAIL_LIMITS.maxRecipientLength);
    if (!name) return null;
    return {
      gameCode: sanitizeText(to.gameCode ?? defaultGameCode, 16) || defaultGameCode,
      cluster: sanitizeText(to.cluster ?? defaultCluster, 32),
      name,
    };
  }
  if (typeof to !== 'string') return null;
  const trimmed = sanitizeText(to, SWG_MAIL_LIMITS.maxRecipientLength * 2);
  if (!trimmed) return null;
  const parts = trimmed.split('.');
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return {
      gameCode: parts[0],
      cluster: parts[1],
      name: sanitizeText(parts[2], SWG_MAIL_LIMITS.maxRecipientLength),
    };
  }
  return {
    gameCode: defaultGameCode,
    cluster: defaultCluster,
    name: sanitizeText(trimmed, SWG_MAIL_LIMITS.maxRecipientLength),
  };
}

function formatReplySubject(originalSubject) {
  const clean = sanitizeText(originalSubject ?? '', SWG_MAIL_LIMITS.maxSubjectLength) || '(No subject)';
  const candidate = /^re:\s*/i.test(clean) ? clean : `Re: ${clean}`;
  return candidate.length > SWG_MAIL_LIMITS.maxSubjectLength
    ? candidate.slice(0, SWG_MAIL_LIMITS.maxSubjectLength)
    : candidate;
}

function formatReplyBody(replyText, originalMeta, originalBody) {
  if (typeof replyText !== 'string') {
    throw new TypeError('Reply body must be a string');
  }
  const normalizedReply = replyText.replace(/\r\n?/g, '\n');
  if (!normalizedReply.trim()) {
    throw new TypeError('Reply body cannot be empty');
  }
  if (normalizedReply.length > MAX_PERSISTENT_MESSAGE_SIZE) {
    throw new TypeError(`Mail body exceeds ${MAX_PERSISTENT_MESSAGE_SIZE} characters.`);
  }
  if (!originalBody) {
    return normalizedReply;
  }
  const quoted = originalBody
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  const header = `\n\n--- Original Message ---\nFrom: ${originalMeta.sender}\nSubject: ${originalMeta.subject}\n`;
  const remaining = MAX_PERSISTENT_MESSAGE_SIZE - normalizedReply.length - header.length;
  if (remaining <= 0) {
    return normalizedReply;
  }
  const clippedQuote = quoted.length > remaining ? quoted.slice(0, remaining) : quoted;
  return `${normalizedReply}${header}${clippedQuote}`;
}

function toUint8View(buf) {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export function createMailBrowserRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const defaultGameCode = typeof options.gameCode === 'string' && options.gameCode
    ? options.gameCode
    : 'SWG';
  const defaultCluster = typeof options.cluster === 'string' ? options.cluster : '';
  const clock = typeof options.clock === 'function' ? options.clock : undefined;
  const autoMarkReadOnBody = options.autoMarkReadOnBody !== false;
  const initialSequence = isUint32(options.initialSequence) ? options.initialSequence : 0;

  let seq = initialSequence;
  let mailModel = new PersistentMailModel({ clock });
  let metaById = new Map();
  let selectedId = null;
  let pendingFetchBySeq = new Map();
  let pendingFetchById = new Set();
  let pendingSends = new Map();
  const MAX_PENDING_MAIL = 256;

  function setBoundedMap(map, key, value, maxSize) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > maxSize) {
      map.delete(map.keys().next().value);
    }
  }

  function addBoundedSet(set, value, maxSize) {
    if (set.has(value)) set.delete(value);
    set.add(value);
    while (set.size > maxSize) {
      set.delete(set.values().next().value);
    }
  }

  function deletePendingFetchForId(id) {
    pendingFetchById.delete(id);
    for (const [s, msgId] of pendingFetchBySeq) {
      if (msgId === id) pendingFetchBySeq.delete(s);
    }
  }
  let lastSendResult = null;
  let chatConnected = false;
  let chatServerOnline = null;
  let stats = {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    messagesApplied: 0,
    sentCount: 0,
    deletedCount: 0,
    lastMessageType: null,
  };
  const listeners = new Set();

  function nextSeq() {
    seq = (seq + 1) >>> 0;
    return seq;
  }

  function buildMessageView(meta) {
    const cachedBody = meta.hasBody ? mailModel.getBody(meta.key) : null;
    const oobSummary = meta.oobSummary;
    return Object.freeze({
      id: meta.id,
      key: meta.key,
      sender: meta.sender,
      fromCharacterName: meta.fromCharacterName,
      fromGameCode: meta.fromGameCode,
      fromServerCode: meta.fromServerCode,
      subject: meta.subject,
      body: cachedBody,
      hasBody: cachedBody !== null,
      isHeader: meta.isHeader,
      timeStamp: meta.timeStamp,
      timestampMs: meta.timestampMs,
      status: meta.status,
      statusChar: meta.statusChar,
      read: meta.read,
      unread: !meta.read,
      hasAttachment: meta.hasAttachment,
      outOfBand: meta.outOfBand,
      oobSummary,
      waypoints: oobSummary.waypoints,
      prose: oobSummary.prose,
    });
  }

  function getSnapshot() {
    const listed = mailModel.list({ sortBy: 'timestamp', sortDir: 'desc' });
    const messages = [];
    for (let i = 0; i < listed.length; i += 1) {
      const modelEntry = listed[i];
      const id = Number(modelEntry.key.slice(2));
      const meta = metaById.get(id);
      if (meta) messages.push(buildMessageView(meta));
    }
    const selectedMeta = selectedId !== null ? metaById.get(selectedId) ?? null : null;
    return Object.freeze({
      messages: Object.freeze(messages),
      unreadCount: mailModel.getUnreadCount(),
      totalCount: messages.length,
      selectedId,
      selectedMessage: selectedMeta ? buildMessageView(selectedMeta) : null,
      pendingFetchIds: Object.freeze([...pendingFetchById].sort((a, b) => a - b)),
      pendingSendCount: pendingSends.size,
      lastSendResult: lastSendResult ? Object.freeze({ ...lastSendResult }) : null,
      chatConnected,
      chatServerOnline,
      stats: Object.freeze({ ...stats }),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      fn(snap);
    }
  }

  function deleteLocal(id) {
    const meta = metaById.get(id);
    if (!meta) return false;
    metaById.delete(id);
    mailModel.deleteMessage(meta.key);
    deletePendingFetchForId(id);
    if (selectedId === id) selectedId = null;
    stats.deletedCount += 1;
    return true;
  }

  function applyPersistentMessage(msg) {
    if (!isUint32(msg.id)) return false;
    const id = msg.id;
    const key = `m_${id}`;
    const existing = metaById.get(id) ?? null;

    const rawStatus = Number.isInteger(msg.status)
      ? msg.status
      : existing
        ? existing.status
        : STATUS_CHAR_NEW;
    const incomingChar = typeof msg.statusChar === 'string' && msg.statusChar.length === 1
      ? msg.statusChar
      : statusCodeToChar(rawStatus);
    const isHeader = Boolean(msg.isHeader);
    const rawOob = typeof msg.outOfBand === 'string' ? msg.outOfBand : '';
    const effectiveOob = rawOob.length > 0 ? rawOob : (existing ? existing.outOfBand : '');
    const oobSummary = rawOob.length > 0 || !existing
      ? summarizeMailOob(effectiveOob)
      : existing.oobSummary;
    const hasAttachment = oobSummary.hasOob;

    const senderName = sanitizeText(
      msg.fromCharacterName ?? existing?.fromCharacterName ?? 'Unknown',
      SWG_MAIL_LIMITS.maxRecipientLength,
    ) || 'Unknown';
    const subjectText = sanitizeText(
      msg.subject ?? existing?.subject ?? '(No subject)',
      SWG_MAIL_LIMITS.maxSubjectLength,
    ) || '(No subject)';
    const timeStamp = isUint32(msg.timeStamp) ? msg.timeStamp : (existing?.timeStamp ?? 0);
    const timestampMs = timeStamp > 0 ? timeStamp * 1000 : (existing?.timestampMs ?? 0);

    let read = existing ? existing.read : false;
    let finalStatus = rawStatus;
    let finalStatusChar = incomingChar;

    if (incomingChar === 'R') {
      read = true;
    } else if (isUnreadStatus(incomingChar)) {
      read = existing?.read === true && isHeader ? true : false;
    }

    const wasPendingFetch = pendingFetchById.has(id);
    if (!isHeader) {
      deletePendingFetchForId(id);
      if (autoMarkReadOnBody && (selectedId === id || wasPendingFetch)) {
        read = true;
        finalStatus = STATUS_CHAR_READ;
        finalStatusChar = 'R';
      }
    }

    const stored = mailModel.upsertHeader({
      key,
      sender: senderName,
      subject: subjectText,
      timestampMs,
      read,
      hasAttachment,
    });
    if (!stored) return false;

    let hasBody = existing ? existing.hasBody : false;
    if (!isHeader && typeof msg.message === 'string') {
      mailModel.cacheBody(key, msg.message);
      hasBody = true;
    }

    metaById.set(id, {
      id,
      key,
      sender: stored.sender,
      fromCharacterName: senderName,
      fromGameCode: sanitizeText(msg.fromGameCode ?? existing?.fromGameCode ?? defaultGameCode, 16) || defaultGameCode,
      fromServerCode: sanitizeText(msg.fromServerCode ?? existing?.fromServerCode ?? defaultCluster, 32),
      subject: stored.subject,
      timeStamp,
      timestampMs: stored.timestampMs,
      status: finalStatus,
      statusChar: finalStatusChar,
      read,
      hasBody,
      isHeader: hasBody ? false : isHeader,
      outOfBand: effectiveOob,
      oobSummary,
      hasAttachment,
    });

    // Keep metaById aligned if PersistentMailModel evicted oldest entry at maxMessages.
    if (metaById.size > SWG_MAIL_LIMITS.maxMessages) {
      const liveKeys = new Set(mailModel.list().map((entry) => entry.key));
      for (const [entryId, entryMeta] of metaById) {
        if (!liveKeys.has(entryMeta.key)) {
          metaById.delete(entryId);
          deletePendingFetchForId(entryId);
          if (selectedId === entryId) selectedId = null;
        }
      }
    }

    return true;
  }

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return false;

    switch (msg.type) {
      case 'ChatPersistentMessageToClient': {
        const applied = applyPersistentMessage(msg);
        if (applied) {
          stats.messagesApplied += 1;
          stats.lastMessageType = msg.type;
        }
        return applied;
      }

      case 'ChatOnSendPersistentMessage': {
        const sequence = isUint32(msg.sequence) ? msg.sequence : null;
        const result = isUint32(msg.result) ? msg.result : 1;
        const ok = typeof msg.ok === 'boolean' ? msg.ok : result === 0;
        const pending = sequence !== null ? pendingSends.get(sequence) ?? null : null;
        if (sequence !== null) pendingSends.delete(sequence);
        if (ok) stats.sentCount += 1;
        lastSendResult = {
          ok,
          result,
          sequence,
          to: pending ? pending.to : null,
          subject: pending ? pending.subject : null,
        };
        stats.messagesApplied += 1;
        stats.lastMessageType = msg.type;
        return true;
      }

      case 'ChatDeletePersistentMessage': {
        if (!isUint32(msg.messageId)) return false;
        deleteLocal(msg.messageId);
        stats.messagesApplied += 1;
        stats.lastMessageType = msg.type;
        return true;
      }

      case 'ChatOnConnectAvatar': {
        chatConnected = true;
        stats.messagesApplied += 1;
        stats.lastMessageType = msg.type;
        return true;
      }

      case 'ChatServerStatus': {
        chatServerOnline = Boolean(msg.status);
        stats.messagesApplied += 1;
        stats.lastMessageType = msg.type;
        return true;
      }

      default:
        return false;
    }
  }

  function applyMessage(msg) {
    const applied = applyMessageInternal(msg);
    if (applied) notify();
    return applied;
  }

  function decodePacket(bytes) {
    const parsed = parseParityMessage(bytes);
    if (parsed) return parsed;
    // Direct codec fallbacks for mail and chat-social namespaces.
    const mailParsed = parseMailMiscMessage(bytes);
    if (mailParsed) return mailParsed;
    const socialParsed = parseChatSocialMessage(bytes);
    if (socialParsed) return socialParsed;
    return parseChatDeletePersistentMessage(bytes);
  }

  function applyPacket(bytes) {
    if (!isByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsInvalid += 1;
      return false;
    }
    let decoded;
    try {
      decoded = decodePacket(bytes);
    } catch {
      stats.packetsInvalid += 1;
      return false;
    }
    if (!decoded) {
      stats.packetsIgnored += 1;
      return false;
    }
    const isRelevant =
      decoded.type === 'ChatDeletePersistentMessage' ||
      MAIL_MISC_SET.has(decoded.type) ||
      CHAT_SOCIAL_SET.has(decoded.type);
    if (!isRelevant) {
      stats.packetsIgnored += 1;
      return false;
    }
    const applied = applyMessageInternal(decoded);
    if (applied) {
      stats.packetsApplied += 1;
      notify();
    } else {
      stats.packetsIgnored += 1;
    }
    return applied;
  }

  function selectMessage(id) {
    if (id === null) {
      selectedId = null;
      notify();
      return Object.freeze({
        ok: true,
        selectedId: null,
        needsFetch: false,
        message: null,
      });
    }
    if (!isUint32(id) || !metaById.has(id)) {
      return Object.freeze({
        ok: false,
        selectedId,
        needsFetch: false,
        message: null,
      });
    }
    selectedId = id;
    const meta = metaById.get(id);
    const hasBody = meta.hasBody && mailModel.getBody(meta.key) !== null;
    if (hasBody && !meta.read) {
      meta.read = true;
      meta.status = STATUS_CHAR_READ;
      meta.statusChar = 'R';
      mailModel.markRead(meta.key, true);
    }
    notify();
    return Object.freeze({
      ok: true,
      selectedId: id,
      needsFetch: !hasBody,
      message: buildMessageView(meta),
    });
  }

  function buildFetchBody(id) {
    if (!isUint32(id)) {
      throw new TypeError('message id must be an unsigned 32-bit integer');
    }
    const sequence = nextSeq();
    const packet = encodeChatRequestPersistentMessage({
      sequence,
      messageId: id,
    });
    setBoundedMap(pendingFetchBySeq, sequence, id, MAX_PENDING_MAIL);
    addBoundedSet(pendingFetchById, id, MAX_PENDING_MAIL);
    notify();
    return toUint8View(packet);
  }

  function buildSendMail(to, subject, body, oob = '') {
    const recipient = normalizeAvatar(to, defaultGameCode, defaultCluster);
    if (!recipient) {
      throw new TypeError('Recipient name is required');
    }
    if (typeof oob !== 'string') {
      throw new TypeError('outOfBand must be a string');
    }
    const check = mailModel.validateDraft({
      recipient: recipient.name,
      subject,
      body,
    });
    if (!check.ok) {
      throw new TypeError(check.error);
    }
    if (check.draft.body.length > MAX_PERSISTENT_MESSAGE_SIZE) {
      throw new TypeError(`Mail body exceeds ${MAX_PERSISTENT_MESSAGE_SIZE} characters.`);
    }
    const sequence = nextSeq();
    const packet = encodeChatPersistentMessageToServer({
      sequence,
      toCharacterName: {
        gameCode: recipient.gameCode,
        cluster: recipient.cluster,
        name: check.draft.recipient,
      },
      subject: check.draft.subject,
      message: check.draft.body,
      outOfBand: oob,
    });
    setBoundedMap(
      pendingSends,
      sequence,
      {
        sequence,
        to: check.draft.recipient,
        subject: check.draft.subject,
      },
      MAX_PENDING_MAIL,
    );
    notify();
    return toUint8View(packet);
  }

  function buildDeleteMail(id) {
    if (!isUint32(id)) {
      throw new TypeError('message id must be an unsigned 32-bit integer');
    }
    const packet = encodeChatDeletePersistentMessage({ messageId: id });
    if (deleteLocal(id)) {
      notify();
    }
    return toUint8View(packet);
  }

  function buildReply(id, body) {
    if (!isUint32(id)) {
      throw new TypeError('message id must be an unsigned 32-bit integer');
    }
    const meta = metaById.get(id);
    if (!meta) {
      throw new RangeError(`Unknown mail message id: ${id}`);
    }
    const toAvatar = {
      gameCode: meta.fromGameCode || defaultGameCode,
      cluster: meta.fromServerCode || defaultCluster,
      name: meta.fromCharacterName || meta.sender,
    };
    const replySubject = formatReplySubject(meta.subject);
    const originalBody = meta.hasBody ? mailModel.getBody(meta.key) : null;
    const replyBody = formatReplyBody(body, meta, originalBody);
    return buildSendMail(toAvatar, replySubject, replyBody, '');
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function reset() {
    seq = initialSequence;
    mailModel = new PersistentMailModel({ clock });
    metaById = new Map();
    selectedId = null;
    pendingFetchBySeq = new Map();
    pendingFetchById = new Set();
    pendingSends = new Map();
    lastSendResult = null;
    chatConnected = false;
    chatServerOnline = null;
    stats = {
      packetsApplied: 0,
      packetsIgnored: 0,
      packetsInvalid: 0,
      messagesApplied: 0,
      sentCount: 0,
      deletedCount: 0,
      lastMessageType: null,
    };
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectMessage,
    buildFetchBody,
    buildSendMail,
    buildDeleteMail,
    buildReply,
    getSnapshot,
    subscribe,
    reset,
  });
}

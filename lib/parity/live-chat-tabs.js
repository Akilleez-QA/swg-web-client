// Live Multi-Tab SWG Chat Window runtime wiring real wire codecs and state models
// from lib/parity/ into a single reactive session with slash-command parsing and
// binary outgoing packet builders.
//
// Zero DOM globals, zero external deps, ESM-safe.
import { opcode } from '../login.js';
import { parseParityMessage } from './index.js';
import {
  CHATRESULT_SUCCESS,
  CHAT_ROOM_MESSAGE_NAMES,
  ChatRoomStateModel,
  encodeChatEnterRoom,
  encodeChatEnterRoomById,
  encodeChatSendToRoom,
} from './chat-room-messages.js';
import {
  CHAT_SOCIAL_MESSAGE_NAMES,
  encodeChatChangeFriendStatus,
  encodeChatChangeIgnoreStatus,
  encodeChatRemoveAvatarFromRoom,
} from './chat-social-messages.js';
import { encodeChatInstantMessageToCharacter } from './mail-misc-messages.js';
import {
  CM_CODES,
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  encodeObjControllerMessage,
  parseObjControllerMessage,
} from './controller-messages.js';
import {
  ChatTabWindowModel,
  CommunitySocialModel,
  SWG_CHAT_LIMITS,
} from './ui-mediators-tier6.js';

export const CHAT_CHANNELS = Object.freeze({
  SPATIAL: 'spatial',
  GROUP: 'group',
  GUILD: 'guild',
  TELL: 'tell',
  PLANET: 'planet',
  AUCTION: 'auction',
  COMBAT: 'combat',
  SYSTEM: 'system',
  CUSTOM: 'custom',
});

const BUILTIN_CHANNELS = new Set([
  CHAT_CHANNELS.SPATIAL,
  CHAT_CHANNELS.GROUP,
  CHAT_CHANNELS.GUILD,
  CHAT_CHANNELS.TELL,
  CHAT_CHANNELS.PLANET,
  CHAT_CHANNELS.AUCTION,
  CHAT_CHANNELS.COMBAT,
  CHAT_CHANNELS.SYSTEM,
]);

const CHAT_ROOM_SET = new Set(CHAT_ROOM_MESSAGE_NAMES);
const CHAT_SOCIAL_SET = new Set(CHAT_SOCIAL_MESSAGE_NAMES);
const SAFE_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const WHO_COMMAND_HASH = opcode('who');

const DEFAULT_MAX_HISTORY = SWG_CHAT_LIMITS.maxScrollback;
const DEFAULT_MAX_MESSAGE_LENGTH = SWG_CHAT_LIMITS.maxMessageLength;
const DEFAULT_MAX_ROOMS = 256;

const DEFAULT_TABS = Object.freeze([
  Object.freeze({
    id: 'main',
    name: 'Main',
    channels: Object.freeze([
      CHAT_CHANNELS.SPATIAL,
      CHAT_CHANNELS.GROUP,
      CHAT_CHANNELS.GUILD,
      CHAT_CHANNELS.TELL,
      CHAT_CHANNELS.PLANET,
      CHAT_CHANNELS.AUCTION,
      CHAT_CHANNELS.SYSTEM,
    ]),
  }),
  Object.freeze({
    id: 'tells',
    name: 'Tells',
    channels: Object.freeze([CHAT_CHANNELS.TELL]),
  }),
  Object.freeze({
    id: 'group',
    name: 'Group',
    channels: Object.freeze([CHAT_CHANNELS.GROUP, CHAT_CHANNELS.GUILD]),
  }),
  Object.freeze({
    id: 'combat',
    name: 'Combat',
    channels: Object.freeze([CHAT_CHANNELS.COMBAT, CHAT_CHANNELS.SYSTEM]),
  }),
]);

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.trunc(n);
  if (i < min) return min;
  if (i > max) return max;
  return i;
}

function sanitizeLine(input, maxLength = DEFAULT_MAX_MESSAGE_LENGTH) {
  if (typeof input !== 'string') return '';
  const wellFormed = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function sanitizeToken(input, maxLength = 64) {
  return sanitizeLine(input, maxLength);
}

function toPlainKey(raw, prefix = 'tab') {
  const base = sanitizeLine(String(raw ?? ''), 64)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const candidate = base || `${prefix}_0`;
  const bounded = candidate.length > 64 ? candidate.slice(0, 64) : candidate;
  if (!SAFE_KEY_RE.test(bounded) || FORBIDDEN_KEYS.has(bounded)) {
    return `${prefix}_item`;
  }
  return bounded;
}

function normalizeChannelName(raw) {
  const clean = sanitizeLine(String(raw ?? ''), 64).toLowerCase();
  if (!clean) return '';
  // If given a dotted SWG room path (e.g. "SWG.tatooine.Group"), inspect the last segment too.
  const parts = clean.split('.').filter(Boolean);
  const leaf = parts.length > 0 ? parts[parts.length - 1] : clean;
  if (leaf === 'say' || leaf === 'spatial') return CHAT_CHANNELS.SPATIAL;
  if (leaf === 'g' || leaf === 'group' || leaf === 'grouproom') return CHAT_CHANNELS.GROUP;
  if (leaf === 'guild' || leaf === 'guildchat') return CHAT_CHANNELS.GUILD;
  if (leaf === 'tell' || leaf === 'tells' || leaf === 'im' || leaf === 'whisper') return CHAT_CHANNELS.TELL;
  if (leaf === 'planet' || leaf === 'planetary') return CHAT_CHANNELS.PLANET;
  if (leaf === 'auction' || leaf === 'bazaar') return CHAT_CHANNELS.AUCTION;
  if (leaf === 'combat' || leaf === 'battle') return CHAT_CHANNELS.COMBAT;
  if (leaf === 'system' || leaf === 'sys') return CHAT_CHANNELS.SYSTEM;
  if (leaf === 'custom') return CHAT_CHANNELS.CUSTOM;
  const safe = leaf.replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  if (!safe || FORBIDDEN_KEYS.has(safe)) return '';
  return safe;
}

function formatAvatarName(avatar) {
  if (typeof avatar === 'string') return sanitizeToken(avatar, 48);
  if (!avatar || typeof avatar !== 'object') return '';
  return sanitizeToken(avatar.name ?? '', 48);
}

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

function readEnvelopeOpcode(bytes) {
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(2, true);
}

function toUint8Array(buf) {
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function splitFirstToken(str) {
  const idx = str.indexOf(' ');
  if (idx === -1) return [str, ''];
  return [str.slice(0, idx), str.slice(idx + 1).trim()];
}

export function parseChatInput(text, ctx = {}) {
  const options = ctx && typeof ctx === 'object' ? ctx : {};
  const maxLength = clampInt(options.maxMessageLength, DEFAULT_MAX_MESSAGE_LENGTH, 1, 2048);
  const raw = sanitizeLine(text, maxLength);
  if (!raw) {
    return Object.freeze({
      ok: false,
      kind: 'error',
      command: null,
      channel: null,
      text: '',
      error: 'empty_input',
    });
  }

  const activeChannel = normalizeChannelName(options.activeChannel) || CHAT_CHANNELS.SPATIAL;
  const lastTellSender = sanitizeToken(options.lastTellSender ?? '', 48);

  if (!raw.startsWith('/')) {
    return Object.freeze({
      ok: true,
      kind: 'message',
      command: activeChannel === CHAT_CHANNELS.SPATIAL ? 'say' : activeChannel,
      channel: activeChannel,
      text: raw,
    });
  }

  const [cmdToken, rest] = splitFirstToken(raw.slice(1));
  const command = cmdToken.toLowerCase();

  if (!command) {
    return Object.freeze({
      ok: false,
      kind: 'error',
      command: null,
      channel: null,
      text: '',
      error: 'empty_command',
    });
  }

  switch (command) {
    case 'tell':
    case 't': {
      const [targetRaw, body] = splitFirstToken(rest);
      const target = sanitizeToken(targetRaw, 48);
      if (!target) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'tell',
          channel: CHAT_CHANNELS.TELL,
          text: '',
          error: 'missing_target',
        });
      }
      if (!body) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'tell',
          channel: CHAT_CHANNELS.TELL,
          target,
          text: '',
          error: 'missing_message',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'tell',
        command: 'tell',
        alias: command,
        channel: CHAT_CHANNELS.TELL,
        target,
        text: body,
      });
    }
    case 'r':
    case 'reply': {
      if (!lastTellSender) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'reply',
          channel: CHAT_CHANNELS.TELL,
          text: '',
          error: 'no_reply_target',
        });
      }
      if (!rest) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'reply',
          channel: CHAT_CHANNELS.TELL,
          target: lastTellSender,
          text: '',
          error: 'missing_message',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'tell',
        command: 'reply',
        alias: command,
        channel: CHAT_CHANNELS.TELL,
        target: lastTellSender,
        text: rest,
      });
    }
    case 'g': {
      if (!rest) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'g',
          channel: CHAT_CHANNELS.GROUP,
          text: '',
          error: 'missing_message',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'message',
        command: 'g',
        channel: CHAT_CHANNELS.GROUP,
        text: rest,
      });
    }
    case 'guild': {
      if (!rest) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'guild',
          channel: CHAT_CHANNELS.GUILD,
          text: '',
          error: 'missing_message',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'message',
        command: 'guild',
        channel: CHAT_CHANNELS.GUILD,
        text: rest,
      });
    }
    case 'say':
    case 'spatial': {
      if (!rest) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command,
          channel: CHAT_CHANNELS.SPATIAL,
          text: '',
          error: 'missing_message',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'message',
        command,
        channel: CHAT_CHANNELS.SPATIAL,
        text: rest,
      });
    }
    case 'who': {
      return Object.freeze({
        ok: true,
        kind: 'who',
        command: 'who',
        channel: CHAT_CHANNELS.SYSTEM,
        query: sanitizeToken(rest, 64),
        text: rest,
      });
    }
    case 'friend': {
      const target = sanitizeToken(splitFirstToken(rest)[0], 48);
      if (!target) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'friend',
          channel: CHAT_CHANNELS.SYSTEM,
          text: '',
          error: 'missing_target',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'friend',
        command: 'friend',
        channel: CHAT_CHANNELS.SYSTEM,
        target,
        text: target,
      });
    }
    case 'ignore': {
      const target = sanitizeToken(splitFirstToken(rest)[0], 48);
      if (!target) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'ignore',
          channel: CHAT_CHANNELS.SYSTEM,
          text: '',
          error: 'missing_target',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'ignore',
        command: 'ignore',
        channel: CHAT_CHANNELS.SYSTEM,
        target,
        text: target,
      });
    }
    case 'join': {
      const roomName = sanitizeToken(splitFirstToken(rest)[0], 64);
      const channel = normalizeChannelName(roomName);
      if (!roomName || !channel) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'join',
          channel: null,
          text: '',
          error: 'missing_channel',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'join',
        command: 'join',
        channel,
        roomName,
        text: roomName,
      });
    }
    case 'leave': {
      const explicitRoom = sanitizeToken(splitFirstToken(rest)[0], 64);
      const roomName = explicitRoom || sanitizeToken(options.activeChannel ?? '', 64);
      const channel = normalizeChannelName(roomName);
      if (!roomName || !channel) {
        return Object.freeze({
          ok: false,
          kind: 'error',
          command: 'leave',
          channel: null,
          text: '',
          error: 'missing_channel',
        });
      }
      return Object.freeze({
        ok: true,
        kind: 'leave',
        command: 'leave',
        channel,
        roomName,
        text: roomName,
      });
    }
    default:
      return Object.freeze({
        ok: false,
        kind: 'error',
        command,
        channel: null,
        text: '',
        error: 'unknown_command',
      });
  }
}

export function createChatTabsRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const playerId = typeof options.playerId === 'string' && /^-?\d{1,20}$/.test(options.playerId)
    ? options.playerId
    : '1000001';
  const playerName = sanitizeToken(options.playerName ?? 'Player', 48) || 'Player';
  const gameCode = sanitizeToken(options.gameCode ?? 'SWG', 16) || 'SWG';
  const cluster = sanitizeToken(options.cluster ?? 'tatooine', 32) || 'tatooine';
  const maxHistory = clampInt(options.maxHistory, DEFAULT_MAX_HISTORY, 1, 1000);
  const maxMessageLength = clampInt(options.maxMessageLength, DEFAULT_MAX_MESSAGE_LENGTH, 1, 2048);
  let lastNow = 0;
  const readClock = typeof options.clock === 'function' ? options.clock : () => lastNow;
  const onSendPacket = typeof options.onSendPacket === 'function' ? options.onSendPacket : null;
  const initialTabs = Array.isArray(options.defaultTabs) && options.defaultTabs.length > 0
    ? options.defaultTabs
    : DEFAULT_TABS;

  let tabModel = new ChatTabWindowModel({ maxScrollback: maxHistory, maxMessageLength });
  let roomModel = new ChatRoomStateModel({ maxRooms: DEFAULT_MAX_ROOMS });
  let community = new CommunitySocialModel();

  const tabOrder = [];
  const tabMetaById = new Map();
  const roomPathById = new Map();
  const roomIdByChannel = new Map();
  const joinedRooms = new Set();
  const customChannels = new Set();
  const MAX_CUSTOM_CHANNELS = 128;

  function recordCustomChannel(ch) {
    if (!ch || BUILTIN_CHANNELS.has(ch)) return;
    if (customChannels.has(ch)) customChannels.delete(ch);
    customChannels.add(ch);
    while (customChannels.size > MAX_CUSTOM_CHANNELS) {
      customChannels.delete(customChannels.values().next().value);
    }
  }
  const history = [];
  const listeners = new Set();

  let seq = 0;
  let messageSeq = 0;
  let activeTabId = null;
  let activeChannel = CHAT_CHANNELS.SPATIAL;
  let lastTellSender = null;
  let lastWhoQuery = null;
  let connected = false;
  let serverOnline = false;

  const stats = {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    messagesApplied: 0,
    messagesDropped: 0,
    ignoredDropped: 0,
    inputsSubmitted: 0,
    lastMessageType: null,
  };

  function nextSeq() {
    seq = (seq + 1) >>> 0;
    if (seq === 0) seq = 1;
    return seq;
  }

  function avatarId(name) {
    return { gameCode, cluster, name: sanitizeToken(name, 48) };
  }

  function seedDefaultTabs() {
    for (const def of initialTabs) {
      if (!def || typeof def !== 'object') continue;
      createTabInternal(def.name ?? def.id, def.channels ?? [], def.id);
    }
    if (tabOrder.length === 0) {
      createTabInternal('Main', [CHAT_CHANNELS.SPATIAL, CHAT_CHANNELS.SYSTEM], 'main');
    }
    if (tabOrder.length > 0) {
      activeTabId = tabOrder[0];
      tabModel.setActiveTab(activeTabId);
      const firstChannels = tabMetaById.get(activeTabId)?.channels ?? [];
      activeChannel = firstChannels[0] ?? CHAT_CHANNELS.SPATIAL;
    }
  }

  function createTabInternal(name, channels = [], explicitId = null) {
    const cleanName = sanitizeToken(name ?? '', 32);
    if (!cleanName) {
      return Object.freeze({ ok: false, code: 'invalid_name', error: 'Tab name cannot be empty.' });
    }
    const baseKey = explicitId ? toPlainKey(explicitId, 'tab') : toPlainKey(cleanName, 'tab');
    let tabId = baseKey;
    if (tabMetaById.has(tabId) && !explicitId) {
      let suffix = 2;
      while (tabMetaById.has(`${baseKey.slice(0, 56)}_${suffix}`)) {
        suffix += 1;
      }
      tabId = `${baseKey.slice(0, 56)}_${suffix}`;
    }

    const normalizedChannels = [];
    const seen = new Set();
    if (Array.isArray(channels)) {
      for (const rawCh of channels) {
        const ch = normalizeChannelName(rawCh);
        if (!ch || seen.has(ch)) continue;
        seen.add(ch);
        normalizedChannels.push(ch);
        recordCustomChannel(ch);
      }
    }

    const res = tabModel.createTab(tabId, { title: cleanName, channels: normalizedChannels });
    if (!res.ok) return res;

    if (!tabMetaById.has(tabId)) {
      tabOrder.push(tabId);
    }
    tabMetaById.set(tabId, {
      id: tabId,
      name: cleanName,
      channels: normalizedChannels,
    });
    if (!activeTabId) {
      activeTabId = tabId;
      tabModel.setActiveTab(tabId);
      activeChannel = normalizedChannels[0] ?? CHAT_CHANNELS.SPATIAL;
    }
    return Object.freeze({ ok: true, id: tabId, name: cleanName, channels: Object.freeze([...normalizedChannels]) });
  }

  function ensureChannelSubscribedOnActiveTab(channel) {
    if (!activeTabId || !channel) return;
    const meta = tabMetaById.get(activeTabId);
    if (!meta) return;
    if (!meta.channels.includes(channel)) {
      meta.channels.push(channel);
      tabModel.subscribe(activeTabId, channel);
    }
  }

  function removeChannelFromActiveTab(channel) {
    if (!activeTabId || !channel) return;
    const meta = tabMetaById.get(activeTabId);
    if (!meta) return;
    const idx = meta.channels.indexOf(channel);
    if (idx !== -1) {
      meta.channels.splice(idx, 1);
      tabModel.unsubscribe(activeTabId, channel);
    }
  }

  function resolveChannelForRoom(roomId, roomPathHint = '') {
    const path = roomPathHint || (isUint32(roomId) ? roomPathById.get(roomId) ?? '' : '');
    if (!path) return CHAT_CHANNELS.CUSTOM;
    const ch = normalizeChannelName(path);
    if (!ch) return CHAT_CHANNELS.CUSTOM;
    recordCustomChannel(ch);
    return ch;
  }

  function syncRoomMapping(roomData) {
    if (!roomData || typeof roomData !== 'object') return;
    const path = typeof roomData.path === 'string' ? sanitizeToken(roomData.path, 96) : '';
    const id = roomData.id;
    if (path && isUint32(id)) {
      const prev = roomPathById.get(id);
      if (prev && prev !== path) {
        const prevCh = normalizeChannelName(prev);
        if (prevCh && roomIdByChannel.get(prevCh) === id) roomIdByChannel.delete(prevCh);
      }
      roomPathById.set(id, path);
      while (roomPathById.size > DEFAULT_MAX_ROOMS) {
        const oldestId = roomPathById.keys().next().value;
        const oldestPath = roomPathById.get(oldestId);
        roomPathById.delete(oldestId);
        const oldestCh = normalizeChannelName(oldestPath);
        if (oldestCh && roomIdByChannel.get(oldestCh) === oldestId) roomIdByChannel.delete(oldestCh);
      }
      const ch = normalizeChannelName(path);
      if (ch) {
        roomIdByChannel.set(ch, id);
        recordCustomChannel(ch);
      }
    }
  }

  function pushMessage({
    channel,
    sender = 'System',
    text = '',
    target = null,
    roomId = null,
    roomName = null,
    direction = 'in',
    timestamp = undefined,
    allowIgnored = false,
  }) {
    const ch = normalizeChannelName(channel) || CHAT_CHANNELS.SYSTEM;
    const body = sanitizeLine(text, maxMessageLength);
    const cleanSender = sanitizeToken(sender ?? 'System', 48) || 'System';
    if (!body) {
      stats.messagesDropped += 1;
      return null;
    }

    if (
      !allowIgnored &&
      direction === 'in' &&
      cleanSender !== 'System' &&
      community.isIgnored(cleanSender)
    ) {
      stats.ignoredDropped += 1;
      return null;
    }

    recordCustomChannel(ch);

    messageSeq += 1;
    const rawTs = timestamp !== undefined ? Number(timestamp) : Number(readClock());
    const entry = Object.freeze({
      seq: messageSeq,
      channel: ch,
      sender: cleanSender,
      text: body,
      target: target ? sanitizeToken(target, 48) : null,
      roomId: isUint32(roomId) ? roomId : null,
      roomName: roomName ? sanitizeToken(roomName, 96) : null,
      direction: direction === 'out' || direction === 'local' ? direction : 'in',
      timestamp: Number.isFinite(rawTs) ? rawTs : 0,
    });

    if (history.length >= maxHistory) history.shift();
    history.push(entry);

    tabModel.postMessage({ channel: ch, sender: cleanSender, text: body });
    return entry;
  }

  function getSnapshot() {
    const tabs = tabOrder.map((id) => {
      const meta = tabMetaById.get(id);
      const view = tabModel.getTabView(id);
      const messages = view
        ? view.messages.map((m) => Object.freeze({
          seq: m.seq,
          channel: m.channel,
          sender: m.sender,
          text: m.text,
        }))
        : [];
      return Object.freeze({
        id,
        name: meta?.name ?? view?.title ?? id,
        title: view?.title ?? meta?.name ?? id,
        active: id === activeTabId,
        unread: view?.unread ?? 0,
        channels: Object.freeze([...(meta?.channels ?? view?.channels ?? [])]),
        messages: Object.freeze(messages),
      });
    });

    const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null;
    const rooms = roomModel.listRooms().map((room) => Object.freeze({
      id: room.id,
      path: room.path,
      title: room.title || room.path,
      memberCount: room.members.length,
      moderatorCount: room.moderators.length,
      bannedCount: room.banned.length,
    }));

    return Object.freeze({
      playerId,
      playerName,
      activeTabId,
      activeChannel,
      lastTellSender,
      lastWhoQuery,
      connected,
      serverOnline,
      tabs: Object.freeze(tabs),
      messages: activeTab ? activeTab.messages : Object.freeze([]),
      history: Object.freeze([...history]),
      historyCount: history.length,
      maxHistory,
      customChannels: Object.freeze([...customChannels].sort()),
      joinedRooms: Object.freeze([...joinedRooms].sort()),
      rooms: Object.freeze(rooms),
      friends: community.getFriends(),
      ignored: community.getIgnored(),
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

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object') return false;
    const type = typeof msg.type === 'string' ? msg.type : '';
    let handled = false;

    // 1. Real wire chat-room messages via ChatRoomStateModel
    if (CHAT_ROOM_SET.has(type)) {
      if (roomModel.apply(msg)) {
        handled = true;
        if (type === 'ChatOnCreateRoom' && msg.resultCode === CHATRESULT_SUCCESS) {
          syncRoomMapping(msg.roomData);
          const roomName = msg.roomData?.path ?? '';
          if (roomName) {
            pushMessage({
              channel: CHAT_CHANNELS.SYSTEM,
              sender: 'System',
              text: `Room created: ${roomName}`,
              roomId: msg.roomData?.id ?? null,
              roomName,
              direction: 'in',
              allowIgnored: true,
            });
          }
        } else if (type === 'ChatOnDestroyRoom' && msg.resultCode === CHATRESULT_SUCCESS) {
          const oldPath = roomPathById.get(msg.roomId);
          if (oldPath) {
            roomPathById.delete(msg.roomId);
            joinedRooms.delete(oldPath);
            const ch = normalizeChannelName(oldPath);
            if (ch && roomIdByChannel.get(ch) === msg.roomId) roomIdByChannel.delete(ch);
            pushMessage({
              channel: CHAT_CHANNELS.SYSTEM,
              sender: 'System',
              text: `Room destroyed: ${oldPath}`,
              roomId: msg.roomId,
              roomName: oldPath,
              direction: 'in',
              allowIgnored: true,
            });
          }
        } else if (type === 'ChatSendToRoom') {
          const roomName = roomPathById.get(msg.roomId) ?? '';
          const channel = resolveChannelForRoom(msg.roomId, roomName);
          pushMessage({
            channel,
            sender: playerName,
            text: msg.message ?? '',
            roomId: msg.roomId,
            roomName: roomName || null,
            direction: 'out',
            allowIgnored: true,
          });
        }
      }
    }

    // 2. Real wire chat-social messages
    if (CHAT_SOCIAL_SET.has(type)) {
      if (type === 'ChatOnConnectAvatar') {
        connected = true;
        handled = true;
      } else if (type === 'ChatServerStatus') {
        serverOnline = Boolean(msg.status);
        handled = true;
      } else if (type === 'ChatOnChangeFriendStatus') {
        handled = true;
        if (msg.resultCode === CHATRESULT_SUCCESS) {
          const name = formatAvatarName(msg.friendName);
          if (name) {
            if (msg.add) {
              community.addFriend(name, { online: false });
              pushMessage({
                channel: CHAT_CHANNELS.SYSTEM,
                sender: 'System',
                text: `Added friend: ${name}`,
                allowIgnored: true,
              });
            } else {
              community.removeFriend(name);
              pushMessage({
                channel: CHAT_CHANNELS.SYSTEM,
                sender: 'System',
                text: `Removed friend: ${name}`,
                allowIgnored: true,
              });
            }
          }
        }
      } else if (type === 'ChatOnChangeIgnoreStatus') {
        handled = true;
        if (msg.resultCode === CHATRESULT_SUCCESS) {
          const name = formatAvatarName(msg.ignoreName);
          if (name) {
            if (msg.ignore) {
              community.addIgnore(name);
              pushMessage({
                channel: CHAT_CHANNELS.SYSTEM,
                sender: 'System',
                text: `Ignoring: ${name}`,
                allowIgnored: true,
              });
            } else {
              community.removeIgnore(name);
              pushMessage({
                channel: CHAT_CHANNELS.SYSTEM,
                sender: 'System',
                text: `Unignored: ${name}`,
                allowIgnored: true,
              });
            }
          }
        }
      } else {
        handled = true;
      }
    }

    // 3. Real wire room/tell/system/game messages (from mail-misc-messages & chat-voice-messages)
    if (!handled) {
      if (type === 'ChatRoomMessage') {
        const roomId = isUint32(msg.fromRoom) ? msg.fromRoom : (isUint32(msg.roomId) ? msg.roomId : null);
        const roomName = typeof msg.roomName === 'string' && msg.roomName
          ? msg.roomName
          : (roomId !== null ? roomPathById.get(roomId) ?? '' : '');
        const channel = msg.channel
          ? normalizeChannelName(msg.channel)
          : resolveChannelForRoom(roomId, roomName);
        const sender = formatAvatarName(msg.fromName ?? msg.sender) || 'Unknown';
        const text = typeof msg.message === 'string' ? msg.message : (typeof msg.text === 'string' ? msg.text : '');
        pushMessage({
          channel,
          sender,
          text,
          roomId,
          roomName: roomName || null,
          direction: 'in',
          timestamp: msg.timestamp,
        });
        handled = true;
      } else if (type === 'ChatInstantMessageToClient') {
        const sender = formatAvatarName(msg.fromName ?? msg.sender) || 'Unknown';
        const text = typeof msg.message === 'string' ? msg.message : (typeof msg.text === 'string' ? msg.text : '');
        const stored = pushMessage({
          channel: CHAT_CHANNELS.TELL,
          sender,
          target: playerName,
          text,
          direction: 'in',
          timestamp: msg.timestamp,
        });
        if (stored && sender !== 'Unknown') lastTellSender = sender;
        handled = true;
      } else if (type === 'ChatInstantMessageToCharacter') {
        const target = formatAvatarName(msg.characterName ?? msg.target) || '';
        const text = typeof msg.message === 'string' ? msg.message : (typeof msg.text === 'string' ? msg.text : '');
        pushMessage({
          channel: CHAT_CHANNELS.TELL,
          sender: playerName,
          target: target || null,
          text,
          direction: 'out',
          timestamp: msg.timestamp,
          allowIgnored: true,
        });
        handled = true;
      } else if (type === 'ChatSystemMessage') {
        const channel = msg.channel
          ? normalizeChannelName(msg.channel)
          : CHAT_CHANNELS.SYSTEM;
        const text = typeof msg.message === 'string' ? msg.message : (typeof msg.text === 'string' ? msg.text : '');
        pushMessage({
          channel,
          sender: 'System',
          text,
          direction: 'in',
          timestamp: msg.timestamp,
          allowIgnored: true,
        });
        handled = true;
      } else if (type === 'ChatMessageFromGame') {
        const channel = msg.room ? normalizeChannelName(msg.room) : CHAT_CHANNELS.SYSTEM;
        const sender = sanitizeToken(msg.from ?? 'Game', 48) || 'Game';
        const text = typeof msg.message === 'string' ? msg.message : '';
        pushMessage({
          channel,
          sender,
          target: msg.to ? sanitizeToken(msg.to, 48) : null,
          text,
          direction: 'in',
          timestamp: msg.timestamp,
          allowIgnored: sender === 'Game' || sender === 'System',
        });
        handled = true;
      } else if (type === 'ChatOnEnteredRoom') {
        if (msg.result === CHATRESULT_SUCCESS || msg.ok === true) {
          const roomPath = roomPathById.get(msg.roomId) ?? '';
          if (roomPath) {
            joinedRooms.add(roomPath);
            if (msg.characterName) roomModel.addMember(roomPath, msg.characterName);
          }
          const who = formatAvatarName(msg.characterName) || playerName;
          pushMessage({
            channel: CHAT_CHANNELS.SYSTEM,
            sender: 'System',
            text: `${who} entered ${roomPath || `room ${msg.roomId}`}`,
            roomId: isUint32(msg.roomId) ? msg.roomId : null,
            roomName: roomPath || null,
            direction: 'in',
            allowIgnored: true,
          });
        }
        handled = true;
      } else if (type === 'ChatOnLeaveRoom') {
        if (msg.resultCode === CHATRESULT_SUCCESS || msg.ok === true) {
          const roomPath = roomPathById.get(msg.roomId) ?? '';
          if (roomPath) {
            if (msg.characterName) roomModel.removeMember(roomPath, msg.characterName);
            const who = formatAvatarName(msg.characterName);
            if (!who || who.toLowerCase() === playerName.toLowerCase()) {
              joinedRooms.delete(roomPath);
            }
          }
          const who = formatAvatarName(msg.characterName) || playerName;
          pushMessage({
            channel: CHAT_CHANNELS.SYSTEM,
            sender: 'System',
            text: `${who} left ${roomPath || `room ${msg.roomId}`}`,
            roomId: isUint32(msg.roomId) ? msg.roomId : null,
            roomName: roomPath || null,
            direction: 'in',
            allowIgnored: true,
          });
        }
        handled = true;
      } else if (type === 'CombatMessage' || type === 'CombatLog') {
        const text = typeof msg.text === 'string' ? msg.text : (typeof msg.message === 'string' ? msg.message : '');
        pushMessage({
          channel: CHAT_CHANNELS.COMBAT,
          sender: formatAvatarName(msg.sender) || 'Combat',
          text,
          direction: 'in',
          timestamp: msg.timestamp,
          allowIgnored: true,
        });
        handled = true;
      } else if (typeof msg.channel === 'string' && (typeof msg.text === 'string' || typeof msg.message === 'string')) {
        const channel = normalizeChannelName(msg.channel);
        const text = typeof msg.text === 'string' ? msg.text : msg.message;
        const sender = formatAvatarName(msg.sender ?? msg.fromName) || 'System';
        const direction = msg.direction === 'out' || msg.direction === 'local' ? msg.direction : 'in';
        const stored = pushMessage({
          channel,
          sender,
          target: msg.target ? sanitizeToken(msg.target, 48) : null,
          text,
          roomId: isUint32(msg.roomId) ? msg.roomId : null,
          roomName: typeof msg.roomName === 'string' ? msg.roomName : null,
          direction,
          timestamp: msg.timestamp,
          allowIgnored: direction !== 'in',
        });
        if (stored && channel === CHAT_CHANNELS.TELL && direction === 'in' && sender !== 'System') {
          lastTellSender = sender;
        }
        handled = true;
      }
    }

    if (handled) {
      stats.messagesApplied += 1;
      stats.lastMessageType = type || 'SyntheticChatMessage';
    }
    return handled;
  }

  function applyMessage(msg) {
    const applied = applyMessageInternal(msg);
    if (applied) notify();
    return applied;
  }

  function applyPacket(bytes) {
    if (!isByteView(bytes)) {
      stats.packetsInvalid += 1;
      return false;
    }
    const cmd = readEnvelopeOpcode(bytes);
    if (cmd === null) {
      stats.packetsInvalid += 1;
      return false;
    }

    if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
      try {
        const ctrl = parseObjControllerMessage(bytes);
        if (
          ctrl.decoded &&
          (ctrl.code === CM_CODES.CM_spatialChatSend || ctrl.code === CM_CODES.CM_spatialChatReceive)
        ) {
          const isOut = ctrl.code === CM_CODES.CM_spatialChatSend;
          const sender = sanitizeToken(ctrl.payload?.sourceName ?? '', 48) || (isOut ? playerName : 'Unknown');
          pushMessage({
            channel: CHAT_CHANNELS.SPATIAL,
            sender,
            text: ctrl.payload?.text ?? '',
            direction: isOut ? 'out' : 'in',
            allowIgnored: isOut,
          });
          stats.packetsApplied += 1;
          stats.messagesApplied += 1;
          stats.lastMessageType = isOut ? 'CM_spatialChatSend' : 'CM_spatialChatReceive';
          notify();
          return true;
        }
        if (
          ctrl.decoded &&
          ctrl.code === CM_CODES.CM_commandQueueEnqueue &&
          ctrl.payload?.commandHash === WHO_COMMAND_HASH
        ) {
          lastWhoQuery = sanitizeToken(ctrl.payload.params ?? '', 64);
          stats.packetsApplied += 1;
          stats.messagesApplied += 1;
          stats.lastMessageType = 'WhoQuery';
          notify();
          return true;
        }
        stats.packetsIgnored += 1;
        return false;
      } catch {
        stats.packetsInvalid += 1;
        return false;
      }
    }

    let decoded;
    try {
      decoded = parseParityMessage(bytes);
    } catch {
      stats.packetsInvalid += 1;
      return false;
    }
    if (!decoded) {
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

  function createTab(name, channels = []) {
    const res = createTabInternal(name, channels, null);
    if (res.ok) notify();
    return res;
  }

  function selectTab(id) {
    if (typeof id !== 'string' || !tabMetaById.has(id)) return false;
    activeTabId = id;
    tabModel.setActiveTab(id);
    const meta = tabMetaById.get(id);
    if (meta && meta.channels.length > 0 && !meta.channels.includes(activeChannel)) {
      activeChannel = meta.channels[0];
    }
    notify();
    return true;
  }

  function emitPacket(pkt) {
    if (pkt && onSendPacket) onSendPacket(pkt);
    return pkt;
  }

  function submitInput(text) {
    const parsed = parseChatInput(text, {
      activeChannel,
      lastTellSender,
      maxMessageLength,
    });
    if (!parsed.ok) {
      return parsed;
    }

    stats.inputsSubmitted += 1;
    let packet = null;
    let entry = null;

    if (parsed.kind === 'tell') {
      packet = toUint8Array(encodeChatInstantMessageToCharacter({
        sequence: nextSeq(),
        characterName: avatarId(parsed.target),
        message: parsed.text,
        outOfBand: '',
      }));
      entry = pushMessage({
        channel: CHAT_CHANNELS.TELL,
        sender: playerName,
        target: parsed.target,
        text: parsed.text,
        direction: 'out',
        allowIgnored: true,
      });
      activeChannel = CHAT_CHANNELS.TELL;
      emitPacket(packet);
    } else if (parsed.kind === 'message') {
      if (parsed.channel === CHAT_CHANNELS.SPATIAL) {
        packet = toUint8Array(encodeObjControllerMessage({
          flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
          code: CM_CODES.CM_spatialChatSend,
          target: playerId,
          value: 0,
          payload: {
            sourceId: playerId,
            targetId: '0',
            text: parsed.text,
            flags: 0,
            volume: 0,
            chatType: 0,
            moodType: 0,
            language: 0,
            outOfBand: '',
            sourceName: playerName,
          },
        }));
      } else {
        const knownRoomId = roomIdByChannel.get(parsed.channel) ?? 0;
        packet = toUint8Array(encodeChatSendToRoom({
          message: parsed.text,
          outOfBand: '',
          roomId: knownRoomId,
          sequence: nextSeq(),
        }));
      }
      entry = pushMessage({
        channel: parsed.channel,
        sender: playerName,
        text: parsed.text,
        roomId: parsed.channel === CHAT_CHANNELS.SPATIAL ? null : (roomIdByChannel.get(parsed.channel) ?? 0),
        direction: 'out',
        allowIgnored: true,
      });
      activeChannel = parsed.channel;
      emitPacket(packet);
    } else if (parsed.kind === 'who') {
      lastWhoQuery = parsed.query;
      packet = toUint8Array(encodeObjControllerMessage({
        flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
        code: CM_CODES.CM_commandQueueEnqueue,
        target: playerId,
        value: 0,
        payload: {
          sequenceId: nextSeq(),
          commandHash: WHO_COMMAND_HASH,
          targetId: '0',
          params: parsed.query,
        },
      }));
      entry = pushMessage({
        channel: CHAT_CHANNELS.SYSTEM,
        sender: 'System',
        text: parsed.query ? `Who query: ${parsed.query}` : 'Who query: (all)',
        direction: 'local',
        allowIgnored: true,
      });
      emitPacket(packet);
    } else if (parsed.kind === 'friend') {
      packet = toUint8Array(encodeChatChangeFriendStatus({
        characterName: avatarId(playerName),
        friendName: avatarId(parsed.target),
        sequence: nextSeq(),
        add: true,
      }));
      community.addFriend(parsed.target, { online: false });
      entry = pushMessage({
        channel: CHAT_CHANNELS.SYSTEM,
        sender: 'System',
        text: `Friend request sent: ${parsed.target}`,
        direction: 'local',
        allowIgnored: true,
      });
      emitPacket(packet);
    } else if (parsed.kind === 'ignore') {
      packet = toUint8Array(encodeChatChangeIgnoreStatus({
        characterName: avatarId(playerName),
        friendName: avatarId(parsed.target),
        sequence: nextSeq(),
        ignore: true,
      }));
      community.addIgnore(parsed.target);
      entry = pushMessage({
        channel: CHAT_CHANNELS.SYSTEM,
        sender: 'System',
        text: `Ignoring: ${parsed.target}`,
        direction: 'local',
        allowIgnored: true,
      });
      emitPacket(packet);
    } else if (parsed.kind === 'join') {
      const existingId = roomIdByChannel.get(parsed.channel);
      packet = isUint32(existingId)
        ? toUint8Array(encodeChatEnterRoomById({
          sequence: nextSeq(),
          roomId: existingId,
          roomName: parsed.roomName,
        }))
        : toUint8Array(encodeChatEnterRoom({
          sequence: nextSeq(),
          roomName: parsed.roomName,
        }));
      joinedRooms.add(parsed.roomName);
      recordCustomChannel(parsed.channel);
      ensureChannelSubscribedOnActiveTab(parsed.channel);
      activeChannel = parsed.channel;
      entry = pushMessage({
        channel: CHAT_CHANNELS.SYSTEM,
        sender: 'System',
        text: `Joined channel: ${parsed.roomName}`,
        direction: 'local',
        allowIgnored: true,
      });
      emitPacket(packet);
    } else if (parsed.kind === 'leave') {
      packet = toUint8Array(encodeChatRemoveAvatarFromRoom({
        avatarId: avatarId(playerName),
        roomName: parsed.roomName,
      }));
      joinedRooms.delete(parsed.roomName);
      removeChannelFromActiveTab(parsed.channel);
      if (activeChannel === parsed.channel) {
        const meta = activeTabId ? tabMetaById.get(activeTabId) : null;
        activeChannel = meta?.channels?.[0] ?? CHAT_CHANNELS.SPATIAL;
      }
      entry = pushMessage({
        channel: CHAT_CHANNELS.SYSTEM,
        sender: 'System',
        text: `Left channel: ${parsed.roomName}`,
        direction: 'local',
        allowIgnored: true,
      });
      emitPacket(packet);
    }

    notify();
    return Object.freeze({
      ...parsed,
      packet,
      message: entry,
    });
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
    tabModel = new ChatTabWindowModel({ maxScrollback: maxHistory, maxMessageLength });
    roomModel = new ChatRoomStateModel({ maxRooms: DEFAULT_MAX_ROOMS });
    community = new CommunitySocialModel();
    tabOrder.length = 0;
    tabMetaById.clear();
    roomPathById.clear();
    roomIdByChannel.clear();
    joinedRooms.clear();
    customChannels.clear();
    history.length = 0;
    seq = 0;
    messageSeq = 0;
    activeTabId = null;
    activeChannel = CHAT_CHANNELS.SPATIAL;
    lastTellSender = null;
    lastWhoQuery = null;
    connected = false;
    serverOnline = false;
    stats.packetsApplied = 0;
    stats.packetsIgnored = 0;
    stats.packetsInvalid = 0;
    stats.messagesApplied = 0;
    stats.messagesDropped = 0;
    stats.ignoredDropped = 0;
    stats.inputsSubmitted = 0;
    stats.lastMessageType = null;
    seedDefaultTabs();
    notify();
  }

  seedDefaultTabs();

  return {
    applyPacket,
    applyMessage,
    createTab,
    selectTab,
    submitInput,
    getSnapshot,
    subscribe,
    reset,
  };
}

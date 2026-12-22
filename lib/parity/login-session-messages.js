// Byte-accurate decoders/encoders and pure lifecycle state model for SWG
// login, connection-server, and session-key events (docs/PARITY.md).
//
// Wire GameNetworkMessages (3):
//   - LoginClientToken        (ClientLoginMessages.h/.cpp)
//   - LoginIncorrectClientId  (ClientLoginMessages.h/.cpp)
//   - SetSessionKey           (GenericValueTypeMessage<std::string>, GameNetwork.cpp:152-157)
//
// Internal connection-layer signals (5, NOT wire GameNetworkMessages):
//   - LoginConnectionOpened             (LoginConnection.cpp:87)
//   - LoginConnectionClosed             (LoginConnection.cpp:47)
//   - ConnectionServerConnectionOpened  (ConnectionServerConnection.cpp:72)
//   - ConnectionServerConnectionClosed  (ConnectionServerConnection.cpp:56)
//   - GameConnectionClosed              (subscribed GameNetwork.cpp:108; no emitter/handler in native source)
import { opcode, Reader, LoginError } from '../login.js';

export const WIRE_LOGIN_SESSION_MESSAGE_NAMES = Object.freeze([
  'LoginClientToken',
  'LoginIncorrectClientId',
  'SetSessionKey',
]);

export const INTERNAL_SESSION_SIGNALS = Object.freeze([
  'LoginConnectionOpened',
  'LoginConnectionClosed',
  'ConnectionServerConnectionOpened',
  'ConnectionServerConnectionClosed',
  'GameConnectionClosed',
]);

export const LOGIN_SESSION_MESSAGE_NAMES = Object.freeze([
  'LoginClientToken',
  'LoginConnectionOpened',
  'LoginConnectionClosed',
  'LoginIncorrectClientId',
  'ConnectionServerConnectionOpened',
  'ConnectionServerConnectionClosed',
  'GameConnectionClosed',
  'SetSessionKey',
]);

const MAX_LOGIN_TOKEN_BYTES = 255;
const textEncoder = new TextEncoder();
const internalSignalSet = new Set(INTERNAL_SESSION_SIGNALS);
const opcodes = Object.fromEntries(
  WIRE_LOGIN_SESSION_MESSAGE_NAMES.map((name) => [name, opcode(name)]),
);

function protocolError() {
  return new LoginError('protocol');
}

function invalidError() {
  return new LoginError('invalid');
}

function requireObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalidError();
  return input;
}

function optionalObject(input) {
  if (input === undefined) return {};
  return requireObject(input);
}

function asReader(packet) {
  if (!(packet instanceof Uint8Array)) throw protocolError();
  try {
    const backing = packet.buffer;
    if (backing?.detached) throw protocolError();
    const buf = Buffer.isBuffer(packet)
      ? packet
      : Buffer.from(backing, packet.byteOffset, packet.byteLength);
    return new Reader(buf);
  } catch {
    throw protocolError();
  }
}

function readHeader(packet, expectedName, expectedMembers) {
  const r = asReader(packet);
  const members = r.u16();
  const cmd = r.u32();
  if (members !== expectedMembers || cmd !== opcodes[expectedName]) {
    throw protocolError();
  }
  return r;
}

function finish(r) {
  if (r.pos !== r.packet.length) throw protocolError();
}

function wrapOutput(bytes) {
  return typeof Buffer !== 'undefined'
    ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes;
}

function encodeStringBytes(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) throw invalidError();
  const utf8 = textEncoder.encode(value);
  const prefixLen = utf8.length < 65535 ? 2 : 6;
  const out = new Uint8Array(prefixLen + utf8.length);
  const view = new DataView(out.buffer);
  if (utf8.length < 65535) {
    view.setUint16(0, utf8.length, true);
    out.set(utf8, 2);
  } else {
    view.setUint16(0, 65535, true);
    view.setUint32(2, utf8.length, true);
    out.set(utf8, 6);
  }
  return out;
}

function buildMessage(name, memberFields) {
  let bodyLen = 0;
  for (const part of memberFields) bodyLen += part.byteLength;
  const out = new Uint8Array(6 + bodyLen);
  const view = new DataView(out.buffer);
  view.setUint16(0, memberFields.length + 1, true);
  view.setUint32(2, opcodes[name], true);
  let offset = 6;
  for (const part of memberFields) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return wrapOutput(out);
}

function encodeU32(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw invalidError();
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

// ClientLoginMessages.h/.cpp: LoginClientToken (3 fields + cmd = 4)
// addVariable order: token (AutoArray<unsigned char>), stationId (uint32), m_username (string)
export function parseLoginClientToken(packet) {
  const r = readHeader(packet, 'LoginClientToken', 4);
  const size = r.u32();
  if (!size || size > MAX_LOGIN_TOKEN_BYTES) throw protocolError();
  const rawToken = r.take(size);
  const token = new Uint8Array(size);
  token.set(rawToken);
  const stationId = r.u32();
  const username = r.text();
  finish(r);
  return {
    type: 'LoginClientToken',
    token,
    stationId,
    username,
  };
}

export function encodeLoginClientToken(input) {
  const { token, stationId = 0, username = '' } = requireObject(input);
  if (!(token instanceof Uint8Array) || !token.byteLength || token.byteLength > MAX_LOGIN_TOKEN_BYTES) {
    throw invalidError();
  }
  const tokenField = new Uint8Array(4 + token.byteLength);
  new DataView(tokenField.buffer).setUint32(0, token.byteLength, true);
  tokenField.set(token, 4);
  return buildMessage('LoginClientToken', [
    tokenField,
    encodeU32(stationId),
    encodeStringBytes(username),
  ]);
}

// ClientLoginMessages.h/.cpp: LoginIncorrectClientId (2 fields + cmd = 3)
// addVariable order: serverId (string), serverApplicationVersion (string)
export function parseLoginIncorrectClientId(packet) {
  const r = readHeader(packet, 'LoginIncorrectClientId', 3);
  const serverId = r.text();
  const serverApplicationVersion = r.text();
  finish(r);
  return {
    type: 'LoginIncorrectClientId',
    serverId,
    serverApplicationVersion,
  };
}

export function encodeLoginIncorrectClientId(input) {
  const { serverId = '', serverApplicationVersion = '' } = optionalObject(input);
  return buildMessage('LoginIncorrectClientId', [
    encodeStringBytes(serverId),
    encodeStringBytes(serverApplicationVersion),
  ]);
}

// GameNetwork.cpp:152-157 & GenericValueTypeMessage<std::string> (1 field + cmd = 2)
// addVariable order: value (string)
export function parseSetSessionKey(packet) {
  const r = readHeader(packet, 'SetSessionKey', 2);
  const sessionKey = r.text();
  finish(r);
  return {
    type: 'SetSessionKey',
    sessionKey,
  };
}

export function encodeSetSessionKey(input) {
  const sessionKey = typeof input === 'string' ? input : input?.sessionKey;
  return buildMessage('SetSessionKey', [encodeStringBytes(sessionKey)]);
}

const parsersByOpcode = new Map([
  [opcodes.LoginClientToken, parseLoginClientToken],
  [opcodes.LoginIncorrectClientId, parseLoginIncorrectClientId],
  [opcodes.SetSessionKey, parseSetSessionKey],
]);

// Parses wire login/session GameNetworkMessages only. Internal connection
// callbacks and unknown opcodes return undefined.
export function parseLoginSessionMessage(packet) {
  const r = asReader(packet);
  r.u16();
  const cmd = r.u32();
  const parser = parsersByOpcode.get(cmd);
  if (!parser) return undefined;
  return parser(r.packet);
}

function positiveIntOption(value, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError('SessionLifecycleModel maxHistory must be a positive integer');
  }
  return value;
}

// Pure state machine tracking login -> connection-server -> game transitions,
// error/close reasons, and redacted token/session-key state.
export class SessionLifecycleModel {
  #phase = 'disconnected';
  #loginConnected = false;
  #connectionServerConnected = false;
  #gameConnected = false;
  #token = null;
  #stationId = null;
  #username = null;
  #sessionKey = null;
  #lastError = null;
  #lastCloseReason = null;
  #history = [];
  #maxHistory;

  constructor(options) {
    const { maxHistory = 64 } = options && typeof options === 'object' ? options : {};
    this.#maxHistory = positiveIntOption(maxHistory, 64);
  }

  get maxHistory() { return this.#maxHistory; }

  #wipeToken() {
    if (this.#token) {
      this.#token.fill(0);
      this.#token = null;
    }
  }

  #record(eventName, fromPhase) {
    this.#history.push({ event: eventName, fromPhase, toPhase: this.#phase });
    while (this.#history.length > this.#maxHistory) this.#history.shift();
  }

  apply(event) {
    const type = typeof event === 'string' ? event : event?.type;
    if (typeof type !== 'string') return { applied: false };
    const fromPhase = this.#phase;

    switch (type) {
      case 'LoginConnectionOpened':
        this.#loginConnected = true;
        this.#lastError = null;
        this.#lastCloseReason = null;
        if (!this.#connectionServerConnected && !this.#gameConnected) {
          this.#phase = 'login_open';
        }
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };

      case 'LoginClientToken': {
        if (!(event.token instanceof Uint8Array) || !event.token.byteLength || event.token.byteLength > MAX_LOGIN_TOKEN_BYTES) {
          throw invalidError();
        }
        if (event.stationId !== undefined && (!Number.isInteger(event.stationId) || event.stationId < 0 || event.stationId > 0xffffffff)) {
          throw invalidError();
        }
        if (event.username !== undefined && typeof event.username !== 'string') {
          throw invalidError();
        }
        this.#wipeToken();
        this.#token = new Uint8Array(event.token.byteLength);
        this.#token.set(event.token);
        this.#stationId = event.stationId ?? 0;
        this.#username = event.username ?? '';
        this.#lastError = null;
        if (!this.#connectionServerConnected && !this.#gameConnected) {
          this.#phase = 'login_authenticated';
        }
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };
      }

      case 'LoginIncorrectClientId':
        this.#wipeToken();
        this.#lastError = {
          code: 'version',
          reason: 'LoginIncorrectClientId',
          serverId: typeof event.serverId === 'string' ? event.serverId : '',
          serverApplicationVersion: typeof event.serverApplicationVersion === 'string' ? event.serverApplicationVersion : '',
        };
        this.#lastCloseReason = 'LoginIncorrectClientId';
        this.#phase = 'login_rejected';
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };

      case 'LoginConnectionClosed':
        this.#loginConnected = false;
        this.#lastCloseReason = 'LoginConnectionClosed';
        if (!this.#connectionServerConnected && !this.#gameConnected) {
          if (this.#phase !== 'login_rejected') {
            this.#phase = this.#token ? 'login_authenticated' : 'closed';
          }
        }
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };

      case 'ConnectionServerConnectionOpened':
        this.#connectionServerConnected = true;
        this.#lastCloseReason = null;
        if (!this.#gameConnected) {
          this.#phase = 'connection_open';
        }
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };

      case 'ConnectionServerConnectionClosed':
        this.#connectionServerConnected = false;
        this.#gameConnected = false;
        this.#wipeToken();
        this.#lastCloseReason = 'ConnectionServerConnectionClosed';
        this.#phase = 'closed';
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };

      case 'GameConnectionClosed':
        this.#gameConnected = false;
        this.#lastCloseReason = 'GameConnectionClosed';
        this.#phase = this.#connectionServerConnected ? 'connection_open' : 'closed';
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };

      case 'SetSessionKey':
        if (typeof event.sessionKey !== 'string') throw invalidError();
        this.#sessionKey = event.sessionKey.length > 0 ? event.sessionKey : null;
        this.#record(type, fromPhase);
        return { applied: true, type, phase: this.#phase };

      default:
        return { applied: false };
    }
  }

  applyPacket(packet) {
    const msg = parseLoginSessionMessage(packet);
    if (!msg) return { applied: false };
    return this.apply(msg);
  }

  markGameConnected() {
    const fromPhase = this.#phase;
    this.#gameConnected = true;
    this.#phase = 'game_active';
    this.#record('GameConnected', fromPhase);
    return this.#phase;
  }

  // Single-use token handoff (matches LoginSnapshot.handoff posture).
  consumeToken() {
    if (!this.#token) return null;
    const out = new Uint8Array(this.#token.byteLength);
    out.set(this.#token);
    this.#wipeToken();
    return out;
  }

  isInternalSignal(name) {
    return internalSignalSet.has(name);
  }

  // Intentionally omits raw token bytes and raw session key value.
  getSnapshot() {
    return {
      phase: this.#phase,
      loginConnected: this.#loginConnected,
      connectionServerConnected: this.#connectionServerConnected,
      gameConnected: this.#gameConnected,
      hasToken: this.#token !== null,
      tokenLength: this.#token ? this.#token.byteLength : 0,
      stationId: this.#stationId,
      username: this.#username,
      hasSessionKey: this.#sessionKey !== null,
      lastError: this.#lastError ? { ...this.#lastError } : null,
      lastCloseReason: this.#lastCloseReason,
      history: this.#history.map((entry) => ({ ...entry })),
    };
  }

  clear() {
    this.#wipeToken();
    this.#sessionKey = null;
    this.#phase = 'disconnected';
    this.#loginConnected = false;
    this.#connectionServerConnected = false;
    this.#gameConnected = false;
    this.#stationId = null;
    this.#username = null;
    this.#lastError = null;
    this.#lastCloseReason = null;
    this.#history.length = 0;
  }
}

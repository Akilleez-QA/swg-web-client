// Live Login Session Lifecycle & Galaxy Heartbeat runtime.
// Wires real SWG binary codecs and state models from lib/parity/:
//   - login-session-messages.js (ALL 11 exports: WIRE_LOGIN_SESSION_MESSAGE_NAMES,
//     INTERNAL_SESSION_SIGNALS, LOGIN_SESSION_MESSAGE_NAMES, parseLoginClientToken,
//     encodeLoginClientToken, parseLoginIncorrectClientId, encodeLoginIncorrectClientId,
//     parseSetSessionKey, encodeSetSessionKey, parseLoginSessionMessage, SessionLifecycleModel)
//   - controller-wave7.js (CONTROLLER_WAVE7_CODES, parseDisconnect, encodeDisconnect)
//   - controller-messages.js (OBJ_CONTROLLER_MESSAGE_OPCODE, parseObjControllerMessage)
//   - login-central-messages.js (CLIENT_INACTIVITY_WIRE_NAME, parseClientInactivityMessage,
//     encodeClientInactivityMessage)
//   - core-world-messages.js (parseLogoutMessage, encodeLogoutMessage)
//   - galaxy-messages.js (parseGalaxyLoopTimesResponse)
//   - index.js (parseParityMessage, parseParityControllerPayload)
//
// Pure, zero-host-path, zero-DOM ESM (strict Uint8Array/DataView, zero Node globals).
import { opcode } from '../login.js';
import {
  WIRE_LOGIN_SESSION_MESSAGE_NAMES,
  INTERNAL_SESSION_SIGNALS,
  LOGIN_SESSION_MESSAGE_NAMES,
  parseLoginClientToken,
  encodeLoginClientToken,
  parseLoginIncorrectClientId,
  encodeLoginIncorrectClientId,
  parseSetSessionKey,
  encodeSetSessionKey,
  parseLoginSessionMessage,
  SessionLifecycleModel,
} from './login-session-messages.js';
import {
  CONTROLLER_WAVE7_CODES,
  parseDisconnect,
  encodeDisconnect,
} from './controller-wave7.js';
import {
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  parseObjControllerMessage,
} from './controller-messages.js';
import {
  CLIENT_INACTIVITY_WIRE_NAME,
  parseClientInactivityMessage,
  encodeClientInactivityMessage,
} from './login-central-messages.js';
import {
  parseLogoutMessage,
  encodeLogoutMessage,
} from './core-world-messages.js';
import { parseGalaxyLoopTimesResponse } from './galaxy-messages.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
} from './index.js';

export const SESSION_FSM_STATES = Object.freeze([
  'disconnected',
  'loginConnecting',
  'loginOpen',
  'clusterSelecting',
  'gameConnecting',
  'active',
  'loggingOut',
]);

export const DEFAULT_SESSION_LIFECYCLE_OPTS = Object.freeze({
  initialNowMs: 0,
  inactivityTimeoutMs: 15 * 60 * 1000,
  inactivityWarningMs: 2 * 60 * 1000,
  logoutDelayMs: 5000,
  maxHistory: 64,
  loopSampleWindow: 60,
  loopWarnMs: 100,
  loopCriticalMs: 250,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g;
const MAX_TEXT_FIELD = 256;

const WIRE_LOGIN_NAMES_SET = new Set(WIRE_LOGIN_SESSION_MESSAGE_NAMES);
const INTERNAL_SIGNAL_SET = new Set(INTERNAL_SESSION_SIGNALS);
const ALL_LOGIN_NAMES_SET = new Set(LOGIN_SESSION_MESSAGE_NAMES);

const CM_DISCONNECT_CODE = CONTROLLER_WAVE7_CODES.CM_disconnect;
const CLIENT_INACTIVITY_OPCODE = opcode(CLIENT_INACTIVITY_WIRE_NAME);
const LOGOUT_OPCODE = opcode('LogoutMessage');
const GALAXY_LOOP_TIMES_OPCODE = opcode('GalaxyLoopTimesResponse');

const LOGIN_PARSERS_BY_OPCODE = new Map([
  [opcode('LoginClientToken'), parseLoginClientToken],
  [opcode('LoginIncorrectClientId'), parseLoginIncorrectClientId],
  [opcode('SetSessionKey'), parseSetSessionKey],
]);

const CLUSTER_SELECT_TYPES = new Set([
  'ClusterSelecting',
  'LoginEnumCluster',
  'LoginClusterStatus',
  'LoginClusterStatusEx',
  'EnumerateCharacterId',
  'SelectCharacter',
]);

const GAME_ACTIVE_TYPES = new Set([
  'GameConnected',
  'CmdStartScene',
  'CmdSceneReady',
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || key.length === 0 || FORBIDDEN_KEYS.has(key);
}

function sanitizeText(value, maxLen = MAX_TEXT_FIELD) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(CONTROL_CHARS_RE, '');
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function isFiniteNonNeg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isPositiveInt(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function readEnvelope(bytes) {
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    memberCount: view.getUint16(0, true),
    cmd: view.getUint32(2, true),
  };
}

function redactToken(hasToken, tokenLength) {
  if (!hasToken || tokenLength <= 0) return '[NONE]';
  return `[REDACTED:${tokenLength}B]`;
}

function redactSessionKey(hasKey, keyLength) {
  if (!hasKey || keyLength <= 0) return '[NONE]';
  return `[REDACTED:${keyLength} chars]`;
}

function resolveOptionNumber(raw, fallback, { min = 0, allowZero = true, integer = false } = {}) {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  if (integer && !Number.isInteger(raw)) return fallback;
  if (allowZero ? raw < min : raw <= min) return fallback;
  return raw;
}

function classifyLoopStatus(frameMs, warnMs, criticalMs) {
  if (frameMs === null) return 'idle';
  if (frameMs >= criticalMs) return 'critical';
  if (frameMs >= warnMs) return 'warn';
  return 'ok';
}

// Encodes supported session lifecycle wire messages using canonical codecs.
export function encodeSessionPacket(msg) {
  if (!isPlainObject(msg) || isForbiddenKey(msg.type)) {
    throw new TypeError('Invalid session packet descriptor');
  }
  switch (msg.type) {
    case 'LoginClientToken':
      return encodeLoginClientToken(msg);
    case 'LoginIncorrectClientId':
      return encodeLoginIncorrectClientId(msg);
    case 'SetSessionKey':
      return encodeSetSessionKey(msg);
    case 'ClientInactivityMessage':
    case CLIENT_INACTIVITY_WIRE_NAME:
      return encodeClientInactivityMessage({ inactive: Boolean(msg.inactive) });
    case 'LogoutMessage':
      return encodeLogoutMessage();
    case 'CM_disconnect':
      return encodeDisconnect();
    default:
      throw new RangeError(`Unsupported session packet type: ${sanitizeText(msg.type, 64)}`);
  }
}

export function createSessionLifecycleRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs = resolveOptionNumber(
    options.initialNowMs,
    DEFAULT_SESSION_LIFECYCLE_OPTS.initialNowMs,
  );
  const inactivityTimeoutMs = resolveOptionNumber(
    options.inactivityTimeoutMs,
    DEFAULT_SESSION_LIFECYCLE_OPTS.inactivityTimeoutMs,
    { min: 0, allowZero: false },
  );
  const rawWarningMs = resolveOptionNumber(
    options.inactivityWarningMs,
    DEFAULT_SESSION_LIFECYCLE_OPTS.inactivityWarningMs,
  );
  const inactivityWarningMs = Math.min(rawWarningMs, inactivityTimeoutMs);
  const logoutDelayMs = resolveOptionNumber(
    options.logoutDelayMs,
    DEFAULT_SESSION_LIFECYCLE_OPTS.logoutDelayMs,
  );
  const maxHistory = resolveOptionNumber(
    options.maxHistory,
    DEFAULT_SESSION_LIFECYCLE_OPTS.maxHistory,
    { min: 1, integer: true },
  );
  const loopSampleWindow = resolveOptionNumber(
    options.loopSampleWindow,
    DEFAULT_SESSION_LIFECYCLE_OPTS.loopSampleWindow,
    { min: 1, integer: true },
  );
  const loopWarnMs = resolveOptionNumber(
    options.loopWarnMs,
    DEFAULT_SESSION_LIFECYCLE_OPTS.loopWarnMs,
    { min: 0, allowZero: false },
  );
  const loopCriticalMs = Math.max(
    loopWarnMs,
    resolveOptionNumber(
      options.loopCriticalMs,
      DEFAULT_SESSION_LIFECYCLE_OPTS.loopCriticalMs,
      { min: 0, allowZero: false },
    ),
  );

  const model = new SessionLifecycleModel({ maxHistory });
  const listeners = new Set();

  let nowMs = initialNowMs;
  let fsmState = 'disconnected';
  let preLogoutState = null;
  let logoutStartedAtMs = null;
  let logoutDeadlineMs = null;
  let lastActivityMs = initialNowMs;
  let serverReportedInactive = false;
  let inactivityTimedOut = false;
  let activityCount = 0;

  let sessionKeyLength = 0;
  let lastError = null;
  let clientIdMismatch = null;
  let lastCloseReason = null;
  let lastDisconnectAtMs = null;
  let disconnectCount = 0;

  let transitionLog = [];
  let loopSamples = [];
  let loopCurrentMs = null;
  let loopLastMs = null;
  let loopPeakMs = null;
  let loopSampleCount = 0;
  let loopUpdatedMs = null;

  let packetsApplied = 0;
  let packetsIgnored = 0;
  let packetsInvalid = 0;
  let messagesApplied = 0;
  let lastMessageType = null;

  function sampleClock(explicitNowMs) {
    if (explicitNowMs !== undefined) {
      if (isFiniteNonNeg(explicitNowMs)) {
        nowMs = Math.max(nowMs, explicitNowMs);
        return nowMs;
      }
      return null;
    }
    if (clockFn) {
      const candidate = clockFn();
      if (isFiniteNonNeg(candidate)) {
        nowMs = Math.max(nowMs, candidate);
      }
    }
    return nowMs;
  }

  function recordTransition(eventName, fromState, toState, reason = null) {
    transitionLog.push(Object.freeze({
      event: sanitizeText(eventName, 64),
      from: fromState,
      to: toState,
      atMs: nowMs,
      reason: reason === null ? null : sanitizeText(reason, MAX_TEXT_FIELD),
    }));
    while (transitionLog.length > maxHistory) {
      transitionLog.shift();
    }
  }

  function setState(nextState, eventName, reason = null) {
    const fromState = fsmState;
    fsmState = nextState;
    recordTransition(eventName, fromState, nextState, reason);
  }

  function wipeSecrets() {
    model.consumeToken();
    sessionKeyLength = 0;
  }

  function computeInactivity(atMs) {
    const isConnected = fsmState !== 'disconnected';
    const idleMs = isConnected ? Math.max(0, atMs - lastActivityMs) : 0;
    const remainingMs = isConnected ? Math.max(0, inactivityTimeoutMs - idleMs) : inactivityTimeoutMs;
    const fractionRemaining = inactivityTimeoutMs > 0
      ? Math.min(1, Math.max(0, remainingMs / inactivityTimeoutMs))
      : 0;
    const warningActive = serverReportedInactive || (isConnected && remainingMs <= inactivityWarningMs);
    const timedOut = inactivityTimedOut || (isConnected && idleMs >= inactivityTimeoutMs);
    return Object.freeze({
      timeoutMs: inactivityTimeoutMs,
      warningThresholdMs: inactivityWarningMs,
      lastActivityMs,
      idleMs,
      remainingMs,
      fractionRemaining,
      warningActive,
      serverReportedInactive,
      timedOut,
      activityCount,
    });
  }

  function computeLoopTimes() {
    let avgFrameMs = null;
    let maxFrameMs = null;
    let minFrameMs = null;
    if (loopSamples.length > 0) {
      let sum = 0;
      let max = -Infinity;
      let min = Infinity;
      for (let i = 0; i < loopSamples.length; i += 1) {
        const v = loopSamples[i];
        sum += v;
        if (v > max) max = v;
        if (v < min) min = v;
      }
      avgFrameMs = sum / loopSamples.length;
      maxFrameMs = max;
      minFrameMs = min;
    }
    return Object.freeze({
      currentFrameMs: loopCurrentMs,
      lastFrameMs: loopLastMs,
      avgFrameMs,
      maxFrameMs,
      minFrameMs,
      peakFrameMs: loopPeakMs,
      sampleCount: loopSampleCount,
      windowSize: loopSampleWindow,
      warnThresholdMs: loopWarnMs,
      criticalThresholdMs: loopCriticalMs,
      status: classifyLoopStatus(loopCurrentMs, loopWarnMs, loopCriticalMs),
      lastUpdatedMs: loopUpdatedMs,
    });
  }

  function buildSnapshot(atMs = nowMs) {
    const modelSnap = model.getSnapshot();
    const hasToken = Boolean(modelSnap.hasToken);
    const tokenLength = Number.isInteger(modelSnap.tokenLength) ? modelSnap.tokenLength : 0;
    const hasSessionKey = Boolean(modelSnap.hasSessionKey) && sessionKeyLength > 0;
    const safeSessionKeyLength = hasSessionKey ? sessionKeyLength : 0;
    const logoutRemainingMs = fsmState === 'loggingOut' && logoutDeadlineMs !== null
      ? Math.max(0, logoutDeadlineMs - atMs)
      : 0;

    return Object.freeze({
      state: fsmState,
      phase: modelSnap.phase,
      nowMs: atMs,
      connected: fsmState !== 'disconnected',
      loginConnected: Boolean(modelSnap.loginConnected),
      connectionServerConnected: Boolean(modelSnap.connectionServerConnected),
      gameConnected: Boolean(modelSnap.gameConnected),
      session: Object.freeze({
        hasToken,
        tokenLength,
        tokenDisplay: redactToken(hasToken, tokenLength),
        hasSessionKey,
        sessionKeyLength: safeSessionKeyLength,
        sessionKeyDisplay: redactSessionKey(hasSessionKey, safeSessionKeyLength),
        stationId: modelSnap.stationId,
        username: modelSnap.username === null ? null : sanitizeText(modelSnap.username, MAX_TEXT_FIELD),
      }),
      inactivity: computeInactivity(atMs),
      logout: Object.freeze({
        pending: fsmState === 'loggingOut',
        delayMs: logoutDelayMs,
        startedAtMs: logoutStartedAtMs,
        deadlineMs: logoutDeadlineMs,
        remainingMs: logoutRemainingMs,
      }),
      loopTimes: computeLoopTimes(),
      clientIdMismatch: clientIdMismatch ? Object.freeze({ ...clientIdMismatch }) : null,
      lastError: lastError ? Object.freeze({ ...lastError }) : null,
      lastCloseReason,
      lastDisconnectAtMs,
      disconnectCount,
      transitionLog: Object.freeze([...transitionLog]),
      supportedMessages: Object.freeze({
        wireLogin: WIRE_LOGIN_SESSION_MESSAGE_NAMES.length,
        internalSignals: INTERNAL_SESSION_SIGNALS.length,
        totalLoginNames: LOGIN_SESSION_MESSAGE_NAMES.length,
        cmDisconnectCode: CM_DISCONNECT_CODE,
        inactivityWireName: CLIENT_INACTIVITY_WIRE_NAME,
      }),
      stats: Object.freeze({
        packetsApplied,
        packetsIgnored,
        packetsInvalid,
        messagesApplied,
        lastMessageType,
      }),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot(nowMs);
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function finalizeDisconnect(reason = 'disconnected', eventName = 'Disconnect') {
    const safeReason = sanitizeText(reason || 'disconnected', MAX_TEXT_FIELD) || 'disconnected';
    wipeSecrets();
    model.clear();
    preLogoutState = null;
    logoutStartedAtMs = null;
    logoutDeadlineMs = null;
    serverReportedInactive = false;
    lastCloseReason = safeReason;
    lastDisconnectAtMs = nowMs;
    disconnectCount += 1;
    setState('disconnected', eventName, safeReason);
    return safeReason;
  }

  function recordLoopSample(currentMs, lastMs) {
    if (!isFiniteNonNeg(currentMs) || !isFiniteNonNeg(lastMs)) {
      return { applied: false, reason: 'non_finite_loop_time' };
    }
    loopCurrentMs = currentMs;
    loopLastMs = lastMs;
    loopSampleCount += 1;
    loopUpdatedMs = nowMs;
    if (loopPeakMs === null || currentMs > loopPeakMs) {
      loopPeakMs = currentMs;
    }
    loopSamples.push(currentMs);
    while (loopSamples.length > loopSampleWindow) {
      loopSamples.shift();
    }
    messagesApplied += 1;
    lastMessageType = 'GalaxyLoopTimesResponse';
    notify();
    return { applied: true, type: 'GalaxyLoopTimesResponse', state: fsmState };
  }

  function applyMessage(msg) {
    sampleClock();
    const isStr = typeof msg === 'string';
    const rawType = isStr ? msg : (isPlainObject(msg) ? msg.type : null);
    if (isForbiddenKey(rawType)) {
      return { applied: false, reason: 'invalid_or_forbidden_type' };
    }
    const type = rawType;

    // 1. Custom / internal connecting transition.
    if (type === 'LoginConnecting') {
      lastError = null;
      clientIdMismatch = null;
      lastCloseReason = null;
      inactivityTimedOut = false;
      lastActivityMs = nowMs;
      setState('loginConnecting', type);
      messagesApplied += 1;
      lastMessageType = type;
      notify();
      return { applied: true, type, state: fsmState };
    }

    // 2. Internal signals from login-session-messages.js
    if (INTERNAL_SIGNAL_SET.has(type) && ALL_LOGIN_NAMES_SET.has(type)) {
      const modelRes = model.apply(isStr ? type : msg);
      if (!modelRes.applied) {
        return { applied: false, reason: 'model_rejected' };
      }
      if (type === 'LoginConnectionOpened') {
        lastError = null;
        clientIdMismatch = null;
        lastCloseReason = null;
        inactivityTimedOut = false;
        lastActivityMs = nowMs;
        if (fsmState === 'disconnected' || fsmState === 'loginConnecting' || fsmState === 'loginOpen') {
          setState('loginOpen', type);
        }
      } else if (type === 'ConnectionServerConnectionOpened') {
        lastCloseReason = null;
        inactivityTimedOut = false;
        lastActivityMs = nowMs;
        if (fsmState !== 'active') {
          setState('gameConnecting', type);
        }
      } else if (type === 'LoginConnectionClosed') {
        lastCloseReason = 'LoginConnectionClosed';
        if (fsmState === 'loginConnecting' || fsmState === 'loginOpen') {
          finalizeDisconnect('LoginConnectionClosed', type);
        } else {
          recordTransition(type, fsmState, fsmState, 'LoginConnectionClosed');
        }
      } else if (type === 'ConnectionServerConnectionClosed') {
        finalizeDisconnect('ConnectionServerConnectionClosed', type);
      } else if (type === 'GameConnectionClosed') {
        finalizeDisconnect('GameConnectionClosed', type);
      }
      messagesApplied += 1;
      lastMessageType = type;
      notify();
      return { applied: true, type, state: fsmState };
    }

    // 3. Wire login/session messages (LoginClientToken, LoginIncorrectClientId, SetSessionKey).
    if (WIRE_LOGIN_NAMES_SET.has(type)) {
      if (!isPlainObject(msg)) {
        return { applied: false, reason: 'invalid_payload' };
      }
      if (type === 'LoginClientToken') {
        let modelRes;
        try {
          modelRes = model.apply(msg);
        } catch {
          return { applied: false, reason: 'invalid_token' };
        }
        if (!modelRes.applied) return { applied: false, reason: 'model_rejected' };
        lastError = null;
        clientIdMismatch = null;
        inactivityTimedOut = false;
        lastActivityMs = nowMs;
        if (fsmState === 'disconnected' || fsmState === 'loginConnecting') {
          setState('loginOpen', type);
        } else {
          recordTransition(type, fsmState, fsmState, 'token_updated');
        }
        messagesApplied += 1;
        lastMessageType = type;
        notify();
        return { applied: true, type, state: fsmState };
      }
      if (type === 'LoginIncorrectClientId') {
        const serverId = sanitizeText(msg.serverId ?? '', MAX_TEXT_FIELD);
        const serverApplicationVersion = sanitizeText(msg.serverApplicationVersion ?? '', MAX_TEXT_FIELD);
        model.apply({
          type,
          serverId,
          serverApplicationVersion,
        });
        clientIdMismatch = {
          code: 'client_id_mismatch',
          reason: 'LoginIncorrectClientId',
          serverId,
          serverApplicationVersion,
          atMs: nowMs,
        };
        lastError = {
          code: 'client_id_mismatch',
          reason: 'LoginIncorrectClientId',
          serverId,
          serverApplicationVersion,
        };
        finalizeDisconnect('LoginIncorrectClientId', type);
        messagesApplied += 1;
        lastMessageType = type;
        notify();
        return { applied: true, type, state: fsmState };
      }
      if (type === 'SetSessionKey') {
        if (typeof msg.sessionKey !== 'string') {
          return { applied: false, reason: 'invalid_session_key' };
        }
        const modelRes = model.apply({ type, sessionKey: msg.sessionKey });
        if (!modelRes.applied) return { applied: false, reason: 'model_rejected' };
        sessionKeyLength = msg.sessionKey.length;
        recordTransition(type, fsmState, fsmState, sessionKeyLength > 0 ? 'key_set' : 'key_cleared');
        messagesApplied += 1;
        lastMessageType = type;
        notify();
        return { applied: true, type, state: fsmState };
      }
    }

    // 4. Cluster selection & game scene readiness.
    if (CLUSTER_SELECT_TYPES.has(type)) {
      lastActivityMs = nowMs;
      if (fsmState === 'disconnected' || fsmState === 'loginConnecting' || fsmState === 'loginOpen') {
        setState('clusterSelecting', type);
      } else {
        recordTransition(type, fsmState, fsmState);
      }
      messagesApplied += 1;
      lastMessageType = type;
      notify();
      return { applied: true, type, state: fsmState };
    }

    if (type === 'GameConnecting') {
      lastActivityMs = nowMs;
      if (fsmState !== 'active') {
        setState('gameConnecting', type);
      }
      messagesApplied += 1;
      lastMessageType = type;
      notify();
      return { applied: true, type, state: fsmState };
    }

    if (GAME_ACTIVE_TYPES.has(type)) {
      model.markGameConnected();
      preLogoutState = null;
      logoutStartedAtMs = null;
      logoutDeadlineMs = null;
      inactivityTimedOut = false;
      serverReportedInactive = false;
      lastActivityMs = nowMs;
      setState('active', type);
      messagesApplied += 1;
      lastMessageType = type;
      notify();
      return { applied: true, type, state: fsmState };
    }

    // 5. ClientInactivityMessage (obfuscated wire name or alias).
    if (type === CLIENT_INACTIVITY_WIRE_NAME || type === 'ClientInactivityMessage') {
      if (!isPlainObject(msg) || typeof msg.inactive !== 'boolean') {
        return { applied: false, reason: 'invalid_inactivity_flag' };
      }
      serverReportedInactive = msg.inactive;
      if (!msg.inactive) {
        lastActivityMs = nowMs;
        inactivityTimedOut = false;
        activityCount += 1;
      }
      recordTransition('ClientInactivityMessage', fsmState, fsmState, msg.inactive ? 'inactive' : 'active');
      messagesApplied += 1;
      lastMessageType = 'ClientInactivityMessage';
      notify();
      return { applied: true, type: 'ClientInactivityMessage', inactive: msg.inactive, state: fsmState };
    }

    // 6. LogoutMessage.
    if (type === 'LogoutMessage') {
      if (fsmState === 'disconnected') {
        recordTransition(type, fsmState, fsmState, 'ignored_disconnected');
        return { applied: false, reason: 'already_disconnected', state: fsmState };
      }
      if (fsmState === 'loggingOut') {
        finalizeDisconnect('LogoutMessage', type);
      } else {
        preLogoutState = fsmState;
        logoutStartedAtMs = nowMs;
        logoutDeadlineMs = nowMs + logoutDelayMs;
        setState('loggingOut', type, 'logout_requested');
      }
      messagesApplied += 1;
      lastMessageType = type;
      notify();
      return { applied: true, type, state: fsmState };
    }

    // 7. CM_disconnect (517).
    if (type === 'CM_disconnect' || (isPlainObject(msg) && msg.code === CM_DISCONNECT_CODE)) {
      finalizeDisconnect('CM_disconnect', 'CM_disconnect');
      messagesApplied += 1;
      lastMessageType = 'CM_disconnect';
      notify();
      return { applied: true, type: 'CM_disconnect', code: CM_DISCONNECT_CODE, state: fsmState };
    }

    // 8. GalaxyLoopTimesResponse heartbeat telemetry.
    if (type === 'GalaxyLoopTimesResponse') {
      if (!isPlainObject(msg)) {
        return { applied: false, reason: 'invalid_loop_payload' };
      }
      return recordLoopSample(msg.currentFrameMilliseconds, msg.lastFrameMilliseconds);
    }

    return { applied: false, reason: 'unhandled_type' };
  }

  function applyPacket(bytes) {
    sampleClock();
    if (!isByteView(bytes)) {
      packetsInvalid += 1;
      return { applied: false, invalid: true, reason: 'invalid_bytes' };
    }
    const env = readEnvelope(bytes);
    if (!env) {
      packetsInvalid += 1;
      return { applied: false, invalid: true, reason: 'truncated' };
    }

    let parsed;
    try {
      // Explicit login-session codec dispatch (all 3 wire decoders wired directly).
      const loginParser = LOGIN_PARSERS_BY_OPCODE.get(env.cmd);
      if (loginParser) {
        parsed = loginParser(bytes);
      } else if (env.cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        const ctrl = parseObjControllerMessage(bytes);
        if (ctrl.code !== CM_DISCONNECT_CODE) {
          packetsIgnored += 1;
          return { applied: false, ignored: true, code: ctrl.code };
        }
        // Strictly validate CM_disconnect (517) via controller-wave7 and unified index dispatcher.
        parseDisconnect(ctrl.rawPayload);
        const canonical = parseParityControllerPayload(CM_DISCONNECT_CODE, ctrl.rawPayload);
        if (!canonical) {
          packetsInvalid += 1;
          return { applied: false, invalid: true, reason: 'controller_decode_failed' };
        }
        parsed = { type: 'CM_disconnect', code: CM_DISCONNECT_CODE, target: ctrl.target };
      } else if (env.cmd === CLIENT_INACTIVITY_OPCODE) {
        parsed = parseClientInactivityMessage(bytes);
      } else if (env.cmd === LOGOUT_OPCODE) {
        parsed = parseLogoutMessage(bytes);
      } else if (env.cmd === GALAXY_LOOP_TIMES_OPCODE) {
        parsed = parseGalaxyLoopTimesResponse(bytes);
      } else {
        parsed = parseLoginSessionMessage(bytes) ?? parseParityMessage(bytes);
      }
    } catch {
      packetsInvalid += 1;
      return { applied: false, invalid: true, reason: 'protocol' };
    }

    if (!parsed) {
      packetsIgnored += 1;
      return { applied: false, ignored: true, opcode: env.cmd };
    }

    try {
      const res = applyMessage(parsed);
      if (res.applied) {
        packetsApplied += 1;
      } else {
        packetsIgnored += 1;
      }
      return res;
    } finally {
      // Zero temporary decoded secret token bytes so no copy lingers in memory.
      if (parsed.type === 'LoginClientToken' && parsed.token instanceof Uint8Array) {
        parsed.token.fill(0);
      }
    }
  }

  function tick(nextNowMs) {
    if (!isFiniteNonNeg(nextNowMs)) {
      return { ticked: false, reason: 'non_finite_time', state: fsmState };
    }
    nowMs = Math.max(nowMs, nextNowMs);
    let transitioned = false;

    if (fsmState === 'loggingOut' && logoutDeadlineMs !== null && nowMs >= logoutDeadlineMs) {
      finalizeDisconnect('LogoutComplete', 'LogoutTimerExpired');
      transitioned = true;
    } else if (fsmState !== 'disconnected' && nowMs - lastActivityMs >= inactivityTimeoutMs) {
      inactivityTimedOut = true;
      finalizeDisconnect('InactivityTimeout', 'InactivityTimeout');
      transitioned = true;
    }

    const snap = buildSnapshot(nowMs);
    if (transitioned || snap.inactivity.warningActive || snap.logout.pending) {
      notify();
    }
    return {
      ticked: true,
      transitioned,
      state: fsmState,
      nowMs,
      warningActive: snap.inactivity.warningActive,
      remainingMs: snap.inactivity.remainingMs,
    };
  }

  function recordActivity(explicitNowMs) {
    if (explicitNowMs !== undefined && !isFiniteNonNeg(explicitNowMs)) {
      return { ok: false, reason: 'non_finite_time' };
    }
    sampleClock(explicitNowMs);
    lastActivityMs = nowMs;
    serverReportedInactive = false;
    inactivityTimedOut = false;
    activityCount += 1;
    notify();
    return { ok: true, lastActivityMs, remainingMs: inactivityTimeoutMs };
  }

  function requestLogout() {
    sampleClock();
    if (fsmState === 'disconnected') {
      return { ok: false, reason: 'already_disconnected', state: fsmState };
    }
    if (fsmState === 'loggingOut') {
      return { ok: true, state: fsmState, logoutDeadlineMs };
    }
    preLogoutState = fsmState;
    logoutStartedAtMs = nowMs;
    logoutDeadlineMs = nowMs + logoutDelayMs;
    setState('loggingOut', 'RequestLogout', 'user_requested');
    notify();
    return { ok: true, state: fsmState, logoutDeadlineMs };
  }

  function cancelLogout() {
    sampleClock();
    if (fsmState !== 'loggingOut') {
      return { ok: false, reason: 'not_logging_out', state: fsmState };
    }
    const target = preLogoutState && preLogoutState !== 'disconnected' ? preLogoutState : 'active';
    preLogoutState = null;
    logoutStartedAtMs = null;
    logoutDeadlineMs = null;
    setState(target, 'CancelLogout', 'user_cancelled');
    notify();
    return { ok: true, state: fsmState };
  }

  function markDisconnected(reason = 'manual_disconnect') {
    sampleClock();
    const safeReason = finalizeDisconnect(reason, 'MarkDisconnected');
    notify();
    return { ok: true, state: fsmState, reason: safeReason };
  }

  function getSnapshot(explicitNowMs) {
    if (explicitNowMs !== undefined && isFiniteNonNeg(explicitNowMs)) {
      return buildSnapshot(Math.max(nowMs, explicitNowMs));
    }
    return buildSnapshot(sampleClock() ?? nowMs);
  }

  const maxSubscribers = 64;

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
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
    wipeSecrets();
    model.clear();
    nowMs = initialNowMs;
    fsmState = 'disconnected';
    preLogoutState = null;
    logoutStartedAtMs = null;
    logoutDeadlineMs = null;
    lastActivityMs = initialNowMs;
    serverReportedInactive = false;
    inactivityTimedOut = false;
    activityCount = 0;
    lastError = null;
    clientIdMismatch = null;
    lastCloseReason = null;
    lastDisconnectAtMs = null;
    disconnectCount = 0;
    transitionLog = [];
    loopSamples = [];
    loopCurrentMs = null;
    loopLastMs = null;
    loopPeakMs = null;
    loopSampleCount = 0;
    loopUpdatedMs = null;
    packetsApplied = 0;
    packetsIgnored = 0;
    packetsInvalid = 0;
    messagesApplied = 0;
    lastMessageType = null;
    notify();
  }

  // Validate positive integer configuration invariant used by callers inspecting metadata.
  if (!isPositiveInt(maxHistory) || !isPositiveInt(loopSampleWindow)) {
    throw new RangeError('Invalid session lifecycle window configuration');
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    tick,
    recordActivity,
    requestLogout,
    cancelLogout,
    markDisconnected,
    getSnapshot,
    subscribe,
    reset,
  });
}

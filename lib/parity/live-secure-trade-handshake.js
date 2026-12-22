// Live Secure Trade Handshake runtime — closes CM_secureTrade (277) + trade-messages.js wire flow.
// Pure, zero-host-path ESM (zero Node built-ins, Uint8Array/DataView only, zero DOM globals).
// Reuses existing lib/parity/ canonical modules:
//   - lib/parity/controller-wave2.js   (CONTROLLER_WAVE2_CODES.CM_secureTrade = 277, parseSecureTrade)
//   - lib/parity/controller-messages.js (OBJ_CONTROLLER_MESSAGE_OPCODE)
//   - lib/parity/trade-messages.js     (TRADE_MESSAGE_NAMES, TRADE_OPCODES, parseTradeMessage, INT32_MAX)
//   - lib/parity/ui-mediators.js       (SAFE_KEY_RE)
//   - lib/parity/index.js              (parseParityControllerPayload, parseParityMessage, getParityControllerOwner)

import {
  CONTROLLER_WAVE2_CODES,
  parseSecureTrade,
} from './controller-wave2.js';
import { OBJ_CONTROLLER_MESSAGE_OPCODE } from './controller-messages.js';
import {
  TRADE_MESSAGE_NAMES,
  TRADE_OPCODES,
  parseTradeMessage,
  INT32_MAX,
} from './trade-messages.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import {
  getParityControllerOwner,
  parseParityControllerPayload,
  parseParityMessage,
} from './index.js';

export { TRADE_MESSAGE_NAMES, TRADE_OPCODES, CONTROLLER_WAVE2_CODES, SAFE_KEY_RE, INT32_MAX };

export const SECURE_TRADE_CM_CODE = CONTROLLER_WAVE2_CODES.CM_secureTrade;

// Ground truth: MessageQueueSecureTrade.h enum TradeMessageId (0..6).
export const SECURE_TRADE_MESSAGE_IDS = Object.freeze({
  TMI_RequestTrade: 0,
  TMI_TradeRequested: 1,
  TMI_AcceptTrade: 2,
  TMI_DeniedTrade: 3,
  TMI_DeniedPlayerBusy: 4,
  TMI_DeniedPlayerUnreachable: 5,
  TMI_RequestTradeReversed: 6,
});

export const SECURE_TRADE_MESSAGE_NAMES_BY_ID = Object.freeze(
  Object.fromEntries(
    Object.entries(SECURE_TRADE_MESSAGE_IDS).map(([name, id]) => [id, name]),
  ),
);

export const SECURE_TRADE_PHASES = Object.freeze([
  'idle',
  'requesting',
  'incoming_request',
  'negotiating',
  'verifying',
  'completed',
  'aborted',
  'denied',
  'timed_out',
]);

export const SECURE_TRADE_WIRE_TYPES = Object.freeze([
  'BeginTradeMessage',
  'AddItemMessage',
  'AddItemFailedMessage',
  'RemoveItemMessage',
  'GiveMoneyMessage',
  'AcceptTransactionMessage',
  'UnAcceptTransactionMessage',
  'BeginVerificationMessage',
  'VerifyTradeMessage',
  'TradeCompleteMessage',
  'AbortTradeMessage',
  'DenyTradeMessage',
]);

export const SECURE_TRADE_LIMITS = Object.freeze({
  maxItems: 1024,
  maxCredits: INT32_MAX,
  minTimeoutMs: 1_000,
  defaultTimeoutMs: 60_000,
  maxTimeoutMs: 600_000,
  maxAuditLog: 128,
  maxSubscribers: 64,
  maxLabelChars: 96,
  maxReasonChars: 120,
  maxTemplateChars: 128,
  maxDepth: 6,
});

const ACTIVE_PHASES = new Set(['requesting', 'incoming_request', 'negotiating', 'verifying']);
const HANDSHAKE_PHASES = new Set(['requesting', 'incoming_request']);
const OFFER_PHASES = new Set(['negotiating', 'verifying']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const NETWORK_ID_RE = /^(?:0|-?[1-9]\d{0,18})$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const OBJ_CONTROLLER_HEADER_BYTES = 26;
const CM_SECURE_TRADE_PAYLOAD_BYTES = 20;

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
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

function hasForbiddenOwnKey(value, depth = 0) {
  if (value === null || typeof value !== 'object') return false;
  if (depth > SECURE_TRADE_LIMITS.maxDepth) return true;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i += 1) {
    const key = names[i];
    if (FORBIDDEN_KEYS.has(key)) return true;
    const child = value[key];
    if (child && typeof child === 'object') {
      if (hasForbiddenOwnKey(child, depth + 1)) return true;
    }
  }
  return false;
}

function sanitizeText(input, maxLen = SECURE_TRADE_LIMITS.maxLabelChars) {
  if (typeof input !== 'string') {
    if (typeof input === 'number' || typeof input === 'bigint' || typeof input === 'boolean') {
      return sanitizeText(String(input), maxLen);
    }
    return '';
  }
  const clean = input
    .toWellFormed()
    .replace(CONTROL_AND_BIDI_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

function normalizeNetworkId(value, { allowZero = false } = {}) {
  let n;
  if (typeof value === 'bigint') {
    n = value;
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) return null;
    n = BigInt(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!NETWORK_ID_RE.test(trimmed)) return null;
    n = BigInt(trimmed);
  } else {
    return null;
  }
  if (n < INT64_MIN || n > INT64_MAX) return null;
  if (!allowZero && n <= 0n) return null;
  return n.toString();
}

function normalizeCredits(value, maxCredits) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (value < 0 || value > maxCredits || value > INT32_MAX) return null;
  return value;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function defaultClock() {
  return 0;
}

function normalizeItem(rawItem, fallbackSeq) {
  if (typeof rawItem === 'string' || typeof rawItem === 'number' || typeof rawItem === 'bigint') {
    const id = normalizeNetworkId(rawItem);
    if (!id) return { ok: false, error: 'invalidItemId' };
    return {
      ok: true,
      item: Object.freeze({
        id,
        name: `Item #${id}`,
        template: '',
        quantity: 1,
        slot: `slot-${fallbackSeq}`,
      }),
    };
  }
  if (!isPlainObject(rawItem)) {
    return { ok: false, error: 'invalidItem' };
  }
  if (hasForbiddenOwnKey(rawItem)) {
    return { ok: false, error: 'forbiddenKey' };
  }
  const rawId = rawItem.id !== undefined ? rawItem.id : rawItem.itemId;
  const id = normalizeNetworkId(rawId);
  if (!id) return { ok: false, error: 'invalidItemId' };

  let quantity = 1;
  if (rawItem.quantity !== undefined) {
    if (
      typeof rawItem.quantity !== 'number' ||
      !Number.isFinite(rawItem.quantity) ||
      !Number.isInteger(rawItem.quantity) ||
      rawItem.quantity < 1 ||
      rawItem.quantity > INT32_MAX
    ) {
      return { ok: false, error: 'invalidQuantity' };
    }
    quantity = rawItem.quantity;
  }

  const labelCandidate = rawItem.name ?? rawItem.label ?? '';
  const name = sanitizeText(labelCandidate, SECURE_TRADE_LIMITS.maxLabelChars) || `Item #${id}`;
  const template = sanitizeText(rawItem.template ?? '', SECURE_TRADE_LIMITS.maxTemplateChars);
  const rawSlot = typeof rawItem.slot === 'string' && SAFE_KEY_RE.test(rawItem.slot) && !FORBIDDEN_KEYS.has(rawItem.slot)
    ? rawItem.slot
    : `slot-${fallbackSeq}`;

  return {
    ok: true,
    item: Object.freeze({
      id,
      name,
      template,
      quantity,
      slot: rawSlot,
    }),
  };
}

function buildSecureTradeCommand(tradeMessageId, initiator, recipient) {
  return Object.freeze({
    code: SECURE_TRADE_CM_CODE,
    type: 'CM_secureTrade',
    owner: getParityControllerOwner(SECURE_TRADE_CM_CODE),
    tradeMessageId,
    tradeMessageName: SECURE_TRADE_MESSAGE_NAMES_BY_ID[tradeMessageId] ?? null,
    initiator,
    recipient,
  });
}

export function createSecureTradeHandshakeRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const selfId = normalizeNetworkId(options.selfId ?? '100001') ?? '100001';
  const maxItems = clampInt(options.maxItems, SECURE_TRADE_LIMITS.maxItems, 1, 4096);
  const maxCredits = clampInt(options.maxCredits, SECURE_TRADE_LIMITS.maxCredits, 0, INT32_MAX);
  const timeoutMs = clampInt(
    options.timeoutMs,
    SECURE_TRADE_LIMITS.defaultTimeoutMs,
    SECURE_TRADE_LIMITS.minTimeoutMs,
    SECURE_TRADE_LIMITS.maxTimeoutMs,
  );
  const maxAuditLog = clampInt(options.maxAuditLog, SECURE_TRADE_LIMITS.maxAuditLog, 8, 512);
  const maxSubscribers = clampInt(
    options.maxSubscribers,
    SECURE_TRADE_LIMITS.maxSubscribers,
    1,
    256,
  );
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs =
    typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? Math.trunc(options.nowMs)
      : clockFn
        ? Math.trunc(clockFn())
        : 0;

  let currentNowMs = initialNowMs;
  let version = 0;
  let nextRequestSeq = 1;
  let nextItemSeq = 1;
  let nextAuditSeq = 1;

  let phase = 'idle';
  let requestId = null;
  let partnerId = null;
  let initiatorId = null;
  let recipientId = null;
  let selfItems = [];
  let partnerItems = [];
  let selfCredits = 0;
  let partnerCredits = 0;
  let selfAccepted = false;
  let partnerAccepted = false;
  let selfVerified = false;
  let partnerVerified = false;
  let offerRevision = 0;
  let verifiedOfferRevision = null;
  let antiScamInvalidations = 0;
  let lastInvalidationReason = null;
  let startedAtMs = null;
  let expiresAtMs = null;
  let endedAtMs = null;
  let endReason = null;
  let completedReceipt = null;
  let lastTradeMessageId = null;
  let auditLog = [];

  const subscribers = new Set();

  function readNow(overrideNowMs) {
    if (overrideNowMs !== undefined) {
      if (typeof overrideNowMs === 'number' && Number.isFinite(overrideNowMs)) {
        return Math.trunc(overrideNowMs);
      }
      return currentNowMs;
    }
    if (clockFn) {
      const val = clockFn();
      if (typeof val === 'number' && Number.isFinite(val)) {
        const nextNow = Math.trunc(val);
        if (nextNow > currentNowMs) currentNowMs = nextNow;
      }
    }
    return currentNowMs;
  }

  function advanceClock(overrideNowMs) {
    if (overrideNowMs !== undefined) {
      if (typeof overrideNowMs === 'number' && Number.isFinite(overrideNowMs)) {
        const nextNow = Math.trunc(overrideNowMs);
        if (nextNow > currentNowMs) currentNowMs = nextNow;
      }
      return currentNowMs;
    }
    return readNow();
  }

  function pushAudit(event, message, meta = null, nowMs = currentNowMs) {
    const safeEvent =
      typeof event === 'string' && SAFE_KEY_RE.test(event) && !FORBIDDEN_KEYS.has(event)
        ? event
        : 'event';
    const entry = {
      seq: nextAuditSeq,
      atMs: nowMs,
      event: safeEvent,
      phase,
      message: sanitizeText(message, SECURE_TRADE_LIMITS.maxReasonChars),
      meta: meta && isPlainObject(meta) && !hasForbiddenOwnKey(meta) ? { ...meta } : null,
    };
    nextAuditSeq += 1;
    auditLog.push(entry);
    if (auditLog.length > maxAuditLog) {
      auditLog = auditLog.slice(auditLog.length - maxAuditLog);
    }
    return entry;
  }

  function clearOffers() {
    selfItems = [];
    partnerItems = [];
    selfCredits = 0;
    partnerCredits = 0;
    selfAccepted = false;
    partnerAccepted = false;
    selfVerified = false;
    partnerVerified = false;
    offerRevision = 0;
    verifiedOfferRevision = null;
  }

  function invalidateAcceptance(reason, nowMs = currentNowMs) {
    const hadApproval = selfAccepted || partnerAccepted || selfVerified || partnerVerified;
    const wasVerifying = phase === 'verifying';
    selfAccepted = false;
    partnerAccepted = false;
    selfVerified = false;
    partnerVerified = false;
    verifiedOfferRevision = null;
    if (wasVerifying) {
      phase = 'negotiating';
    }
    if (hadApproval || wasVerifying) {
      antiScamInvalidations += 1;
      lastInvalidationReason = sanitizeText(reason, SECURE_TRADE_LIMITS.maxReasonChars);
      pushAudit(
        'anti_scam_reset',
        wasVerifying
          ? `Verification reset to negotiating: ${lastInvalidationReason}`
          : `Mutual acceptance cleared: ${lastInvalidationReason}`,
        { wasVerifying, offerRevision },
        nowMs,
      );
      return true;
    }
    return false;
  }

  function makeRequestId(seq) {
    return `trade-${seq}`;
  }

  function computeRemainingMs(nowMs) {
    if (!ACTIVE_PHASES.has(phase) || expiresAtMs === null) return 0;
    const diff = expiresAtMs - nowMs;
    return diff > 0 ? diff : 0;
  }

  function buildSnapshot(overrideNowMs) {
    const effectiveNow = readNow(overrideNowMs);
    const remainingMs = computeRemainingMs(effectiveNow);
    const isExpired = ACTIVE_PHASES.has(phase) && expiresAtMs !== null && effectiveNow >= expiresAtMs;
    return deepFreeze({
      version,
      nowMs: effectiveNow,
      phase,
      active: ACTIVE_PHASES.has(phase),
      selfId,
      partnerId,
      initiatorId,
      recipientId,
      requestId,
      selfItems: selfItems.map((it) => ({ ...it })),
      partnerItems: partnerItems.map((it) => ({ ...it })),
      selfCredits,
      partnerCredits,
      selfAccepted,
      partnerAccepted,
      bothAccepted: selfAccepted && partnerAccepted,
      selfVerified,
      partnerVerified,
      bothVerified: selfVerified && partnerVerified,
      offerRevision,
      verifiedOfferRevision,
      verificationStale:
        phase === 'verifying' && verifiedOfferRevision !== null && offerRevision !== verifiedOfferRevision,
      antiScamInvalidations,
      lastInvalidationReason,
      startedAtMs,
      expiresAtMs,
      endedAtMs,
      remainingMs,
      isExpired,
      timeoutMs,
      maxCredits,
      maxItems,
      endReason,
      lastTradeMessageId,
      controllerOwner: getParityControllerOwner(SECURE_TRADE_CM_CODE),
      completedReceipt: completedReceipt
        ? {
            ...completedReceipt,
            selfItems: completedReceipt.selfItems.map((it) => ({ ...it })),
            partnerItems: completedReceipt.partnerItems.map((it) => ({ ...it })),
          }
        : null,
      auditLog: auditLog.map((e) => ({
        ...e,
        meta: e.meta ? { ...e.meta } : null,
      })),
    });
  }

  function emit(nowMs) {
    version += 1;
    const snapshot = buildSnapshot(nowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snapshot);
      } catch {
        // Isolate subscriber faults from runtime state.
      }
    }
    return snapshot;
  }

  function fail(error, extra = null) {
    return deepFreeze({
      ok: false,
      error,
      ...(extra && isPlainObject(extra) ? extra : {}),
      snapshot: buildSnapshot(),
    });
  }

  function applySecureTradeControllerMessage(msg, nowMs) {
    const rawTmi = msg.tradeMessageId;
    if (
      typeof rawTmi !== 'number' ||
      !Number.isInteger(rawTmi) ||
      rawTmi < 0 ||
      rawTmi >= 7
    ) {
      return deepFreeze({ applied: false, error: 'invalidTradeMessageId', snapshot: buildSnapshot(nowMs) });
    }
    const initiator = normalizeNetworkId(msg.initiator);
    const recipient = normalizeNetworkId(msg.recipient);
    if (!initiator || !recipient) {
      return deepFreeze({ applied: false, error: 'invalidNetworkId', snapshot: buildSnapshot(nowMs) });
    }
    if (initiator === recipient) {
      return deepFreeze({ applied: false, error: 'selfTrade', snapshot: buildSnapshot(nowMs) });
    }
    if (initiator !== selfId && recipient !== selfId) {
      return deepFreeze({ applied: false, error: 'notParticipant', snapshot: buildSnapshot(nowMs) });
    }

    lastTradeMessageId = rawTmi;
    const tmiName = SECURE_TRADE_MESSAGE_NAMES_BY_ID[rawTmi];
    const otherId = initiator === selfId ? recipient : recipient === selfId ? initiator : initiator;

    switch (rawTmi) {
      case SECURE_TRADE_MESSAGE_IDS.TMI_RequestTrade: {
        if (ACTIVE_PHASES.has(phase)) {
          pushAudit('handshake_busy', `Ignored ${tmiName} from ${otherId} while ${phase}`, { tradeMessageId: rawTmi }, nowMs);
          const snapshot = emit(nowMs);
          return deepFreeze({ applied: false, error: 'busy', type: 'CM_secureTrade', tradeMessageId: rawTmi, snapshot });
        }
        clearOffers();
        completedReceipt = null;
        endedAtMs = null;
        endReason = null;
        lastInvalidationReason = null;
        initiatorId = initiator;
        recipientId = recipient;
        partnerId = otherId;
        requestId = makeRequestId(nextRequestSeq);
        nextRequestSeq += 1;
        startedAtMs = nowMs;
        expiresAtMs = nowMs + timeoutMs;
        phase = initiator === selfId ? 'requesting' : 'incoming_request';
        pushAudit(
          'cm_request_trade',
          phase === 'requesting'
            ? `Requested secure trade with ${partnerId}`
            : `Incoming secure trade request from ${partnerId}`,
          { tradeMessageId: rawTmi, requestId, initiator, recipient },
          nowMs,
        );
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: 'CM_secureTrade', tradeMessageId: rawTmi, requestId, snapshot });
      }

      case SECURE_TRADE_MESSAGE_IDS.TMI_TradeRequested: {
        if (ACTIVE_PHASES.has(phase)) {
          pushAudit('handshake_busy', `Player busy for ${tmiName} from ${otherId}`, { tradeMessageId: rawTmi }, nowMs);
          const snapshot = emit(nowMs);
          return deepFreeze({ applied: false, error: 'busy', type: 'CM_secureTrade', tradeMessageId: rawTmi, snapshot });
        }
        clearOffers();
        completedReceipt = null;
        endedAtMs = null;
        endReason = null;
        lastInvalidationReason = null;
        initiatorId = initiator;
        recipientId = recipient;
        partnerId = otherId;
        requestId = makeRequestId(nextRequestSeq);
        nextRequestSeq += 1;
        startedAtMs = nowMs;
        expiresAtMs = nowMs + timeoutMs;
        phase = 'incoming_request';
        pushAudit(
          'cm_trade_requested',
          `Trade requested by ${partnerId}`,
          { tradeMessageId: rawTmi, requestId, initiator, recipient },
          nowMs,
        );
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: 'CM_secureTrade', tradeMessageId: rawTmi, requestId, snapshot });
      }

      case SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade: {
        if (!HANDSHAKE_PHASES.has(phase)) {
          return deepFreeze({ applied: false, error: 'state', type: 'CM_secureTrade', tradeMessageId: rawTmi, snapshot: buildSnapshot(nowMs) });
        }
        if (partnerId && otherId !== partnerId) {
          return deepFreeze({ applied: false, error: 'partnerMismatch', type: 'CM_secureTrade', tradeMessageId: rawTmi, snapshot: buildSnapshot(nowMs) });
        }
        partnerId = otherId;
        initiatorId = initiator;
        recipientId = recipient;
        clearOffers();
        phase = 'negotiating';
        startedAtMs = startedAtMs ?? nowMs;
        expiresAtMs = nowMs + timeoutMs;
        pushAudit('cm_accept_trade', `Handshake accepted with ${partnerId}`, { tradeMessageId: rawTmi, requestId }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: 'CM_secureTrade', tradeMessageId: rawTmi, requestId, snapshot });
      }

      case SECURE_TRADE_MESSAGE_IDS.TMI_DeniedTrade:
      case SECURE_TRADE_MESSAGE_IDS.TMI_DeniedPlayerBusy:
      case SECURE_TRADE_MESSAGE_IDS.TMI_DeniedPlayerUnreachable: {
        const reasonMap = {
          [SECURE_TRADE_MESSAGE_IDS.TMI_DeniedTrade]: 'denied',
          [SECURE_TRADE_MESSAGE_IDS.TMI_DeniedPlayerBusy]: 'busy',
          [SECURE_TRADE_MESSAGE_IDS.TMI_DeniedPlayerUnreachable]: 'unreachable',
        };
        const reason = reasonMap[rawTmi];
        if (!HANDSHAKE_PHASES.has(phase) && phase !== 'idle') {
          return deepFreeze({ applied: false, error: 'state', type: 'CM_secureTrade', tradeMessageId: rawTmi, snapshot: buildSnapshot(nowMs) });
        }
        clearOffers();
        phase = 'denied';
        endedAtMs = nowMs;
        expiresAtMs = null;
        endReason = reason;
        partnerId = partnerId ?? otherId;
        pushAudit('cm_denied_trade', `Trade request rejected (${reason})`, { tradeMessageId: rawTmi, reason }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: 'CM_secureTrade', tradeMessageId: rawTmi, reason, snapshot });
      }

      case SECURE_TRADE_MESSAGE_IDS.TMI_RequestTradeReversed: {
        if (OFFER_PHASES.has(phase)) {
          antiScamInvalidations += 1;
          pushAudit(
            'anti_scam_blocked',
            `Blocked TMI_RequestTradeReversed during ${phase} phase`,
            { tradeMessageId: rawTmi, partnerId: otherId, phase },
            nowMs,
          );
          const snapshot = emit(nowMs);
          return deepFreeze({ applied: false, error: 'busy', type: 'CM_secureTrade', tradeMessageId: rawTmi, snapshot });
        }
        if (ACTIVE_PHASES.has(phase) && partnerId !== otherId) {
          return deepFreeze({ applied: false, error: 'busy', type: 'CM_secureTrade', tradeMessageId: rawTmi, snapshot: buildSnapshot(nowMs) });
        }
        clearOffers();
        completedReceipt = null;
        endedAtMs = null;
        endReason = null;
        lastInvalidationReason = null;
        initiatorId = recipient;
        recipientId = initiator;
        partnerId = otherId;
        requestId = makeRequestId(nextRequestSeq);
        nextRequestSeq += 1;
        startedAtMs = nowMs;
        expiresAtMs = nowMs + timeoutMs;
        phase = 'incoming_request';
        pushAudit(
          'cm_request_reversed',
          `Reversed trade request received from ${partnerId}`,
          { tradeMessageId: rawTmi, requestId, initiator: initiatorId, recipient: recipientId },
          nowMs,
        );
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: 'CM_secureTrade', tradeMessageId: rawTmi, requestId, snapshot });
      }

      default:
        return deepFreeze({ applied: false, error: 'invalidTradeMessageId', snapshot: buildSnapshot(nowMs) });
    }
  }

  function applyWireMessage(msg, nowMs) {
    switch (msg.type) {
      case 'BeginTradeMessage': {
        const other = normalizeNetworkId(msg.playerId);
        if (!other) return deepFreeze({ applied: false, error: 'invalidNetworkId', snapshot: buildSnapshot(nowMs) });
        if (other === selfId) return deepFreeze({ applied: false, error: 'selfTrade', snapshot: buildSnapshot(nowMs) });
        if (ACTIVE_PHASES.has(phase) && partnerId && partnerId !== other) {
          return deepFreeze({ applied: false, error: 'partnerMismatch', snapshot: buildSnapshot(nowMs) });
        }
        if (OFFER_PHASES.has(phase)) {
          if (partnerId !== other) {
            return deepFreeze({ applied: false, error: 'partnerMismatch', snapshot: buildSnapshot(nowMs) });
          }
          invalidateAcceptance('BeginTradeMessage reset', nowMs);
          phase = 'negotiating';
          expiresAtMs = nowMs + timeoutMs;
        } else {
          clearOffers();
          completedReceipt = null;
          endedAtMs = null;
          endReason = null;
          lastInvalidationReason = null;
          partnerId = other;
          initiatorId = initiatorId ?? other;
          recipientId = recipientId ?? selfId;
          if (!requestId) {
            requestId = makeRequestId(nextRequestSeq);
            nextRequestSeq += 1;
          }
          startedAtMs = nowMs;
          expiresAtMs = nowMs + timeoutMs;
          phase = 'negotiating';
          pushAudit('begin_trade', `Trade session opened with ${partnerId}`, { partnerId }, nowMs);
        }
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, snapshot });
      }

      case 'AddItemMessage': {
        if (!OFFER_PHASES.has(phase)) {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        const parsed = normalizeItem(msg, nextItemSeq);
        if (!parsed.ok) {
          return deepFreeze({ applied: false, error: parsed.error, snapshot: buildSnapshot(nowMs) });
        }
        const item = parsed.item;
        if (selfItems.some((it) => it.id === item.id)) {
          return deepFreeze({ applied: false, error: 'duplicateItem', snapshot: buildSnapshot(nowMs) });
        }
        if (partnerItems.some((it) => it.id === item.id)) {
          return deepFreeze({ applied: false, error: 'alreadyOffered', snapshot: buildSnapshot(nowMs) });
        }
        if (partnerItems.length >= maxItems) {
          return deepFreeze({ applied: false, error: 'maxItems', snapshot: buildSnapshot(nowMs) });
        }
        nextItemSeq += 1;
        partnerItems.push(item);
        offerRevision += 1;
        const invalidated = invalidateAcceptance('Partner added item', nowMs);
        pushAudit('partner_add_item', `Partner offered ${item.name} (#${item.id})`, { itemId: item.id, invalidated }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, item, invalidated, snapshot });
      }

      case 'AddItemFailedMessage': {
        if (!OFFER_PHASES.has(phase)) {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        const itemId = normalizeNetworkId(msg.itemId);
        if (!itemId) {
          return deepFreeze({ applied: false, error: 'invalidItemId', snapshot: buildSnapshot(nowMs) });
        }
        const idx = selfItems.findIndex((it) => it.id === itemId);
        if (idx < 0) {
          return deepFreeze({ applied: false, error: 'notFound', snapshot: buildSnapshot(nowMs) });
        }
        const [removed] = selfItems.splice(idx, 1);
        offerRevision += 1;
        const invalidated = invalidateAcceptance('Offered item rejected by server', nowMs);
        pushAudit('self_add_failed', `Item #${removed.id} rejected and removed`, { itemId: removed.id, invalidated }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, itemId: removed.id, invalidated, snapshot });
      }

      case 'RemoveItemMessage': {
        if (!OFFER_PHASES.has(phase)) {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        const itemId = normalizeNetworkId(msg.itemId);
        if (!itemId) {
          return deepFreeze({ applied: false, error: 'invalidItemId', snapshot: buildSnapshot(nowMs) });
        }
        const idx = partnerItems.findIndex((it) => it.id === itemId);
        if (idx < 0) {
          return deepFreeze({ applied: false, error: 'notFound', snapshot: buildSnapshot(nowMs) });
        }
        const [removed] = partnerItems.splice(idx, 1);
        offerRevision += 1;
        const invalidated = invalidateAcceptance('Partner removed item', nowMs);
        pushAudit('partner_remove_item', `Partner removed ${removed.name} (#${removed.id})`, { itemId: removed.id, invalidated }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, itemId: removed.id, invalidated, snapshot });
      }

      case 'GiveMoneyMessage': {
        if (!OFFER_PHASES.has(phase)) {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        const amount = normalizeCredits(msg.amount, maxCredits);
        if (amount === null) {
          return deepFreeze({ applied: false, error: 'invalidCredits', snapshot: buildSnapshot(nowMs) });
        }
        const changed = amount !== partnerCredits;
        partnerCredits = amount;
        if (changed) {
          offerRevision += 1;
        }
        const invalidated = invalidateAcceptance('Partner changed credits', nowMs);
        pushAudit('partner_credits', `Partner set credits to ${amount}`, { amount, invalidated }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, amount, invalidated, snapshot });
      }

      case 'AcceptTransactionMessage': {
        if (phase !== 'negotiating') {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        partnerAccepted = true;
        pushAudit('partner_accept', 'Partner accepted the trade offer', { offerRevision }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, snapshot });
      }

      case 'UnAcceptTransactionMessage': {
        if (!OFFER_PHASES.has(phase)) {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        const wasVerifying = phase === 'verifying';
        partnerAccepted = false;
        selfVerified = false;
        partnerVerified = false;
        verifiedOfferRevision = null;
        if (wasVerifying) {
          phase = 'negotiating';
          antiScamInvalidations += 1;
          lastInvalidationReason = 'Partner unaccepted during verification';
        }
        pushAudit('partner_unaccept', 'Partner withdrew acceptance', { wasVerifying }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, snapshot });
      }

      case 'BeginVerificationMessage': {
        if (phase !== 'negotiating') {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        if (!selfAccepted || !partnerAccepted) {
          return deepFreeze({ applied: false, error: 'mutualAcceptRequired', snapshot: buildSnapshot(nowMs) });
        }
        selfVerified = false;
        partnerVerified = false;
        verifiedOfferRevision = offerRevision;
        phase = 'verifying';
        expiresAtMs = nowMs + timeoutMs;
        pushAudit('begin_verify', `Verification started for offer rev ${offerRevision}`, { offerRevision }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, verifiedOfferRevision, snapshot });
      }

      case 'VerifyTradeMessage': {
        if (phase !== 'verifying') {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        if (verifiedOfferRevision === null || offerRevision !== verifiedOfferRevision) {
          invalidateAcceptance('Offer revision mismatch during verify', nowMs);
          const snapshot = emit(nowMs);
          return deepFreeze({ applied: false, error: 'staleOffer', snapshot });
        }
        partnerVerified = true;
        pushAudit('partner_verify', 'Partner verified final trade summary', { offerRevision }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, snapshot });
      }

      case 'TradeCompleteMessage': {
        if (phase !== 'verifying') {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        if (verifiedOfferRevision === null || offerRevision !== verifiedOfferRevision) {
          invalidateAcceptance('Offer mutated before completion', nowMs);
          const snapshot = emit(nowMs);
          return deepFreeze({ applied: false, error: 'staleOffer', snapshot });
        }
        if (!selfVerified || !partnerVerified) {
          return deepFreeze({ applied: false, error: 'mutualVerifyRequired', snapshot: buildSnapshot(nowMs) });
        }
        completedReceipt = {
          requestId,
          partnerId,
          completedAtMs: nowMs,
          offerRevision,
          selfItems: selfItems.map((it) => ({ ...it })),
          partnerItems: partnerItems.map((it) => ({ ...it })),
          selfCredits,
          partnerCredits,
        };
        phase = 'completed';
        endedAtMs = nowMs;
        expiresAtMs = null;
        endReason = 'completed';
        pushAudit('trade_complete', `Trade completed with ${partnerId}`, { offerRevision, selfCredits, partnerCredits }, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, receipt: snapshot.completedReceipt, snapshot });
      }

      case 'AbortTradeMessage': {
        if (!ACTIVE_PHASES.has(phase)) {
          return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
        }
        clearOffers();
        phase = 'aborted';
        endedAtMs = nowMs;
        expiresAtMs = null;
        endReason = 'partner_aborted';
        pushAudit('trade_aborted', 'Trade aborted by partner/server', null, nowMs);
        const snapshot = emit(nowMs);
        return deepFreeze({ applied: true, type: msg.type, snapshot });
      }

      case 'DenyTradeMessage': {
        if (HANDSHAKE_PHASES.has(phase)) {
          clearOffers();
          phase = 'denied';
          endedAtMs = nowMs;
          expiresAtMs = null;
          endReason = 'denied';
          pushAudit('trade_denied', 'Trade request denied', null, nowMs);
          const snapshot = emit(nowMs);
          return deepFreeze({ applied: true, type: msg.type, snapshot });
        }
        if (OFFER_PHASES.has(phase)) {
          invalidateAcceptance('Trade denied during verification/negotiation', nowMs);
          phase = 'negotiating';
          pushAudit('trade_denied_reset', 'Returned to negotiating after DenyTradeMessage', null, nowMs);
          const snapshot = emit(nowMs);
          return deepFreeze({ applied: true, type: msg.type, snapshot });
        }
        return deepFreeze({ applied: false, error: 'state', snapshot: buildSnapshot(nowMs) });
      }

      default:
        return deepFreeze({ applied: false, error: 'unsupported', snapshot: buildSnapshot(nowMs) });
    }
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) {
      return deepFreeze({ applied: false, error: 'invalidMessage', snapshot: buildSnapshot() });
    }
    if (hasForbiddenOwnKey(msg)) {
      return deepFreeze({ applied: false, error: 'forbiddenKey', snapshot: buildSnapshot() });
    }
    const nowMs = advanceClock(msg.nowMs);
    if (msg.type === 'CM_secureTrade' || msg.code === SECURE_TRADE_CM_CODE) {
      return applySecureTradeControllerMessage(msg, nowMs);
    }
    if (typeof msg.type !== 'string') {
      return deepFreeze({ applied: false, error: 'unsupported', snapshot: buildSnapshot(nowMs) });
    }
    return applyWireMessage(msg, nowMs);
  }

  function applyPacket(bytes) {
    if (!(bytes instanceof Uint8Array)) {
      return deepFreeze({ applied: false, error: 'protocol', snapshot: buildSnapshot() });
    }
    try {
      if (bytes.buffer?.detached || bytes.byteLength < 6) {
        return deepFreeze({ applied: false, error: 'protocol', snapshot: buildSnapshot() });
      }
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const memberCount = view.getUint16(0, true);
      const cmd = view.getUint32(2, true);

      if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        if (memberCount !== 5 || bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          return deepFreeze({ applied: false, error: 'protocol', snapshot: buildSnapshot() });
        }
        const code = view.getInt32(10, true);
        const value = view.getFloat32(22, true);
        if (!Number.isFinite(value)) {
          return deepFreeze({ applied: false, error: 'nonFinite', snapshot: buildSnapshot() });
        }
        if (code !== SECURE_TRADE_CM_CODE) {
          return deepFreeze({ applied: false, error: 'unsupported', snapshot: buildSnapshot() });
        }
        const payload = bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);
        if (payload.byteLength !== CM_SECURE_TRADE_PAYLOAD_BYTES) {
          return deepFreeze({ applied: false, error: 'protocol', snapshot: buildSnapshot() });
        }
        const decoded = parseParityControllerPayload(code, payload) ?? parseSecureTrade(payload);
        if (!decoded) {
          return deepFreeze({ applied: false, error: 'unsupported', snapshot: buildSnapshot() });
        }
        return applyMessage(decoded);
      }

      const decoded = parseParityMessage(bytes) ?? parseTradeMessage(bytes);
      if (!decoded) {
        return deepFreeze({ applied: false, error: 'unsupported', snapshot: buildSnapshot() });
      }
      return applyMessage(decoded);
    } catch {
      return deepFreeze({ applied: false, error: 'protocol', snapshot: buildSnapshot() });
    }
  }

  function initiateTrade(targetPartnerId) {
    const partner = normalizeNetworkId(targetPartnerId);
    if (!partner) return fail('invalidNetworkId');
    if (partner === selfId) return fail('selfTrade');
    if (ACTIVE_PHASES.has(phase)) return fail('busy');

    const nowMs = readNow();
    clearOffers();
    completedReceipt = null;
    endedAtMs = null;
    endReason = null;
    lastInvalidationReason = null;
    partnerId = partner;
    initiatorId = selfId;
    recipientId = partner;
    requestId = makeRequestId(nextRequestSeq);
    nextRequestSeq += 1;
    startedAtMs = nowMs;
    expiresAtMs = nowMs + timeoutMs;
    lastTradeMessageId = SECURE_TRADE_MESSAGE_IDS.TMI_RequestTrade;
    phase = 'requesting';
    const command = buildSecureTradeCommand(
      SECURE_TRADE_MESSAGE_IDS.TMI_RequestTrade,
      selfId,
      partnerId,
    );
    pushAudit('initiate_trade', `Sent trade request to ${partnerId}`, { requestId }, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, requestId, partnerId, command, snapshot });
  }

  function acceptHandshake(incomingRequestId) {
    if (!HANDSHAKE_PHASES.has(phase)) return fail('state');
    if (phase !== 'incoming_request') return fail('awaitingPartner');
    if (typeof incomingRequestId !== 'string' || !SAFE_KEY_RE.test(incomingRequestId) || FORBIDDEN_KEYS.has(incomingRequestId)) {
      return fail('invalidRequestId');
    }
    if (incomingRequestId !== requestId) return fail('requestMismatch');

    const nowMs = readNow();
    clearOffers();
    phase = 'negotiating';
    expiresAtMs = nowMs + timeoutMs;
    lastTradeMessageId = SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade;
    const command = buildSecureTradeCommand(
      SECURE_TRADE_MESSAGE_IDS.TMI_AcceptTrade,
      initiatorId ?? partnerId,
      recipientId ?? selfId,
    );
    pushAudit('accept_handshake', `Accepted trade handshake ${requestId} with ${partnerId}`, { requestId }, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, requestId, partnerId, command, snapshot });
  }

  function addOfferedItem(rawItem) {
    if (!OFFER_PHASES.has(phase)) return fail('state');
    const parsed = normalizeItem(rawItem, nextItemSeq);
    if (!parsed.ok) return fail(parsed.error);
    const item = parsed.item;
    if (selfItems.some((it) => it.id === item.id)) return fail('alreadyOffered');
    if (partnerItems.some((it) => it.id === item.id)) return fail('duplicateItem');
    if (selfItems.length >= maxItems) return fail('maxItems');

    const nowMs = readNow();
    nextItemSeq += 1;
    selfItems.push(item);
    offerRevision += 1;
    const invalidated = invalidateAcceptance('Self offer item added', nowMs);
    pushAudit('self_add_item', `Offered ${item.name} (#${item.id})`, { itemId: item.id, invalidated }, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, item, invalidated, snapshot });
  }

  function removeOfferedItem(id) {
    if (!OFFER_PHASES.has(phase)) return fail('state');
    const itemId = normalizeNetworkId(id);
    if (!itemId) return fail('invalidItemId');
    const idx = selfItems.findIndex((it) => it.id === itemId);
    if (idx < 0) return fail('notFound');

    const nowMs = readNow();
    const [removed] = selfItems.splice(idx, 1);
    offerRevision += 1;
    const invalidated = invalidateAcceptance('Self offer item removed', nowMs);
    pushAudit('self_remove_item', `Removed ${removed.name} (#${removed.id})`, { itemId: removed.id, invalidated }, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, itemId: removed.id, invalidated, snapshot });
  }

  function setOfferedCredits(amount) {
    if (!OFFER_PHASES.has(phase)) return fail('state');
    const normalized = normalizeCredits(amount, maxCredits);
    if (normalized === null) return fail('invalidCredits');

    const nowMs = readNow();
    const changed = normalized !== selfCredits;
    selfCredits = normalized;
    let invalidated = false;
    if (changed) {
      offerRevision += 1;
      invalidated = invalidateAcceptance('Self offer credits changed', nowMs);
      pushAudit('self_credits', `Set offered credits to ${normalized}`, { amount: normalized, invalidated }, nowMs);
    }
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, amount: normalized, changed, invalidated, snapshot });
  }

  function toggleAccept() {
    if (!OFFER_PHASES.has(phase)) return fail('state');
    const nowMs = readNow();
    if (phase === 'verifying') {
      selfAccepted = false;
      selfVerified = false;
      partnerVerified = false;
      verifiedOfferRevision = null;
      phase = 'negotiating';
      antiScamInvalidations += 1;
      lastInvalidationReason = 'Unaccepted during verification';
      pushAudit('self_unaccept', 'Withdrew acceptance during verification', null, nowMs);
      const snapshot = emit(nowMs);
      return deepFreeze({ ok: true, accepted: false, demoted: true, snapshot });
    }
    selfAccepted = !selfAccepted;
    if (!selfAccepted) {
      selfVerified = false;
      partnerVerified = false;
      verifiedOfferRevision = null;
    }
    pushAudit(
      selfAccepted ? 'self_accept' : 'self_unaccept',
      selfAccepted ? 'Accepted trade offer' : 'Unaccepted trade offer',
      { offerRevision },
      nowMs,
    );
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, accepted: selfAccepted, demoted: false, snapshot });
  }

  function confirmVerify() {
    if (phase !== 'verifying') return fail('state');
    if (!selfAccepted || !partnerAccepted) return fail('mutualAcceptRequired');
    if (verifiedOfferRevision === null || offerRevision !== verifiedOfferRevision) {
      const nowMs = readNow();
      invalidateAcceptance('Offer modified before verification confirm', nowMs);
      const snapshot = emit(nowMs);
      return deepFreeze({ ok: false, error: 'staleOffer', snapshot });
    }

    const nowMs = readNow();
    selfVerified = true;
    pushAudit('self_verify', `Confirmed final verification for offer rev ${offerRevision}`, { offerRevision }, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({
      ok: true,
      selfVerified: true,
      bothVerified: selfVerified && partnerVerified,
      snapshot,
    });
  }

  function abortTrade(reason = 'aborted') {
    if (!ACTIVE_PHASES.has(phase)) return fail('state');
    const nowMs = readNow();
    const safeReason = sanitizeText(reason, SECURE_TRADE_LIMITS.maxReasonChars) || 'aborted';
    clearOffers();
    phase = 'aborted';
    endedAtMs = nowMs;
    expiresAtMs = null;
    endReason = safeReason;
    pushAudit('self_abort', `Trade aborted: ${safeReason}`, { reason: safeReason }, nowMs);
    const snapshot = emit(nowMs);
    return deepFreeze({ ok: true, reason: safeReason, snapshot });
  }

  function tick(nowMs) {
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      return deepFreeze({
        ok: false,
        error: 'nonFinite',
        timedOut: false,
        nowMs: currentNowMs,
        snapshot: buildSnapshot(currentNowMs),
      });
    }
    const candidateNow = Math.trunc(nowMs);
    if (candidateNow > currentNowMs) currentNowMs = candidateNow;
    const nextNow = currentNowMs;
    let timedOut = false;
    if (ACTIVE_PHASES.has(phase) && expiresAtMs !== null && nextNow >= expiresAtMs) {
      clearOffers();
      phase = 'timed_out';
      endedAtMs = nextNow;
      expiresAtMs = null;
      endReason = 'timeout';
      timedOut = true;
      pushAudit('trade_timeout', `Trade handshake timed out after ${timeoutMs}ms`, { timeoutMs }, nextNow);
    }
    const snapshot = timedOut ? emit(nextNow) : buildSnapshot(nextNow);
    return deepFreeze({ ok: true, timedOut, nowMs: nextNow, snapshot });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError('Subscriber limit reached');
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
    currentNowMs = initialNowMs;
    nextRequestSeq = 1;
    nextItemSeq = 1;
    nextAuditSeq = 1;
    phase = 'idle';
    requestId = null;
    partnerId = null;
    initiatorId = null;
    recipientId = null;
    clearOffers();
    antiScamInvalidations = 0;
    lastInvalidationReason = null;
    startedAtMs = null;
    expiresAtMs = null;
    endedAtMs = null;
    endReason = null;
    completedReceipt = null;
    lastTradeMessageId = null;
    auditLog = [];
    return emit(currentNowMs);
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    initiateTrade,
    acceptHandshake,
    addOfferedItem,
    removeOfferedItem,
    setOfferedCredits,
    toggleAccept,
    confirmVerify,
    abortTrade,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Live Chronicles Saga, Rating Window, Notifications & Highlight runtime.
// Pure, zero-host-path ESM (zero Node built-ins, Uint8Array/DataView only, zero DOM globals) wired
// to existing lib/parity/ codecs and constants:
//   - lib/parity/index.js                      (parseParityMessage, parseParityControllerPayload)
//   - lib/parity/controller-messages.js        (OBJ_CONTROLLER_MESSAGE_OPCODE)
//   - lib/parity/controller-wave3.js           (CONTROLLER_WAVE3_CODES: CM_createSaga)
//   - lib/parity/controller-wave6.js           (CONTROLLER_WAVE6_CODES: CM_openRatingWindow, CM_ratingFinished)
//   - lib/parity/controller-wave7.js           (CONTROLLER_WAVE7_CODES: CM_commPlayer)
//   - lib/parity/hud-messages.js               (NOTIFICATION_CHANNELS, NOTIFICATION_ICON_STYLES)
//   - lib/parity/mail-misc-messages.js         (CHAT_SYSTEM_FLAGS)

import {
  parseParityControllerPayload,
  parseParityMessage,
} from './index.js';
import { OBJ_CONTROLLER_MESSAGE_OPCODE } from './controller-messages.js';
import { CONTROLLER_WAVE3_CODES } from './controller-wave3.js';
import { CONTROLLER_WAVE6_CODES } from './controller-wave6.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_ICON_STYLES,
} from './hud-messages.js';
import { CHAT_SYSTEM_FLAGS } from './mail-misc-messages.js';

export { NOTIFICATION_CHANNELS, NOTIFICATION_ICON_STYLES, CHAT_SYSTEM_FLAGS };

export const CHRONICLES_CM_CODES = Object.freeze({
  CM_commPlayer: CONTROLLER_WAVE7_CODES.CM_commPlayer,
  CM_createSaga: CONTROLLER_WAVE3_CODES.CM_createSaga,
  CM_openRatingWindow: CONTROLLER_WAVE6_CODES.CM_openRatingWindow,
  CM_ratingFinished: CONTROLLER_WAVE6_CODES.CM_ratingFinished,
});

export const DEFAULT_NOTIFICATION_TTL_MS = 10_000;

export const CHRONICLES_RATING_BOUNDS = Object.freeze({
  min: 1,
  max: 5,
});

export const CHRONICLES_NOTIFY_LIMITS = Object.freeze({
  maxNotifications: 64,
  maxHighlights: 32,
  maxSagas: 32,
  maxSagaTasks: 64,
  maxParamsPerTask: 16,
  maxRatings: 64,
  maxNews: 64,
  maxCredits: 64,
  maxSubscribers: 64,
  maxTtlMs: 3_600_000,
  maxTitleChars: 120,
  maxTextChars: 1024,
  maxCommentChars: 500,
  maxWidgetPathChars: 160,
  maxSoundChars: 160,
  maxOobChars: 512,
  maxDepth: 6,
});

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const SINGLE_LINE_CTRL_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const CREDITS_NOTICE_RE = /\bcredits?\b/i;
const CREDITS_AMOUNT_RE = /([+-]?\d[\d,]*)\s*credits?\b/i;
const OBJ_CONTROLLER_HEADER_BYTES = 26;
const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const NETWORK_ID_RE = /^(?:0|-?[1-9]\d{0,18})$/;

const ALLOWED_SEVERITIES = new Set(['info', 'success', 'warning', 'error', 'quest', 'broadcast']);

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key], seen);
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

function hasForbiddenOwnKey(value, depth = 0, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return false;
  if (depth > CHRONICLES_NOTIFY_LIMITS.maxDepth) return false;
  if (seen.has(value)) return false;
  seen.add(value);
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i += 1) {
    const key = names[i];
    if (FORBIDDEN_KEYS.has(key)) return true;
    const next = value[key];
    if (next && typeof next === 'object') {
      if (hasForbiddenOwnKey(next, depth + 1, seen)) return true;
    }
  }
  return false;
}

function clampCap(value, fallback, max = 512) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < 1) return 1;
  if (n > max) return max;
  return n;
}

function sanitizeText(input, maxLen = CHRONICLES_NOTIFY_LIMITS.maxTextChars, singleLine = false) {
  if (typeof input !== 'string') {
    if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
      input = String(input);
    } else {
      return '';
    }
  }
  const wellFormed = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = singleLine
    ? wellFormed.replace(/[\t\r\n]+/g, ' ').replace(SINGLE_LINE_CTRL_RE, '').replace(/\s+/g, ' ').trim()
    : wellFormed.replace(/\r\n?/g, '\n').replace(CONTROL_AND_BIDI_RE, '').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizeNetworkId(value, fallback = '0') {
  if (typeof value === 'bigint') {
    return value >= INT64_MIN && value <= INT64_MAX ? value.toString() : null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return BigInt(value).toString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    if (!NETWORK_ID_RE.test(trimmed)) return null;
    const n = BigInt(trimmed);
    return n >= INT64_MIN && n <= INT64_MAX ? n.toString() : null;
  }
  if (value === undefined || value === null) return fallback;
  return null;
}

function normalizeInt32(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const n = Math.trunc(value);
  if (n < INT32_MIN || n > INT32_MAX) return null;
  return n;
}

function inferSeverity(channel, iconStyle, explicitSeverity) {
  if (typeof explicitSeverity === 'string' && ALLOWED_SEVERITIES.has(explicitSeverity)) {
    return explicitSeverity;
  }
  if (iconStyle === NOTIFICATION_ICON_STYLES.IS_EXCLAMATION) return 'warning';
  if (iconStyle === NOTIFICATION_ICON_STYLES.IS_QUESTION) return 'info';
  if (channel === NOTIFICATION_CHANNELS.NC_HELP) return 'info';
  return 'info';
}

function extractCreditsAmount(text) {
  if (typeof text !== 'string' || !text) return null;
  const match = CREDITS_AMOUNT_RE.exec(text);
  if (!match) return null;
  const parsed = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(parsed) && Number.isSafeInteger(parsed) ? parsed : null;
}

function pushBounded(list, item, maxLen) {
  list.push(item);
  if (list.length > maxLen) {
    list.splice(0, list.length - maxLen);
  }
}

function createEmptyDraft() {
  return {
    id: null,
    questName: '',
    questDescription: '',
    tasks: [],
    rewards: '',
    recipe: false,
    recipeOID: '0',
    shareAmount: 0,
    updatedAtMs: null,
    status: 'empty',
  };
}

function createEmptyRatingWindow() {
  return {
    open: false,
    title: '',
    description: '',
    openedAtMs: null,
    lastRating: null,
    lastFinishedCode: null,
    finishedAtMs: null,
  };
}

/**
 * Create a pure, deterministic runtime for SWG Chronicles/Saga drafts,
 * rating window prompts & submissions, ClientNotificationBoxMessage toast
 * queues with TTL expiry, HUD highlight alerts, and news/credits notices.
 *
 * @param {object} [opts]
 */
export function createChroniclesNotifyRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clockFn =
    typeof options.clock === 'function'
      ? options.clock
      : typeof options.now === 'function'
        ? options.now
        : null;
  const initialNowMs =
    typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs)
      ? Math.trunc(options.initialNowMs)
      : 0;

  const maxNotifications = clampCap(
    options.maxNotifications,
    CHRONICLES_NOTIFY_LIMITS.maxNotifications,
  );
  const maxHighlights = clampCap(
    options.maxHighlights,
    CHRONICLES_NOTIFY_LIMITS.maxHighlights,
  );
  const maxSagas = clampCap(options.maxSagas, CHRONICLES_NOTIFY_LIMITS.maxSagas);
  const maxRatings = clampCap(options.maxRatings, CHRONICLES_NOTIFY_LIMITS.maxRatings);
  const maxNews = clampCap(options.maxNews, CHRONICLES_NOTIFY_LIMITS.maxNews);
  const maxCredits = clampCap(options.maxCredits, CHRONICLES_NOTIFY_LIMITS.maxCredits);
  const maxSubscribers = clampCap(
    options.maxSubscribers,
    CHRONICLES_NOTIFY_LIMITS.maxSubscribers,
  );
  const defaultTtlMs =
    typeof options.defaultTtlMs === 'number' &&
    Number.isFinite(options.defaultTtlMs) &&
    options.defaultTtlMs >= 0
      ? Math.min(Math.trunc(options.defaultTtlMs), CHRONICLES_NOTIFY_LIMITS.maxTtlMs)
      : DEFAULT_NOTIFICATION_TTL_MS;

  let currentNowMs = initialNowMs;
  let nextNoteCounter = 1;
  let nextHighlightCounter = 1;
  let nextSagaCounter = 1;
  let nextRatingCounter = 1;
  let nextNewsCounter = 1;
  let nextCreditsCounter = 1;
  let expiredNotificationsTotal = 0;
  let expiredHighlightsTotal = 0;
  let version = 0;

  let notifications = [];
  let highlights = [];
  let sagas = [];
  let sagaDraft = createEmptyDraft();
  let ratingWindow = createEmptyRatingWindow();
  let ratingHistory = [];
  let news = [];
  let credits = [];
  const subscribers = new Set();

  function readNow(overrideNowMs) {
    if (overrideNowMs !== undefined) {
      if (typeof overrideNowMs === 'number' && Number.isFinite(overrideNowMs)) {
        return Math.trunc(overrideNowMs);
      }
      return currentNowMs;
    }
    if (clockFn) {
      const value = clockFn();
      if (typeof value === 'number' && Number.isFinite(value)) {
        currentNowMs = Math.trunc(value);
      }
    }
    return currentNowMs;
  }

  function filterActive(list, nowMs) {
    return list.filter((entry) => entry.expiresAtMs === null || nowMs < entry.expiresAtMs);
  }

  function pruneAt(nowMs) {
    const activeNotes = filterActive(notifications, nowMs);
    const expiredNotes = notifications.length - activeNotes.length;
    if (expiredNotes > 0) {
      notifications = activeNotes;
      expiredNotificationsTotal += expiredNotes;
    }
    const activeHighlights = filterActive(highlights, nowMs);
    const expiredHl = highlights.length - activeHighlights.length;
    if (expiredHl > 0) {
      highlights = activeHighlights;
      expiredHighlightsTotal += expiredHl;
    }
    return { expiredNotes, expiredHl };
  }

  function buildSnapshot(nowMs) {
    const effectiveNow = readNow(nowMs);
    const activeNotifications = filterActive(notifications, effectiveNow);
    const activeHighlights = filterActive(highlights, effectiveNow);
    return deepFreeze({
      version,
      nowMs: effectiveNow,
      notifications: activeNotifications.map((n) => ({ ...n })),
      highlights: activeHighlights.map((h) => ({ ...h })),
      sagaDraft: {
        ...sagaDraft,
        tasks: sagaDraft.tasks.map((t) => ({
          taskType: t.taskType,
          parameters: [...t.parameters],
        })),
      },
      sagas: sagas.map((s) => ({
        ...s,
        tasks: s.tasks.map((t) => ({
          taskType: t.taskType,
          parameters: [...t.parameters],
        })),
      })),
      ratingWindow: { ...ratingWindow },
      ratingHistory: ratingHistory.map((r) => ({ ...r })),
      news: news.map((entry) => ({ ...entry })),
      credits: credits.map((entry) => ({ ...entry })),
      counts: {
        notifications: activeNotifications.length,
        highlights: activeHighlights.length,
        sagas: sagas.length,
        ratingHistory: ratingHistory.length,
        news: news.length,
        credits: credits.length,
        expiredNotifications: expiredNotificationsTotal,
        expiredHighlights: expiredHighlightsTotal,
      },
    });
  }

  function emit() {
    version += 1;
    const snap = buildSnapshot(currentNowMs);
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber faults from runtime state.
      }
    }
    return snap;
  }

  function resolveTtlMs(rawTtlMs, fallbackMs, sticky) {
    if (sticky === true) return 0;
    if (rawTtlMs === undefined || rawTtlMs === null) return fallbackMs;
    if (typeof rawTtlMs !== 'number' || !Number.isFinite(rawTtlMs) || rawTtlMs < 0) {
      return null;
    }
    return Math.min(Math.trunc(rawTtlMs), CHRONICLES_NOTIFY_LIMITS.maxTtlMs);
  }

  function addNotificationInternal(input, nowMs) {
    const channel = normalizeInt32(input.channel, NOTIFICATION_CHANNELS.NC_HELP);
    const iconStyle = normalizeInt32(input.iconStyle, NOTIFICATION_ICON_STYLES.IS_NONE);
    const sequenceId = normalizeInt32(input.sequenceId, nextNoteCounter);
    if (channel === null || iconStyle === null || sequenceId === null) {
      return { ok: false, error: 'nonFinite' };
    }

    const player = normalizeNetworkId(input.player, '0');
    if (player === null) {
      return { ok: false, error: 'invalidPlayer' };
    }

    const ttlMs = resolveTtlMs(input.timeoutMs, defaultTtlMs, input.sticky);
    if (ttlMs === null) {
      return { ok: false, error: 'invalidTimeout' };
    }

    const id =
      typeof input.id === 'string' && input.id.trim().length > 0 && !isForbiddenKey(input.id.trim())
        ? sanitizeText(input.id.trim(), 64, true)
        : `note-${nextNoteCounter}`;
    nextNoteCounter += 1;

    const entry = Object.freeze({
      id,
      sequenceId,
      source: sanitizeText(input.source || 'local', 48, true),
      player,
      title: sanitizeText(input.title || '', CHRONICLES_NOTIFY_LIMITS.maxTitleChars, true),
      contents: sanitizeText(input.contents || '', CHRONICLES_NOTIFY_LIMITS.maxTextChars, false),
      useNotificationIcon: Boolean(input.useNotificationIcon),
      iconStyle,
      channel,
      sound: sanitizeText(input.sound || '', CHRONICLES_NOTIFY_LIMITS.maxSoundChars, true),
      severity: inferSeverity(channel, iconStyle, input.severity),
      createdAtMs: nowMs,
      timeoutMs: ttlMs,
      expiresAtMs: ttlMs > 0 ? nowMs + ttlMs : null,
    });

    if (notifications.length >= maxNotifications) {
      const oldestExpiring = notifications.findIndex((n) => n.expiresAtMs !== null);
      if (oldestExpiring >= 0) {
        notifications.splice(oldestExpiring, 1);
      } else {
        notifications.shift();
      }
    }
    notifications.push(entry);
    return { ok: true, notification: entry };
  }

  function addHighlightInternal(widgetPathRaw, timeSecRaw, nowMs) {
    if (typeof timeSecRaw !== 'number' || !Number.isFinite(timeSecRaw) || timeSecRaw < 0) {
      return { ok: false, error: 'invalidTimeout' };
    }
    const widgetPath = sanitizeText(widgetPathRaw, CHRONICLES_NOTIFY_LIMITS.maxWidgetPathChars, true);
    if (!widgetPath) {
      return { ok: false, error: 'invalidWidgetPath' };
    }
    const timeoutMs =
      timeSecRaw === 0
        ? 0
        : Math.min(Math.round(timeSecRaw * 1000), CHRONICLES_NOTIFY_LIMITS.maxTtlMs);
    const id = `hl-${nextHighlightCounter}`;
    nextHighlightCounter += 1;
    const entry = Object.freeze({
      id,
      widgetPath,
      timeSec: timeSecRaw,
      createdAtMs: nowMs,
      expiresAtMs: timeoutMs > 0 ? nowMs + timeoutMs : null,
    });
    const existingIdx = highlights.findIndex((h) => h.widgetPath === widgetPath);
    if (existingIdx >= 0) {
      highlights.splice(existingIdx, 1, entry);
    } else {
      pushBounded(highlights, entry, maxHighlights);
    }
    return { ok: true, highlight: entry };
  }

  function addNewsInternal(entryInput, nowMs) {
    const id = `news-${nextNewsCounter}`;
    nextNewsCounter += 1;
    const flags = normalizeInt32(entryInput.flags, 0);
    if (flags === null) return { ok: false, error: 'nonFinite' };
    const entry = Object.freeze({
      id,
      source: sanitizeText(entryInput.source || 'system', 48, true),
      category: sanitizeText(entryInput.category || 'system', 32, true),
      message: sanitizeText(entryInput.message || '', CHRONICLES_NOTIFY_LIMITS.maxTextChars, false),
      outOfBand: sanitizeText(entryInput.outOfBand || '', CHRONICLES_NOTIFY_LIMITS.maxOobChars, false),
      senderId: entryInput.senderId ? normalizeNetworkId(entryInput.senderId, '0') ?? '0' : null,
      flags,
      isBroadcast: Boolean(entryInput.isBroadcast),
      isChatBoxOnly: Boolean(entryInput.isChatBoxOnly),
      isQuest: Boolean(entryInput.isQuest),
      receivedAtMs: nowMs,
    });
    pushBounded(news, entry, maxNews);
    return { ok: true, news: entry };
  }

  function addCreditsNoticeInternal(source, text, amountOverride, nowMs) {
    let amount = null;
    if (amountOverride !== undefined && amountOverride !== null) {
      if (typeof amountOverride !== 'number' || !Number.isFinite(amountOverride)) {
        return { ok: false, error: 'nonFinite' };
      }
      amount = Math.trunc(amountOverride);
    } else {
      amount = extractCreditsAmount(text);
    }
    const id = `credits-${nextCreditsCounter}`;
    nextCreditsCounter += 1;
    const entry = Object.freeze({
      id,
      source: sanitizeText(source || 'system', 48, true),
      text: sanitizeText(text || '', CHRONICLES_NOTIFY_LIMITS.maxTextChars, false),
      amount,
      receivedAtMs: nowMs,
    });
    pushBounded(credits, entry, maxCredits);
    return { ok: true, credits: entry };
  }

  function normalizeSaga(raw, status, nowMs) {
    if (!isPlainObject(raw)) return { ok: false, error: 'invalidDraft' };
    if (hasForbiddenOwnKey(raw)) return { ok: false, error: 'forbiddenKey' };

    const shareAmount = normalizeInt32(raw.shareAmount, 0);
    if (shareAmount === null || shareAmount < 0) {
      return { ok: false, error: 'invalidShareAmount' };
    }
    const recipeOID = normalizeNetworkId(raw.recipeOID, '0');
    if (recipeOID === null) {
      return { ok: false, error: 'invalidRecipeOID' };
    }

    const rawTasks = raw.tasks === undefined ? [] : raw.tasks;
    if (!Array.isArray(rawTasks)) {
      return { ok: false, error: 'invalidTasks' };
    }
    const tasks = [];
    const taskCount = Math.min(rawTasks.length, CHRONICLES_NOTIFY_LIMITS.maxSagaTasks);
    for (let i = 0; i < taskCount; i += 1) {
      const task = rawTasks[i];
      if (!isPlainObject(task)) return { ok: false, error: 'invalidTasks' };
      if (hasForbiddenOwnKey(task)) return { ok: false, error: 'forbiddenKey' };
      const taskType = normalizeInt32(task.taskType, 0);
      if (taskType === null) return { ok: false, error: 'nonFinite' };
      const rawParams = task.parameters === undefined ? [] : task.parameters;
      if (!Array.isArray(rawParams)) return { ok: false, error: 'invalidTasks' };
      const params = [];
      const paramCount = Math.min(rawParams.length, CHRONICLES_NOTIFY_LIMITS.maxParamsPerTask);
      for (let j = 0; j < paramCount; j += 1) {
        params.push(sanitizeText(rawParams[j], 256, true));
      }
      tasks.push(Object.freeze({ taskType, parameters: Object.freeze(params) }));
    }

    const id =
      typeof raw.id === 'string' && raw.id.trim().length > 0 && !isForbiddenKey(raw.id.trim())
        ? sanitizeText(raw.id.trim(), 64, true)
        : `saga-${nextSagaCounter++}`;

    return {
      ok: true,
      saga: deepFreeze({
        id,
        questName: sanitizeText(raw.questName || '', CHRONICLES_NOTIFY_LIMITS.maxTitleChars, true),
        questDescription: sanitizeText(
          raw.questDescription || '',
          CHRONICLES_NOTIFY_LIMITS.maxTextChars,
          false,
        ),
        tasks,
        rewards: sanitizeText(raw.rewards || '', CHRONICLES_NOTIFY_LIMITS.maxTextChars, false),
        recipe: Boolean(raw.recipe),
        recipeOID,
        shareAmount,
        updatedAtMs: nowMs,
        status,
      }),
    };
  }

  function pushNotification(note) {
    if (!isPlainObject(note)) {
      return deepFreeze({ ok: false, error: 'invalidNotification', snapshot: buildSnapshot(currentNowMs) });
    }
    if (hasForbiddenOwnKey(note)) {
      return deepFreeze({ ok: false, error: 'forbiddenKey', snapshot: buildSnapshot(currentNowMs) });
    }
    const nowMs = readNow();
    pruneAt(nowMs);
    const hasExplicitTtl =
      Object.hasOwn(note, 'ttlMs') || Object.hasOwn(note, 'timeoutMs') || Object.hasOwn(note, 'timeout');
    let timeoutMs;
    if (Object.hasOwn(note, 'ttlMs')) {
      timeoutMs = note.ttlMs;
    } else if (Object.hasOwn(note, 'timeoutMs')) {
      timeoutMs = note.timeoutMs;
    } else if (Object.hasOwn(note, 'timeout')) {
      if (typeof note.timeout !== 'number' || !Number.isFinite(note.timeout) || note.timeout < 0) {
        return deepFreeze({ ok: false, error: 'invalidTimeout', snapshot: buildSnapshot(nowMs) });
      }
      timeoutMs = Math.round(note.timeout * 1000);
    } else if (!hasExplicitTtl) {
      timeoutMs = defaultTtlMs;
    }

    const res = addNotificationInternal(
      {
        ...note,
        timeoutMs,
      },
      nowMs,
    );
    if (!res.ok) {
      return deepFreeze({ ok: false, error: res.error, snapshot: buildSnapshot(nowMs) });
    }
    const snapshot = emit();
    return deepFreeze({ ok: true, notification: res.notification, snapshot });
  }

  function dismissNotification(id) {
    if (typeof id === 'string' && isForbiddenKey(id)) {
      return deepFreeze({ ok: false, error: 'forbiddenKey', snapshot: buildSnapshot(currentNowMs) });
    }
    if (typeof id === 'number' && !Number.isFinite(id)) {
      return deepFreeze({ ok: false, error: 'nonFinite', snapshot: buildSnapshot(currentNowMs) });
    }
    if (typeof id !== 'string' && typeof id !== 'number') {
      return deepFreeze({ ok: false, error: 'invalidId', snapshot: buildSnapshot(currentNowMs) });
    }
    const nowMs = readNow();
    const before = notifications.length;
    notifications = notifications.filter((entry) => entry.id !== id && entry.sequenceId !== id);
    const removed = before - notifications.length;
    if (removed === 0) {
      return deepFreeze({ ok: false, removed: 0, snapshot: buildSnapshot(nowMs) });
    }
    const snapshot = emit();
    return deepFreeze({ ok: true, removed, snapshot });
  }

  function clearNotifications() {
    const nowMs = readNow();
    const removed = notifications.length;
    notifications = [];
    const snapshot = removed > 0 ? emit() : buildSnapshot(nowMs);
    return deepFreeze({ ok: true, removed, snapshot });
  }

  function saveSagaDraft(draft) {
    const nowMs = readNow();
    const res = normalizeSaga(draft, 'draft', nowMs);
    if (!res.ok) {
      return deepFreeze({ ok: false, error: res.error, snapshot: buildSnapshot(nowMs) });
    }
    sagaDraft = res.saga;
    const snapshot = emit();
    return deepFreeze({ ok: true, draft: res.saga, snapshot });
  }

  function submitRating(rating, comment = '') {
    const nowMs = readNow();
    if (typeof rating !== 'number' || !Number.isFinite(rating)) {
      return deepFreeze({ ok: false, error: 'invalidRating', snapshot: buildSnapshot(nowMs) });
    }
    const rounded = Math.trunc(rating);
    if (
      rounded !== rating ||
      rounded < CHRONICLES_RATING_BOUNDS.min ||
      rounded > CHRONICLES_RATING_BOUNDS.max
    ) {
      return deepFreeze({ ok: false, error: 'ratingOutOfRange', snapshot: buildSnapshot(nowMs) });
    }
    if (comment !== undefined && comment !== null && typeof comment !== 'string') {
      return deepFreeze({ ok: false, error: 'invalidComment', snapshot: buildSnapshot(nowMs) });
    }
    const id = `rating-${nextRatingCounter}`;
    nextRatingCounter += 1;
    const entry = Object.freeze({
      id,
      title: ratingWindow.title || 'Chronicle Rating',
      rating: rounded,
      comment: sanitizeText(comment || '', CHRONICLES_NOTIFY_LIMITS.maxCommentChars, false),
      submittedAtMs: nowMs,
      source: 'user',
    });
    pushBounded(ratingHistory, entry, maxRatings);
    ratingWindow = {
      ...ratingWindow,
      open: false,
      lastRating: rounded,
      lastFinishedCode: rounded,
      finishedAtMs: nowMs,
    };
    const snapshot = emit();
    return deepFreeze({ ok: true, entry, snapshot });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg)) {
      return deepFreeze({ applied: false, error: 'invalidMessage' });
    }
    if (hasForbiddenOwnKey(msg)) {
      return deepFreeze({ applied: false, error: 'forbiddenKey' });
    }
    if (typeof msg.type !== 'string' || !msg.type || isForbiddenKey(msg.type)) {
      return deepFreeze({ applied: false, error: 'invalidMessageType' });
    }

    const nowMs = readNow();
    pruneAt(nowMs);

    switch (msg.type) {
      case 'ClientNotificationBoxMessage': {
        const channel = normalizeInt32(msg.channel, NOTIFICATION_CHANNELS.NC_HELP);
        const sequenceId = normalizeInt32(msg.sequenceId, 0);
        if (channel === null || sequenceId === null) {
          return deepFreeze({ applied: false, error: 'nonFinite' });
        }
        if (channel === NOTIFICATION_CHANNELS.NC_SPECIAL_CANCEL_ALL) {
          notifications = [];
          const snapshot = emit();
          return deepFreeze({ applied: true, type: msg.type, action: 'cancelAll', snapshot });
        }
        if (channel === NOTIFICATION_CHANNELS.NC_SPECIAL_CANCEL) {
          const before = notifications.length;
          notifications = notifications.filter((n) => n.sequenceId !== sequenceId);
          const snapshot = notifications.length !== before ? emit() : buildSnapshot(nowMs);
          return deepFreeze({
            applied: true,
            type: msg.type,
            action: 'cancel',
            removed: before - notifications.length,
            snapshot,
          });
        }
        if (typeof msg.timeout !== 'number' || !Number.isFinite(msg.timeout) || msg.timeout < 0) {
          return deepFreeze({ applied: false, error: 'nonFinite' });
        }
        const res = addNotificationInternal(
          {
            source: 'ClientNotificationBoxMessage',
            sequenceId,
            player: msg.player,
            contents: msg.contents,
            useNotificationIcon: msg.useNotificationIcon,
            iconStyle: msg.iconStyle,
            timeoutMs: msg.timeout === 0 ? 0 : Math.round(msg.timeout * 1000),
            channel,
            sound: msg.sound,
          },
          nowMs,
        );
        if (!res.ok) return deepFreeze({ applied: false, error: res.error });
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, notification: res.notification, snapshot });
      }

      case 'CM_createSaga': {
        const res = normalizeSaga(msg, 'received', nowMs);
        if (!res.ok) return deepFreeze({ applied: false, error: res.error });
        pushBounded(sagas, res.saga, maxSagas);
        addNotificationInternal(
          {
            source: 'CM_createSaga',
            title: 'Chronicle Created',
            contents: res.saga.questName || 'New chronicle saga',
            severity: 'quest',
            timeoutMs: defaultTtlMs,
          },
          nowMs,
        );
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, saga: res.saga, snapshot });
      }

      case 'CM_openRatingWindow': {
        const title = sanitizeText(msg.title || '', CHRONICLES_NOTIFY_LIMITS.maxTitleChars, true);
        const description = sanitizeText(
          msg.description || '',
          CHRONICLES_NOTIFY_LIMITS.maxTextChars,
          false,
        );
        ratingWindow = {
          ...ratingWindow,
          open: true,
          title,
          description,
          openedAtMs: nowMs,
        };
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, ratingWindow: snapshot.ratingWindow, snapshot });
      }

      case 'CM_ratingFinished': {
        const value = normalizeInt32(msg.value, 0);
        if (value === null) return deepFreeze({ applied: false, error: 'nonFinite' });
        const id = `rating-${nextRatingCounter}`;
        nextRatingCounter += 1;
        const entry = Object.freeze({
          id,
          title: ratingWindow.title || 'Chronicle Rating',
          rating: value,
          comment: '',
          submittedAtMs: nowMs,
          source: 'wire',
        });
        pushBounded(ratingHistory, entry, maxRatings);
        ratingWindow = {
          ...ratingWindow,
          open: false,
          lastFinishedCode: value,
          lastRating:
            value >= CHRONICLES_RATING_BOUNDS.min && value <= CHRONICLES_RATING_BOUNDS.max
              ? value
              : ratingWindow.lastRating,
          finishedAtMs: nowMs,
        };
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, entry, snapshot });
      }

      case 'ChatSystemMessage': {
        const flags = normalizeInt32(msg.flags, CHAT_SYSTEM_FLAGS.PERSONAL);
        if (flags === null) return deepFreeze({ applied: false, error: 'nonFinite' });
        const isBroadcast =
          msg.isBroadcast !== undefined
            ? Boolean(msg.isBroadcast)
            : (flags & CHAT_SYSTEM_FLAGS.BROADCAST) !== 0;
        const isChatBoxOnly =
          msg.isChatBoxOnly !== undefined
            ? Boolean(msg.isChatBoxOnly)
            : (flags & CHAT_SYSTEM_FLAGS.F_chatBoxOnly) !== 0;
        const isQuest =
          msg.isQuest !== undefined
            ? Boolean(msg.isQuest)
            : (flags & CHAT_SYSTEM_FLAGS.F_quest) !== 0;
        const messageText = sanitizeText(msg.message || '', CHRONICLES_NOTIFY_LIMITS.maxTextChars, false);
        const category = isQuest
          ? 'quest'
          : isBroadcast
            ? 'news'
            : CREDITS_NOTICE_RE.test(messageText)
              ? 'credits'
              : 'system';

        const newsRes = addNewsInternal(
          {
            source: 'ChatSystemMessage',
            category,
            message: messageText,
            outOfBand: msg.outOfBand,
            flags,
            isBroadcast,
            isChatBoxOnly,
            isQuest,
          },
          nowMs,
        );
        if (!newsRes.ok) return deepFreeze({ applied: false, error: newsRes.error });

        let creditsEntry = null;
        if (CREDITS_NOTICE_RE.test(messageText)) {
          const creditsRes = addCreditsNoticeInternal('ChatSystemMessage', messageText, null, nowMs);
          if (creditsRes.ok) creditsEntry = creditsRes.credits;
        }

        if ((isBroadcast || isQuest) && !isChatBoxOnly && messageText) {
          addNotificationInternal(
            {
              source: 'ChatSystemMessage',
              title: isQuest ? 'Quest Notice' : 'Broadcast',
              contents: messageText,
              severity: isQuest ? 'quest' : 'broadcast',
              timeoutMs: defaultTtlMs,
            },
            nowMs,
          );
        }

        const snapshot = emit();
        return deepFreeze({
          applied: true,
          type: msg.type,
          news: newsRes.news,
          credits: creditsEntry,
          snapshot,
        });
      }

      case 'NewbieTutorialHighlightUIElement': {
        const res = addHighlightInternal(msg.widgetPath, msg.time, nowMs);
        if (!res.ok) return deepFreeze({ applied: false, error: res.error });
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, highlight: res.highlight, snapshot });
      }

      case 'CM_commPlayer': {
        const senderId = normalizeNetworkId(msg.id ?? msg.senderId, '0');
        if (senderId === null) return deepFreeze({ applied: false, error: 'invalidPlayer' });
        const text = sanitizeText(msg.text || '', CHRONICLES_NOTIFY_LIMITS.maxTextChars, false);
        const newsRes = addNewsInternal(
          {
            source: 'CM_commPlayer',
            category: 'comm',
            message: text,
            senderId,
            isBroadcast: false,
            isChatBoxOnly: false,
            isQuest: false,
          },
          nowMs,
        );
        if (text) {
          addNotificationInternal(
            {
              source: 'CM_commPlayer',
              player: senderId,
              title: 'Comm Message',
              contents: text,
              severity: 'info',
              timeoutMs: defaultTtlMs,
            },
            nowMs,
          );
        }
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, news: newsRes.news, snapshot });
      }

      case 'ConGenericMessage': {
        const text = sanitizeText(msg.msg || '', CHRONICLES_NOTIFY_LIMITS.maxTextChars, false);
        if (!text) return deepFreeze({ applied: false, error: 'emptyMessage' });
        const newsRes = addNewsInternal(
          {
            source: 'ConGenericMessage',
            category: 'console',
            message: text,
          },
          nowMs,
        );
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, news: newsRes.news, snapshot });
      }

      case 'NewsNotice': {
        const newsRes = addNewsInternal(
          {
            source: msg.source || 'news',
            category: msg.category || 'news',
            message: msg.message || msg.text || '',
            outOfBand: msg.outOfBand || '',
            isBroadcast: true,
          },
          nowMs,
        );
        if (!newsRes.ok) return deepFreeze({ applied: false, error: newsRes.error });
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, news: newsRes.news, snapshot });
      }

      case 'CreditsNotice': {
        const creditsRes = addCreditsNoticeInternal(
          msg.source || 'credits',
          msg.text || msg.message || '',
          msg.amount,
          nowMs,
        );
        if (!creditsRes.ok) return deepFreeze({ applied: false, error: creditsRes.error });
        const snapshot = emit();
        return deepFreeze({ applied: true, type: msg.type, credits: creditsRes.credits, snapshot });
      }

      default:
        return deepFreeze({ applied: false, error: 'unsupported' });
    }
  }

  function applyPacket(bytes) {
    if (!(bytes instanceof Uint8Array)) {
      return deepFreeze({ applied: false, error: 'protocol' });
    }
    try {
      if (bytes.buffer?.detached || bytes.byteLength < 6) {
        return deepFreeze({ applied: false, error: 'protocol' });
      }
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const memberCount = view.getUint16(0, true);
      const cmd = view.getUint32(2, true);

      if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        if (memberCount !== 5 || bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
          return deepFreeze({ applied: false, error: 'protocol' });
        }
        const code = view.getInt32(10, true);
        const value = view.getFloat32(22, true);
        if (!Number.isFinite(value)) {
          return deepFreeze({ applied: false, error: 'nonFinite' });
        }
        const payload = bytes.subarray(OBJ_CONTROLLER_HEADER_BYTES);
        const decoded = parseParityControllerPayload(code, payload);
        if (!decoded) {
          return deepFreeze({ applied: false, error: 'unsupported' });
        }
        return applyMessage(decoded);
      }

      const decoded = parseParityMessage(bytes);
      if (!decoded) {
        return deepFreeze({ applied: false, error: 'unsupported' });
      }
      return applyMessage(decoded);
    } catch {
      return deepFreeze({ applied: false, error: 'protocol' });
    }
  }

  function tick(nowMs) {
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      return deepFreeze({
        ok: false,
        error: 'nonFinite',
        nowMs: currentNowMs,
        expiredNotifications: 0,
        expiredHighlights: 0,
        snapshot: buildSnapshot(currentNowMs),
      });
    }
    const nextNow = Math.max(currentNowMs, Math.trunc(nowMs));
    currentNowMs = nextNow;
    const { expiredNotes, expiredHl } = pruneAt(nextNow);
    const snapshot =
      expiredNotes > 0 || expiredHl > 0 ? emit() : buildSnapshot(nextNow);
    return deepFreeze({
      ok: true,
      nowMs: nextNow,
      expiredNotifications: expiredNotes,
      expiredHighlights: expiredHl,
      snapshot,
    });
  }

  function getSnapshot(nowMs) {
    return buildSnapshot(nowMs);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers) {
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
    nextNoteCounter = 1;
    nextHighlightCounter = 1;
    nextSagaCounter = 1;
    nextRatingCounter = 1;
    nextNewsCounter = 1;
    nextCreditsCounter = 1;
    expiredNotificationsTotal = 0;
    expiredHighlightsTotal = 0;
    notifications = [];
    highlights = [];
    sagas = [];
    sagaDraft = createEmptyDraft();
    ratingWindow = createEmptyRatingWindow();
    ratingHistory = [];
    news = [];
    credits = [];
    return emit();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    tick,
    pushNotification,
    dismissNotification,
    submitRating,
    saveSagaDraft,
    clearNotifications,
    getSnapshot,
    subscribe,
    reset,
  });
}

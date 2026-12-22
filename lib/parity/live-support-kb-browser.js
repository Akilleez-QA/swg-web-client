// Live Support Tickets, CSR Status & Knowledge Base Browser runtime.
// Wires all Customer Service wire codecs and SupportTicketModel from
// lib/parity/group-quest-messages.js, HeartBeat from lib/parity/client-misc-messages.js,
// and canonical dispatch from lib/parity/index.js.
//
// Pure, zero-host-path ESM: zero DOM globals, zero Node built-ins, Uint8Array only.

import { parseParityMessage, getParityWireOwner } from './index.js';
import {
  GROUP_QUEST_MESSAGE_NAMES,
  SupportTicketModel,
  encodeRequestCategoriesMessage,
  encodeCreateTicketMessage,
  encodeCancelTicketMessage,
  encodeAppendCommentMessage,
  encodeGetTicketsMessage,
  encodeGetCommentsMessage,
  encodeNewTicketActivityMessage,
  encodeSearchKnowledgeBaseMessage,
  encodeGetArticleMessage,
  parseGroupQuestMessage,
  parseRequestCategoriesMessage,
  parseRequestCategoriesResponseMessage,
  parseCreateTicketMessage,
  parseCreateTicketResponseMessage,
  parseCancelTicketMessage,
  parseCancelTicketResponseMessage,
  parseAppendCommentMessage,
  parseAppendCommentResponseMessage,
  parseGetTicketsMessage,
  parseGetTicketsResponseMessage,
  parseGetCommentsMessage,
  parseGetCommentsResponseMessage,
  parseNewTicketActivityMessage,
  parseNewTicketActivityResponseMessage,
  parseSearchKnowledgeBaseMessage,
  parseSearchKnowledgeBaseResponseMessage,
  parseGetArticleMessage,
  parseGetArticleResponseMessage,
} from './group-quest-messages.js';
import {
  encodeHeartBeat,
  parseHeartBeat,
} from './client-misc-messages.js';

export const SUPPORT_KB_LIMITS = Object.freeze({
  maxTickets: 1024,
  maxCommentTickets: 1024,
  maxCommentsPerTicket: 1024,
  maxCategories: 4096,
  maxCategoryDepth: 16,
  maxSearchResults: 256,
  maxArticles: 64,
  maxPendingRequests: 64,
  maxSubscribers: 64,
  maxCharacterNameLength: 64,
  maxDetailsLength: 4096,
  maxHiddenDetailsLength: 4096,
  maxCommentLength: 2048,
  maxLanguageLength: 16,
  maxQueryLength: 256,
  maxArticleIdLength: 128,
  maxArticleBodyLength: 32768,
});

export const SUPPORT_KB_MESSAGE_NAMES = Object.freeze([
  ...GROUP_QUEST_MESSAGE_NAMES,
  'HeartBeat',
]);

const SUPPORT_KB_MESSAGE_SET = new Set(SUPPORT_KB_MESSAGE_NAMES);

const CS_PARSERS_BY_NAME = new Map([
  ['RequestCategoriesMessage', parseRequestCategoriesMessage],
  ['RequestCategoriesResponseMessage', parseRequestCategoriesResponseMessage],
  ['CreateTicketMessage', parseCreateTicketMessage],
  ['CreateTicketResponseMessage', parseCreateTicketResponseMessage],
  ['CancelTicketMessage', parseCancelTicketMessage],
  ['CancelTicketResponseMessage', parseCancelTicketResponseMessage],
  ['AppendCommentMessage', parseAppendCommentMessage],
  ['AppendCommentResponseMessage', parseAppendCommentResponseMessage],
  ['GetTicketsMessage', parseGetTicketsMessage],
  ['GetTicketsResponseMessage', parseGetTicketsResponseMessage],
  ['GetCommentsMessage', parseGetCommentsMessage],
  ['GetCommentsResponseMessage', parseGetCommentsResponseMessage],
  ['NewTicketActivityMessage', parseNewTicketActivityMessage],
  ['NewTicketActivityResponseMessage', parseNewTicketActivityResponseMessage],
  ['SearchKnowledgeBaseMessage', parseSearchKnowledgeBaseMessage],
  ['SearchKnowledgeBaseResponseMessage', parseSearchKnowledgeBaseResponseMessage],
  ['GetArticleMessage', parseGetArticleMessage],
  ['GetArticleResponseMessage', parseGetArticleResponseMessage],
  ['HeartBeat', parseHeartBeat],
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const LINE_CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const RESPONSE_ACTION_KEYS = Object.freeze([
  'categories',
  'create',
  'cancel',
  'appendComment',
  'tickets',
  'comments',
  'search',
  'article',
]);

const VALID_TICKET_STATUS_FILTERS = new Set(['all', 'open', 'closed']);

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return FORBIDDEN_KEYS.has(value) || FORBIDDEN_KEYS.has(trimmed) || FORBIDDEN_KEYS.has(trimmed.toLowerCase());
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Reflect.ownKeys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (typeof k === 'string' && isForbiddenKey(k)) return true;
  }
  return false;
}

function isUint32(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function isInt32(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= -0x80000000 && value <= 0x7fffffff;
}

function isInt16(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= -0x8000 && value <= 0x7fff;
}

function clampPositiveInt(value, fallback, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
    return fallback;
  }
  return value > max ? max : value;
}

function isByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function toUint8View(bytes) {
  if (!isByteView(bytes)) {
    throw new TypeError('Expected non-detached Uint8Array');
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function toWellFormedString(value) {
  if (typeof value !== 'string') return '';
  return typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
}

function sanitizeLine(value, maxLen) {
  if (typeof value !== 'string' || !value) return '';
  const cleaned = toWellFormedString(value)
    .replace(/[\t\r\n]+/g, ' ')
    .replace(LINE_CONTROL_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeMultiline(value, maxLen) {
  if (typeof value !== 'string' || !value) return '';
  const cleaned = toWellFormedString(value)
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_AND_BIDI_RE, '');
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeIdString(value, maxLen) {
  if (typeof value !== 'string') return null;
  const trimmed = sanitizeLine(value, maxLen);
  if (!trimmed || isForbiddenKey(trimmed)) return null;
  return trimmed;
}

function normalizeModifiedDate(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '0';
    if (!/^-?\d{1,20}$/.test(trimmed)) return null;
    return trimmed;
  }
  return '0';
}

function sanitizeCategoryNode(node, depth, budget, maxCategories, maxDepth) {
  if (!isPlainObject(node) || hasForbiddenOwnKey(node)) return null;
  if (depth > maxDepth) return null;
  budget.count += 1;
  if (budget.count > maxCategories) return null;

  if (typeof node.categoryName !== 'string' || !isInt32(node.categoryId)) return null;
  if (typeof node.isBugType !== 'boolean' || typeof node.isServiceType !== 'boolean') return null;
  if (!Array.isArray(node.subCategories)) return null;

  const subs = [];
  for (let i = 0; i < node.subCategories.length; i += 1) {
    if (!Object.hasOwn(node.subCategories, i)) return null;
    const child = sanitizeCategoryNode(node.subCategories[i], depth + 1, budget, maxCategories, maxDepth);
    if (!child) return null;
    subs.push(child);
  }

  return {
    categoryName: sanitizeLine(node.categoryName, 128),
    categoryId: node.categoryId,
    subCategories: subs,
    isBugType: node.isBugType,
    isServiceType: node.isServiceType,
  };
}

function freezeCategoryTree(node) {
  const frozenSubs = Object.freeze(node.subCategories.map(freezeCategoryTree));
  return Object.freeze({
    categoryName: node.categoryName,
    categoryId: node.categoryId,
    subCategories: frozenSubs,
    isBugType: node.isBugType,
    isServiceType: node.isServiceType,
  });
}

function flattenCategories(categories, depth = 0, parentId = null, out = []) {
  for (let i = 0; i < categories.length; i += 1) {
    const cat = categories[i];
    out.push(Object.freeze({
      categoryId: cat.categoryId,
      categoryName: cat.categoryName,
      depth,
      parentId,
      isBugType: cat.isBugType,
      isServiceType: cat.isServiceType,
      hasSubCategories: cat.subCategories.length > 0,
    }));
    if (cat.subCategories.length > 0) {
      flattenCategories(cat.subCategories, depth + 1, cat.categoryId, out);
    }
  }
  return out;
}

function pushBounded(list, item, maxLen) {
  if (list.length >= maxLen) {
    list.shift();
  }
  list.push(item);
}

function setBoundedMap(map, key, value, maxLen) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxLen) {
    map.delete(map.keys().next().value);
  }
  map.set(key, value);
}

function freezeObjectShallow(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  return Object.freeze({ ...obj });
}

function createEmptyFilter() {
  return {
    query: '',
    status: 'all',
    unreadOnly: false,
    categoryId: null,
    bugOnly: false,
    serviceOnly: false,
  };
}

function createEmptyStats() {
  return {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    messagesApplied: 0,
    messagesIgnored: 0,
    messagesInvalid: 0,
    lastMessageType: null,
    heartbeatsReceived: 0,
  };
}

function parseCsMessageByFallback(bytes) {
  if (!isByteView(bytes) || bytes.byteLength < 6) return undefined;
  const parsed = parseGroupQuestMessage(bytes);
  if (parsed) return parsed;
  try {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);
    if (memberCount === 1 && bytes.byteLength === 6 && getParityWireOwner(cmd) === 'client-misc-messages') {
      const parser = CS_PARSERS_BY_NAME.get('HeartBeat');
      if (parser) return parser(bytes);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Create a live Customer Service ticket, CSR heartbeat status, and Knowledge Base
 * browser runtime backed by lib/parity/group-quest-messages.js,
 * lib/parity/client-misc-messages.js, and lib/parity/index.js.
 */
export function createSupportKbBrowserRuntime(opts = {}) {
  const options = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};

  const maxTickets = clampPositiveInt(options.maxTickets, SUPPORT_KB_LIMITS.maxTickets, SUPPORT_KB_LIMITS.maxTickets);
  const maxCommentTickets = clampPositiveInt(options.maxCommentTickets, SUPPORT_KB_LIMITS.maxCommentTickets, SUPPORT_KB_LIMITS.maxCommentTickets);
  const maxCommentsPerTicket = clampPositiveInt(options.maxCommentsPerTicket, SUPPORT_KB_LIMITS.maxCommentsPerTicket, SUPPORT_KB_LIMITS.maxCommentsPerTicket);
  const maxCategories = clampPositiveInt(options.maxCategories, SUPPORT_KB_LIMITS.maxCategories, SUPPORT_KB_LIMITS.maxCategories);
  const maxCategoryDepth = clampPositiveInt(options.maxCategoryDepth, SUPPORT_KB_LIMITS.maxCategoryDepth, SUPPORT_KB_LIMITS.maxCategoryDepth);
  const maxSearchResults = clampPositiveInt(options.maxSearchResults, SUPPORT_KB_LIMITS.maxSearchResults, SUPPORT_KB_LIMITS.maxSearchResults);
  const maxArticles = clampPositiveInt(options.maxArticles, SUPPORT_KB_LIMITS.maxArticles, SUPPORT_KB_LIMITS.maxArticles);
  const maxPendingRequests = clampPositiveInt(options.maxPendingRequests, SUPPORT_KB_LIMITS.maxPendingRequests, SUPPORT_KB_LIMITS.maxPendingRequests);
  const maxSubscribers = clampPositiveInt(options.maxSubscribers, SUPPORT_KB_LIMITS.maxSubscribers, SUPPORT_KB_LIMITS.maxSubscribers);

  const defaultCharacterName = sanitizeLine(options.characterName ?? '', SUPPORT_KB_LIMITS.maxCharacterNameLength);
  const defaultLanguage = sanitizeLine(options.language ?? 'en', SUPPORT_KB_LIMITS.maxLanguageLength) || 'en';
  const defaultStationId = isUint32(options.stationId) ? options.stationId : 0;
  const nowFn = typeof options.now === 'function' ? options.now : () => 0;

  let model = new SupportTicketModel({
    maxTickets,
    maxCommentTickets,
    maxCommentsPerTicket,
  });

  let selectedTicketId = null;
  let selectedCategoryId = null;
  let selectedArticleId = null;
  let pendingArticleId = null;
  let searchFilter = createEmptyFilter();
  let lastSearchQuery = '';
  let lastLanguage = defaultLanguage;
  let csrStatus = 'offline';
  let heartbeatCount = 0;
  let lastHeartbeatAt = null;
  let articlesById = new Map();
  let pendingCreates = [];
  let pendingCancels = [];
  let pendingComments = [];
  let lastTicketPage = null;
  let stats = createEmptyStats();

  const listeners = new Set();

  function readNow() {
    try {
      const val = nowFn();
      return typeof val === 'number' && Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }

  function buildCategoryLookup(categories) {
    const byId = new Map();
    const visit = (nodes) => {
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        byId.set(node.categoryId, node);
        if (node.subCategories.length > 0) visit(node.subCategories);
      }
    };
    visit(categories);
    return byId;
  }

  function ticketMatchesFilter(ticket, categoryById) {
    if (searchFilter.status === 'open' && ticket.closed) return false;
    if (searchFilter.status === 'closed' && !ticket.closed) return false;
    if (searchFilter.unreadOnly && ticket.read) return false;
    if (searchFilter.categoryId !== null) {
      if (ticket.categoryId !== searchFilter.categoryId && ticket.subCategoryId !== searchFilter.categoryId) {
        return false;
      }
    }
    if (searchFilter.bugOnly || searchFilter.serviceOnly) {
      const cat = categoryById.get(ticket.subCategoryId) ?? categoryById.get(ticket.categoryId) ?? null;
      if (searchFilter.bugOnly && !cat?.isBugType) return false;
      if (searchFilter.serviceOnly && !cat?.isServiceType) return false;
    }
    if (searchFilter.query) {
      const needle = searchFilter.query.toLowerCase();
      const cat = categoryById.get(ticket.categoryId);
      const sub = categoryById.get(ticket.subCategoryId);
      const hay = [
        String(ticket.ticketId),
        ticket.characterName,
        ticket.details,
        cat?.categoryName ?? '',
        sub?.categoryName ?? '',
      ].join(' ').toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  }

  function resolveArticleTitle(articleId, searchResults) {
    for (let i = 0; i < searchResults.length; i += 1) {
      if (searchResults[i].id === articleId) return searchResults[i].title;
    }
    return articleId;
  }

  function getSnapshot() {
    const rawCategories = model.getCategories();
    const frozenCategories = Object.freeze(rawCategories.map(freezeCategoryTree));
    const flatList = flattenCategories(frozenCategories);
    const frozenFlatCategories = Object.freeze(flatList);
    const categoryById = buildCategoryLookup(frozenCategories);

    const selectedCategory = selectedCategoryId !== null
      ? (categoryById.get(selectedCategoryId) ?? null)
      : null;

    const rawTickets = model.getTickets({ includeClosed: true, unreadOnly: false });
    const filteredTickets = [];
    const commentsByTicketArr = [];
    let openCount = 0;
    let unreadCount = 0;

    for (let i = 0; i < rawTickets.length; i += 1) {
      const t = rawTickets[i];
      if (!t.closed) openCount += 1;
      if (!t.read) unreadCount += 1;

      const rawComments = model.getComments(t.ticketId);
      const frozenComments = Object.freeze(
        rawComments.map((c) => Object.freeze({
          ticketId: c.ticketId,
          commentId: c.commentId,
          fromCsr: Boolean(c.fromCsr),
          comment: sanitizeMultiline(c.comment, SUPPORT_KB_LIMITS.maxCommentLength),
          commentorName: sanitizeLine(c.commentorName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
        })),
      );
      commentsByTicketArr.push(Object.freeze({
        ticketId: t.ticketId,
        comments: frozenComments,
      }));

      if (ticketMatchesFilter(t, categoryById)) {
        const cat = categoryById.get(t.categoryId);
        const sub = categoryById.get(t.subCategoryId);
        filteredTickets.push(Object.freeze({
          ticketId: t.ticketId,
          categoryId: t.categoryId,
          subCategoryId: t.subCategoryId,
          categoryName: cat?.categoryName ?? '',
          subCategoryName: sub?.categoryName ?? '',
          characterName: sanitizeLine(t.characterName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
          details: sanitizeMultiline(t.details, SUPPORT_KB_LIMITS.maxDetailsLength),
          language: sanitizeLine(t.language, SUPPORT_KB_LIMITS.maxLanguageLength),
          modifiedDate: String(t.modifiedDate ?? '0'),
          read: Boolean(t.read),
          closed: Boolean(t.closed),
          status: t.closed ? 'closed' : 'open',
          commentCount: frozenComments.length,
        }));
      }
    }

    let selectedTicket = null;
    if (selectedTicketId !== null) {
      for (let i = 0; i < rawTickets.length; i += 1) {
        if (rawTickets[i].ticketId === selectedTicketId) {
          const t = rawTickets[i];
          const cat = categoryById.get(t.categoryId);
          const sub = categoryById.get(t.subCategoryId);
          const cList = model.getComments(t.ticketId);
          selectedTicket = Object.freeze({
            ticketId: t.ticketId,
            categoryId: t.categoryId,
            subCategoryId: t.subCategoryId,
            categoryName: cat?.categoryName ?? '',
            subCategoryName: sub?.categoryName ?? '',
            characterName: sanitizeLine(t.characterName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
            details: sanitizeMultiline(t.details, SUPPORT_KB_LIMITS.maxDetailsLength),
            language: sanitizeLine(t.language, SUPPORT_KB_LIMITS.maxLanguageLength),
            modifiedDate: String(t.modifiedDate ?? '0'),
            read: Boolean(t.read),
            closed: Boolean(t.closed),
            status: t.closed ? 'closed' : 'open',
            commentCount: cList.length,
          });
          break;
        }
      }
    }

    const selectedComments = selectedTicketId !== null
      ? Object.freeze(
        model.getComments(selectedTicketId).map((c) => Object.freeze({
          ticketId: c.ticketId,
          commentId: c.commentId,
          fromCsr: Boolean(c.fromCsr),
          comment: sanitizeMultiline(c.comment, SUPPORT_KB_LIMITS.maxCommentLength),
          commentorName: sanitizeLine(c.commentorName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
        })),
      )
      : Object.freeze([]);

    const rawSearchResults = model.getSearchResults();
    const boundedResults = rawSearchResults.slice(0, maxSearchResults).map((entry) => Object.freeze({
      id: sanitizeLine(entry.id, SUPPORT_KB_LIMITS.maxArticleIdLength),
      title: sanitizeLine(entry.title, 256),
      matchPercent: isInt16(entry.matchPercent) ? entry.matchPercent : 0,
    }));
    const frozenSearchResults = Object.freeze(boundedResults);

    let selectedArticle = null;
    if (selectedArticleId !== null) {
      const cached = articlesById.get(selectedArticleId);
      if (cached) {
        selectedArticle = Object.freeze({
          id: cached.id,
          title: cached.title || resolveArticleTitle(cached.id, frozenSearchResults),
          body: cached.body,
          loadedAt: cached.loadedAt,
        });
      }
    }

    const rawActivity = model.getActivity();
    const lastResponsesObj = {};
    for (let i = 0; i < RESPONSE_ACTION_KEYS.length; i += 1) {
      const key = RESPONSE_ACTION_KEYS[i];
      const val = model.getLastResponse(key);
      lastResponsesObj[key] = val ? freezeObjectShallow(val) : null;
    }

    return Object.freeze({
      categories: frozenCategories,
      flatCategories: frozenFlatCategories,
      selectedCategoryId,
      selectedCategory,
      tickets: Object.freeze(filteredTickets),
      allTicketsCount: rawTickets.length,
      totalNumTickets: model.getTotalNumTickets(),
      openCount,
      unreadCount,
      selectedTicketId,
      selectedTicket,
      selectedComments,
      commentsByTicket: Object.freeze(commentsByTicketArr),
      searchFilter: Object.freeze({ ...searchFilter }),
      lastSearchQuery,
      lastLanguage,
      searchResults: frozenSearchResults,
      selectedArticleId,
      selectedArticle,
      articlesCount: articlesById.size,
      activity: Object.freeze({
        newActivity: Boolean(rawActivity.newActivity),
        ticketCount: Number.isInteger(rawActivity.ticketCount) && rawActivity.ticketCount >= 0
          ? rawActivity.ticketCount
          : 0,
      }),
      csrStatus,
      heartbeat: Object.freeze({
        count: heartbeatCount,
        lastAt: lastHeartbeatAt,
      }),
      pending: Object.freeze({
        creates: Object.freeze(pendingCreates.map(freezeObjectShallow)),
        cancels: Object.freeze(pendingCancels.map(freezeObjectShallow)),
        comments: Object.freeze(pendingComments.map(freezeObjectShallow)),
        articleId: pendingArticleId,
        ticketPage: lastTicketPage ? freezeObjectShallow(lastTicketPage) : null,
      }),
      lastResponses: Object.freeze(lastResponsesObj),
      stats: Object.freeze({ ...stats }),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snapshot = getSnapshot();
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch {
        // Isolate listener errors so runtime state stays consistent.
      }
    }
  }

  function applyMessageInternal(msg) {
    if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) {
      stats.messagesInvalid += 1;
      return false;
    }
    const { type } = msg;
    if (typeof type !== 'string' || isForbiddenKey(type)) {
      stats.messagesInvalid += 1;
      return false;
    }
    if (!SUPPORT_KB_MESSAGE_SET.has(type)) {
      stats.messagesIgnored += 1;
      return false;
    }

    switch (type) {
      case 'HeartBeat': {
        heartbeatCount += 1;
        lastHeartbeatAt = readNow();
        csrStatus = 'online';
        stats.heartbeatsReceived += 1;
        stats.messagesApplied += 1;
        stats.lastMessageType = 'HeartBeat';
        return true;
      }

      case 'RequestCategoriesMessage': {
        if (typeof msg.language !== 'string') {
          stats.messagesInvalid += 1;
          return false;
        }
        lastLanguage = sanitizeLine(msg.language, SUPPORT_KB_LIMITS.maxLanguageLength) || defaultLanguage;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'RequestCategoriesResponseMessage': {
        if (!isInt32(msg.result) || !Array.isArray(msg.categories)) {
          stats.messagesInvalid += 1;
          return false;
        }
        const budget = { count: 0 };
        const cleanCategories = [];
        for (let i = 0; i < msg.categories.length; i += 1) {
          if (!Object.hasOwn(msg.categories, i)) {
            stats.messagesInvalid += 1;
            return false;
          }
          const cat = sanitizeCategoryNode(msg.categories[i], 0, budget, maxCategories, maxCategoryDepth);
          if (!cat) {
            stats.messagesInvalid += 1;
            return false;
          }
          cleanCategories.push(cat);
        }
        model.apply({
          type,
          result: msg.result,
          categories: cleanCategories,
        });
        if (msg.result === 0) {
          csrStatus = 'online';
          if (selectedCategoryId !== null && !model.findCategory(selectedCategoryId)) {
            selectedCategoryId = null;
          }
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'CreateTicketMessage': {
        if (
          typeof msg.characterName !== 'string'
          || !isUint32(msg.category)
          || !isUint32(msg.subCategory)
          || typeof msg.details !== 'string'
          || typeof msg.hiddenDetails !== 'string'
          || typeof msg.harassingPlayerName !== 'string'
          || typeof msg.language !== 'string'
          || !isUint32(msg.stationId)
          || typeof msg.isBug !== 'boolean'
        ) {
          stats.messagesInvalid += 1;
          return false;
        }
        pushBounded(pendingCreates, {
          characterName: sanitizeLine(msg.characterName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
          category: msg.category,
          subCategory: msg.subCategory,
          details: sanitizeMultiline(msg.details, SUPPORT_KB_LIMITS.maxDetailsLength),
          language: sanitizeLine(msg.language, SUPPORT_KB_LIMITS.maxLanguageLength),
          stationId: msg.stationId,
          isBug: msg.isBug,
        }, maxPendingRequests);
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'CreateTicketResponseMessage': {
        if (!isInt32(msg.result) || !isUint32(msg.ticketId)) {
          stats.messagesInvalid += 1;
          return false;
        }
        model.apply({ type, result: msg.result, ticketId: msg.ticketId });
        csrStatus = 'online';
        if (pendingCreates.length > 0) {
          pendingCreates.shift();
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'CancelTicketMessage': {
        if (!isUint32(msg.ticketId) || typeof msg.comment !== 'string' || !isUint32(msg.stationId)) {
          stats.messagesInvalid += 1;
          return false;
        }
        pushBounded(pendingCancels, {
          ticketId: msg.ticketId,
          comment: sanitizeMultiline(msg.comment, SUPPORT_KB_LIMITS.maxCommentLength),
          stationId: msg.stationId,
        }, maxPendingRequests);
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'CancelTicketResponseMessage': {
        if (!isInt32(msg.result) || !isUint32(msg.ticketId)) {
          stats.messagesInvalid += 1;
          return false;
        }
        model.apply({ type, result: msg.result, ticketId: msg.ticketId });
        csrStatus = 'online';
        pendingCancels = pendingCancels.filter((entry) => entry.ticketId !== msg.ticketId);
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'AppendCommentMessage': {
        if (
          !isUint32(msg.ticketId)
          || typeof msg.characterName !== 'string'
          || typeof msg.comment !== 'string'
          || !isUint32(msg.stationId)
        ) {
          stats.messagesInvalid += 1;
          return false;
        }
        pushBounded(pendingComments, {
          ticketId: msg.ticketId,
          characterName: sanitizeLine(msg.characterName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
          comment: sanitizeMultiline(msg.comment, SUPPORT_KB_LIMITS.maxCommentLength),
          stationId: msg.stationId,
        }, maxPendingRequests);
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'AppendCommentResponseMessage': {
        if (!isInt32(msg.result) || !isUint32(msg.ticketId)) {
          stats.messagesInvalid += 1;
          return false;
        }
        model.apply({ type, result: msg.result, ticketId: msg.ticketId });
        csrStatus = 'online';
        const idx = pendingComments.findIndex((entry) => entry.ticketId === msg.ticketId);
        if (idx >= 0) pendingComments.splice(idx, 1);
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'GetTicketsMessage': {
        if (!isUint32(msg.start) || !isUint32(msg.count) || !isUint32(msg.stationId)) {
          stats.messagesInvalid += 1;
          return false;
        }
        lastTicketPage = {
          start: msg.start,
          count: msg.count,
          stationId: msg.stationId,
        };
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'GetTicketsResponseMessage': {
        if (!isInt32(msg.result) || !isUint32(msg.totalNumTickets) || !Array.isArray(msg.tickets)) {
          stats.messagesInvalid += 1;
          return false;
        }
        const cleanTickets = [];
        for (let i = 0; i < msg.tickets.length; i += 1) {
          if (!Object.hasOwn(msg.tickets, i)) {
            stats.messagesInvalid += 1;
            return false;
          }
          const t = msg.tickets[i];
          if (!isPlainObject(t) || hasForbiddenOwnKey(t)) {
            stats.messagesInvalid += 1;
            return false;
          }
          if (
            !isUint32(t.categoryId)
            || !isUint32(t.subCategoryId)
            || typeof t.characterName !== 'string'
            || typeof t.details !== 'string'
            || typeof t.language !== 'string'
            || !isUint32(t.ticketId)
            || typeof t.read !== 'boolean'
            || typeof t.closed !== 'boolean'
          ) {
            stats.messagesInvalid += 1;
            return false;
          }
          const modifiedDate = normalizeModifiedDate(t.modifiedDate);
          if (modifiedDate === null) {
            stats.messagesInvalid += 1;
            return false;
          }
          cleanTickets.push({
            categoryId: t.categoryId,
            subCategoryId: t.subCategoryId,
            characterName: sanitizeLine(t.characterName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
            details: sanitizeMultiline(t.details, SUPPORT_KB_LIMITS.maxDetailsLength),
            language: sanitizeLine(t.language, SUPPORT_KB_LIMITS.maxLanguageLength),
            ticketId: t.ticketId,
            modifiedDate,
            read: t.read,
            closed: t.closed,
          });
        }
        model.apply({
          type,
          result: msg.result,
          totalNumTickets: msg.totalNumTickets,
          tickets: cleanTickets,
        });
        if (msg.result === 0) {
          csrStatus = 'online';
          if (selectedTicketId !== null && !model.getTicket(selectedTicketId)) {
            selectedTicketId = null;
          }
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'GetCommentsMessage': {
        if (!isUint32(msg.ticketId)) {
          stats.messagesInvalid += 1;
          return false;
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'GetCommentsResponseMessage': {
        if (!isInt32(msg.result) || !Array.isArray(msg.comments)) {
          stats.messagesInvalid += 1;
          return false;
        }
        const cleanComments = [];
        for (let i = 0; i < msg.comments.length; i += 1) {
          if (!Object.hasOwn(msg.comments, i)) {
            stats.messagesInvalid += 1;
            return false;
          }
          const c = msg.comments[i];
          if (!isPlainObject(c) || hasForbiddenOwnKey(c)) {
            stats.messagesInvalid += 1;
            return false;
          }
          if (
            !isUint32(c.ticketId)
            || !isUint32(c.commentId)
            || typeof c.fromCsr !== 'boolean'
            || typeof c.comment !== 'string'
            || typeof c.commentorName !== 'string'
          ) {
            stats.messagesInvalid += 1;
            return false;
          }
          cleanComments.push({
            ticketId: c.ticketId,
            commentId: c.commentId,
            fromCsr: c.fromCsr,
            comment: sanitizeMultiline(c.comment, SUPPORT_KB_LIMITS.maxCommentLength),
            commentorName: sanitizeLine(c.commentorName, SUPPORT_KB_LIMITS.maxCharacterNameLength),
          });
        }
        model.apply({
          type,
          result: msg.result,
          comments: cleanComments,
        });
        if (msg.result === 0) {
          csrStatus = 'online';
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'NewTicketActivityMessage': {
        if (!isUint32(msg.stationId)) {
          stats.messagesInvalid += 1;
          return false;
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'NewTicketActivityResponseMessage': {
        if (typeof msg.newActivity !== 'boolean' || !isUint32(msg.ticketCount)) {
          stats.messagesInvalid += 1;
          return false;
        }
        model.apply({
          type,
          newActivity: msg.newActivity,
          ticketCount: msg.ticketCount,
        });
        csrStatus = 'online';
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'SearchKnowledgeBaseMessage': {
        if (typeof msg.searchString !== 'string' || typeof msg.language !== 'string') {
          stats.messagesInvalid += 1;
          return false;
        }
        lastSearchQuery = sanitizeLine(msg.searchString, SUPPORT_KB_LIMITS.maxQueryLength);
        lastLanguage = sanitizeLine(msg.language, SUPPORT_KB_LIMITS.maxLanguageLength) || defaultLanguage;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'SearchKnowledgeBaseResponseMessage': {
        if (!isInt32(msg.result) || !Array.isArray(msg.searchResults)) {
          stats.messagesInvalid += 1;
          return false;
        }
        const cleanResults = [];
        for (let i = 0; i < msg.searchResults.length; i += 1) {
          if (!Object.hasOwn(msg.searchResults, i)) {
            stats.messagesInvalid += 1;
            return false;
          }
          const entry = msg.searchResults[i];
          if (!isPlainObject(entry) || hasForbiddenOwnKey(entry)) {
            stats.messagesInvalid += 1;
            return false;
          }
          if (typeof entry.title !== 'string' || typeof entry.id !== 'string' || !isInt16(entry.matchPercent)) {
            stats.messagesInvalid += 1;
            return false;
          }
          const id = sanitizeIdString(entry.id, SUPPORT_KB_LIMITS.maxArticleIdLength);
          if (!id) {
            stats.messagesInvalid += 1;
            return false;
          }
          cleanResults.push({
            id,
            title: sanitizeLine(entry.title, 256),
            matchPercent: entry.matchPercent,
          });
        }
        model.apply({
          type,
          result: msg.result,
          searchResults: cleanResults.slice(0, maxSearchResults),
        });
        if (msg.result === 0) {
          csrStatus = 'online';
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'GetArticleMessage': {
        if (typeof msg.id !== 'string' || typeof msg.language !== 'string') {
          stats.messagesInvalid += 1;
          return false;
        }
        const cleanId = sanitizeIdString(msg.id, SUPPORT_KB_LIMITS.maxArticleIdLength);
        if (!cleanId) {
          stats.messagesInvalid += 1;
          return false;
        }
        pendingArticleId = cleanId;
        lastLanguage = sanitizeLine(msg.language, SUPPORT_KB_LIMITS.maxLanguageLength) || defaultLanguage;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'GetArticleResponseMessage': {
        if (!isInt32(msg.result) || typeof msg.article !== 'string') {
          stats.messagesInvalid += 1;
          return false;
        }
        const body = sanitizeMultiline(msg.article, SUPPORT_KB_LIMITS.maxArticleBodyLength);
        model.apply({
          type,
          result: msg.result,
          article: body,
        });
        const targetId = pendingArticleId ?? selectedArticleId ?? 'article';
        pendingArticleId = null;
        if (msg.result === 0) {
          csrStatus = 'online';
          const existingResults = model.getSearchResults();
          const title = resolveArticleTitle(targetId, existingResults);
          setBoundedMap(articlesById, targetId, {
            id: targetId,
            title,
            body,
            loadedAt: readNow(),
          }, maxArticles);
          if (selectedArticleId === null) {
            selectedArticleId = targetId;
          }
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      default:
        stats.messagesIgnored += 1;
        return false;
    }
  }

  function applyMessage(msg) {
    const applied = applyMessageInternal(msg);
    if (applied) {
      notify();
    }
    return applied;
  }

  function applyPacket(bytes) {
    if (!isByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsInvalid += 1;
      return false;
    }
    let decoded;
    try {
      decoded = parseParityMessage(bytes);
      if (!decoded) {
        decoded = parseCsMessageByFallback(bytes);
      }
    } catch {
      stats.packetsInvalid += 1;
      return false;
    }
    if (!decoded) {
      stats.packetsIgnored += 1;
      return false;
    }
    if (!SUPPORT_KB_MESSAGE_SET.has(decoded.type)) {
      stats.packetsIgnored += 1;
      return false;
    }
    const applied = applyMessageInternal(decoded);
    if (applied) {
      stats.packetsApplied += 1;
      notify();
      return true;
    }
    stats.packetsInvalid += 1;
    return false;
  }

  function selectTicket(id) {
    if (id === null) {
      if (selectedTicketId !== null) {
        selectedTicketId = null;
        notify();
      }
      return true;
    }
    if (!isUint32(id)) return false;
    selectedTicketId = id;
    notify();
    return true;
  }

  function selectCategory(id) {
    if (id === null) {
      if (selectedCategoryId !== null) {
        selectedCategoryId = null;
        notify();
      }
      return true;
    }
    if (!isInt32(id)) return false;
    selectedCategoryId = id;
    notify();
    return true;
  }

  function selectArticle(id) {
    if (id === null) {
      if (selectedArticleId !== null) {
        selectedArticleId = null;
        notify();
      }
      return true;
    }
    const cleanId = sanitizeIdString(id, SUPPORT_KB_LIMITS.maxArticleIdLength);
    if (!cleanId) return false;
    selectedArticleId = cleanId;
    notify();
    return true;
  }

  function setSearchFilter(filter) {
    if (typeof filter === 'string') {
      if (isForbiddenKey(filter)) {
        return Object.freeze({ ...searchFilter });
      }
      searchFilter = {
        ...searchFilter,
        query: sanitizeLine(filter, SUPPORT_KB_LIMITS.maxQueryLength),
      };
      notify();
      return Object.freeze({ ...searchFilter });
    }
    if (!isPlainObject(filter) || hasForbiddenOwnKey(filter)) {
      throw new TypeError('search filter must be a string or plain object without forbidden keys');
    }
    const next = { ...searchFilter };
    if (Object.hasOwn(filter, 'query')) {
      if (filter.query !== null && typeof filter.query !== 'string') {
        throw new TypeError('filter.query must be a string');
      }
      next.query = filter.query ? sanitizeLine(filter.query, SUPPORT_KB_LIMITS.maxQueryLength) : '';
    }
    if (Object.hasOwn(filter, 'status')) {
      if (typeof filter.status !== 'string' || !VALID_TICKET_STATUS_FILTERS.has(filter.status)) {
        throw new RangeError('filter.status must be "all", "open", or "closed"');
      }
      next.status = filter.status;
    }
    if (Object.hasOwn(filter, 'unreadOnly')) {
      if (typeof filter.unreadOnly !== 'boolean') {
        throw new TypeError('filter.unreadOnly must be a boolean');
      }
      next.unreadOnly = filter.unreadOnly;
    }
    if (Object.hasOwn(filter, 'categoryId')) {
      if (filter.categoryId !== null && !isInt32(filter.categoryId)) {
        throw new RangeError('filter.categoryId must be null or an int32');
      }
      next.categoryId = filter.categoryId;
    }
    if (Object.hasOwn(filter, 'bugOnly')) {
      if (typeof filter.bugOnly !== 'boolean') {
        throw new TypeError('filter.bugOnly must be a boolean');
      }
      next.bugOnly = filter.bugOnly;
    }
    if (Object.hasOwn(filter, 'serviceOnly')) {
      if (typeof filter.serviceOnly !== 'boolean') {
        throw new TypeError('filter.serviceOnly must be a boolean');
      }
      next.serviceOnly = filter.serviceOnly;
    }
    searchFilter = next;
    notify();
    return Object.freeze({ ...searchFilter });
  }

  function buildCreateTicket(draft) {
    if (!isPlainObject(draft) || hasForbiddenOwnKey(draft)) {
      throw new TypeError('ticket draft must be a plain object without forbidden keys');
    }
    const rawChar = Object.hasOwn(draft, 'characterName') ? draft.characterName : defaultCharacterName;
    if (typeof rawChar !== 'string') {
      throw new TypeError('characterName must be a string');
    }
    const characterName = sanitizeLine(rawChar, SUPPORT_KB_LIMITS.maxCharacterNameLength);
    if (!characterName || isForbiddenKey(characterName)) {
      throw new RangeError('characterName is required');
    }

    if (!isUint32(draft.category)) {
      throw new RangeError('category must be an unsigned 32-bit integer');
    }
    const subCategory = draft.subCategory === undefined ? 0 : draft.subCategory;
    if (!isUint32(subCategory)) {
      throw new RangeError('subCategory must be an unsigned 32-bit integer');
    }
    const stationId = draft.stationId === undefined ? defaultStationId : draft.stationId;
    if (!isUint32(stationId)) {
      throw new RangeError('stationId must be an unsigned 32-bit integer');
    }
    const isBug = draft.isBug === undefined ? false : draft.isBug;
    if (typeof isBug !== 'boolean') {
      throw new TypeError('isBug must be a boolean');
    }

    if (draft.details !== undefined && typeof draft.details !== 'string') {
      throw new TypeError('details must be a string');
    }
    const details = draft.details === undefined
      ? ''
      : sanitizeMultiline(draft.details, SUPPORT_KB_LIMITS.maxDetailsLength);
    if (draft.hiddenDetails !== undefined && typeof draft.hiddenDetails !== 'string') {
      throw new TypeError('hiddenDetails must be a string');
    }
    if (draft.harassingPlayerName !== undefined && typeof draft.harassingPlayerName !== 'string') {
      throw new TypeError('harassingPlayerName must be a string');
    }
    if (draft.language !== undefined && typeof draft.language !== 'string') {
      throw new TypeError('language must be a string');
    }

    const hiddenDetails = draft.hiddenDetails
      ? sanitizeMultiline(draft.hiddenDetails, SUPPORT_KB_LIMITS.maxHiddenDetailsLength)
      : '';
    const harassingPlayerName = draft.harassingPlayerName
      ? sanitizeLine(draft.harassingPlayerName, SUPPORT_KB_LIMITS.maxCharacterNameLength)
      : '';
    const language = draft.language
      ? sanitizeLine(draft.language, SUPPORT_KB_LIMITS.maxLanguageLength)
      : lastLanguage;

    const pkt = encodeCreateTicketMessage({
      characterName,
      category: draft.category,
      subCategory,
      details,
      hiddenDetails,
      harassingPlayerName,
      language,
      stationId,
      isBug,
    });

    pushBounded(pendingCreates, {
      characterName,
      category: draft.category,
      subCategory,
      details,
      language,
      stationId,
      isBug,
    }, maxPendingRequests);
    notify();
    return toUint8View(pkt);
  }

  function buildAddComment(ticketId, comment) {
    if (!isUint32(ticketId)) {
      throw new RangeError('ticketId must be an unsigned 32-bit integer');
    }
    let rawText = '';
    let rawChar = defaultCharacterName;
    let rawStation = defaultStationId;

    if (typeof comment === 'string') {
      rawText = comment;
    } else if (isPlainObject(comment) && !hasForbiddenOwnKey(comment)) {
      if (typeof comment.comment !== 'string') {
        throw new TypeError('comment.comment must be a string');
      }
      rawText = comment.comment;
      if (Object.hasOwn(comment, 'characterName')) {
        if (typeof comment.characterName !== 'string') {
          throw new TypeError('comment.characterName must be a string');
        }
        rawChar = comment.characterName;
      }
      if (Object.hasOwn(comment, 'stationId')) {
        if (!isUint32(comment.stationId)) {
          throw new RangeError('comment.stationId must be an unsigned 32-bit integer');
        }
        rawStation = comment.stationId;
      }
    } else {
      throw new TypeError('comment must be a string or plain object without forbidden keys');
    }

    const cleanComment = sanitizeMultiline(rawText, SUPPORT_KB_LIMITS.maxCommentLength).trim();
    if (!cleanComment) {
      throw new RangeError('comment cannot be empty');
    }
    const cleanChar = sanitizeLine(rawChar, SUPPORT_KB_LIMITS.maxCharacterNameLength);

    const pkt = encodeAppendCommentMessage({
      ticketId,
      characterName: cleanChar,
      comment: cleanComment,
      stationId: rawStation,
    });

    pushBounded(pendingComments, {
      ticketId,
      characterName: cleanChar,
      comment: cleanComment,
      stationId: rawStation,
    }, maxPendingRequests);
    notify();
    return toUint8View(pkt);
  }

  function buildCancelTicket(ticketId, reasonOrOpts) {
    if (!isUint32(ticketId)) {
      throw new RangeError('ticketId must be an unsigned 32-bit integer');
    }
    let comment = '';
    let stationId = defaultStationId;

    if (reasonOrOpts !== undefined) {
      if (typeof reasonOrOpts === 'string') {
        comment = sanitizeMultiline(reasonOrOpts, SUPPORT_KB_LIMITS.maxCommentLength);
      } else if (isPlainObject(reasonOrOpts) && !hasForbiddenOwnKey(reasonOrOpts)) {
        if (reasonOrOpts.comment !== undefined && typeof reasonOrOpts.comment !== 'string') {
          throw new TypeError('cancel comment must be a string');
        }
        if (reasonOrOpts.stationId !== undefined && !isUint32(reasonOrOpts.stationId)) {
          throw new RangeError('cancel stationId must be an unsigned 32-bit integer');
        }
        comment = reasonOrOpts.comment
          ? sanitizeMultiline(reasonOrOpts.comment, SUPPORT_KB_LIMITS.maxCommentLength)
          : '';
        stationId = reasonOrOpts.stationId ?? defaultStationId;
      } else {
        throw new TypeError('cancel options must be a string or plain object without forbidden keys');
      }
    }

    const pkt = encodeCancelTicketMessage({
      ticketId,
      comment,
      stationId,
    });

    pushBounded(pendingCancels, {
      ticketId,
      comment,
      stationId,
    }, maxPendingRequests);
    notify();
    return toUint8View(pkt);
  }

  function buildSearchKb(query, language) {
    let rawQuery = '';
    let rawLang = language === undefined ? lastLanguage : language;

    if (typeof query === 'string') {
      rawQuery = query;
    } else if (isPlainObject(query) && !hasForbiddenOwnKey(query)) {
      const textVal = Object.hasOwn(query, 'searchString') ? query.searchString : query.query;
      if (typeof textVal !== 'string') {
        throw new TypeError('KB search query must be a string');
      }
      rawQuery = textVal;
      if (Object.hasOwn(query, 'language')) {
        rawLang = query.language;
      }
    } else {
      throw new TypeError('KB search query must be a string or plain object without forbidden keys');
    }

    if (typeof rawLang !== 'string') {
      throw new TypeError('language must be a string');
    }

    const searchString = sanitizeLine(rawQuery, SUPPORT_KB_LIMITS.maxQueryLength);
    const cleanLang = sanitizeLine(rawLang, SUPPORT_KB_LIMITS.maxLanguageLength) || defaultLanguage;

    const pkt = encodeSearchKnowledgeBaseMessage({
      searchString,
      language: cleanLang,
    });

    lastSearchQuery = searchString;
    lastLanguage = cleanLang;
    notify();
    return toUint8View(pkt);
  }

  function buildRequestCategories(language) {
    if (language !== undefined && typeof language !== 'string') {
      throw new TypeError('language must be a string');
    }
    const cleanLang = sanitizeLine(language ?? lastLanguage, SUPPORT_KB_LIMITS.maxLanguageLength) || defaultLanguage;
    return toUint8View(encodeRequestCategoriesMessage({ language: cleanLang }));
  }

  function buildGetTickets(pageOpts = {}) {
    if (!isPlainObject(pageOpts) || hasForbiddenOwnKey(pageOpts)) {
      throw new TypeError('getTickets options must be a plain object without forbidden keys');
    }
    const start = pageOpts.start === undefined ? 0 : pageOpts.start;
    const count = pageOpts.count === undefined ? 20 : pageOpts.count;
    const stationId = pageOpts.stationId === undefined ? defaultStationId : pageOpts.stationId;
    if (!isUint32(start) || !isUint32(count) || !isUint32(stationId)) {
      throw new RangeError('start, count, and stationId must be unsigned 32-bit integers');
    }
    return toUint8View(encodeGetTicketsMessage({ start, count, stationId }));
  }

  function buildGetComments(ticketId) {
    if (!isUint32(ticketId)) {
      throw new RangeError('ticketId must be an unsigned 32-bit integer');
    }
    return toUint8View(encodeGetCommentsMessage({ ticketId }));
  }

  function buildNewTicketActivity(stationId) {
    const resolved = stationId === undefined ? defaultStationId : stationId;
    if (!isUint32(resolved)) {
      throw new RangeError('stationId must be an unsigned 32-bit integer');
    }
    return toUint8View(encodeNewTicketActivityMessage({ stationId: resolved }));
  }

  function buildGetArticle(id, language) {
    const cleanId = sanitizeIdString(id, SUPPORT_KB_LIMITS.maxArticleIdLength);
    if (!cleanId) {
      throw new RangeError('article id must be a non-empty safe string');
    }
    if (language !== undefined && typeof language !== 'string') {
      throw new TypeError('language must be a string');
    }
    const cleanLang = sanitizeLine(language ?? lastLanguage, SUPPORT_KB_LIMITS.maxLanguageLength) || defaultLanguage;
    pendingArticleId = cleanId;
    return toUint8View(encodeGetArticleMessage({ id: cleanId, language: cleanLang }));
  }

  function buildHeartBeat() {
    return toUint8View(encodeHeartBeat());
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= maxSubscribers) {
      throw new RangeError(`subscribe listener limit reached (${maxSubscribers})`);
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
    model.reset();
    selectedTicketId = null;
    selectedCategoryId = null;
    selectedArticleId = null;
    pendingArticleId = null;
    searchFilter = createEmptyFilter();
    lastSearchQuery = '';
    lastLanguage = defaultLanguage;
    csrStatus = 'offline';
    heartbeatCount = 0;
    lastHeartbeatAt = null;
    articlesById = new Map();
    pendingCreates = [];
    pendingCancels = [];
    pendingComments = [];
    lastTicketPage = null;
    stats = createEmptyStats();
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectTicket,
    selectCategory,
    selectArticle,
    setSearchFilter,
    buildCreateTicket,
    buildAddComment,
    buildCancelTicket,
    buildSearchKb,
    buildRequestCategories,
    buildGetTickets,
    buildGetComments,
    buildNewTicketActivity,
    buildGetArticle,
    buildHeartBeat,
    getSnapshot,
    subscribe,
    reset,
  });
}

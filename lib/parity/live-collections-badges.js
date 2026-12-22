// Live Collections, Server Firsts, Badges & Biography runtime.
// Pure, zero-host-path ESM (no node:* imports, no Node-only globals) reusing existing
// lib/parity codecs and state models:
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage, parseParityControllerPayload)
//   - lib/parity/character-messages.js (CharacterStateStore for CollectionServerFirstListResponse)
//   - lib/parity/object-baselines.js (OBJECT_TAGS.PLAY collections/collections2 bit arrays & titles)
//   - lib/parity/controller-messages.js (CM_CODES, OBJ_CONTROLLER_MESSAGE_OPCODE)
//   - lib/parity/ui-mediators-space-custom.js (BiographyCollectionsModel, SWG_BIOGRAPHY_LIMITS, sanitizeBiographyText)

import { opcode } from '../login.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';
import { CharacterStateStore } from './character-messages.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from './object-baselines.js';
import { CM_CODES, OBJ_CONTROLLER_MESSAGE_OPCODE } from './controller-messages.js';
import {
  BiographyCollectionsModel,
  SWG_BIOGRAPHY_LIMITS,
  sanitizeBiographyText,
} from './ui-mediators-space-custom.js';

const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');

const SAFE_KEY_RE = /^[a-z0-9_.:-]{1,64}$/i;
const STRICT_MODEL_KEY_RE = /^[a-z0-9_-]{1,64}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const BIO_DISALLOWED_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

const DEFAULT_MAX_COLLECTIONS = 1024;
const DEFAULT_MAX_BOOKS = 64;
const DEFAULT_MAX_PAGES_PER_BOOK = 64;
const DEFAULT_MAX_SLOTS_PER_COLLECTION = 128;
const DEFAULT_MAX_BADGES = 1024;
const DEFAULT_MAX_SERVER_FIRSTS = 1024;
const DEFAULT_MAX_SUBSCRIBERS = 64;
const DEFAULT_MAX_BIT_SCAN = 16384;
const MAX_QUERY_LENGTH = 96;

const FILTER_STATUSES = new Set(['all', 'complete', 'incomplete']);
const BIO_STATUSES = new Set(['idle', 'dirty', 'saving', 'saved', 'timeout']);

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isValidKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function toModelKey(raw, fallbackPrefix = 'k') {
  if (typeof raw === 'string' && STRICT_MODEL_KEY_RE.test(raw) && !FORBIDDEN_KEYS.has(raw)) {
    return raw;
  }
  const normalized = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (normalized && STRICT_MODEL_KEY_RE.test(normalized) && !FORBIDDEN_KEYS.has(normalized)) {
    return normalized;
  }
  return `${fallbackPrefix}_item`;
}

function sanitizeLabel(input, maxLength = 64, fallback = '') {
  if (typeof input !== 'string') {
    if (typeof input === 'number' || typeof input === 'boolean' || typeof input === 'bigint') {
      input = String(input);
    } else {
      return fallback;
    }
  }
  const cleaned = input
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function normalizeId(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d{1,20}$/.test(trimmed)) return null;
    return trimmed;
  }
  return null;
}

function fail(code, error, extra = {}) {
  return Object.freeze({ ok: false, code, error, ...extra });
}

function isUsableByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    const backing = bytes.buffer;
    if (!backing || backing.detached === true) return false;
    return bytes.byteLength >= 0;
  } catch {
    return false;
  }
}

function createView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function safeRatio(current, total) {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!Number.isFinite(current) || current <= 0) return 0;
  if (current >= total) return 1;
  return current / total;
}

function extractSetBits(bitArray, maxScan = DEFAULT_MAX_BIT_SCAN) {
  if (!bitArray || typeof bitArray !== 'object') return null;
  const numInUseBits = bitArray.numInUseBits;
  const bytes = bitArray.bytes;
  if (!Number.isInteger(numInUseBits) || numInUseBits < 0) return null;
  if (!(bytes instanceof Uint8Array)) return null;
  if (numInUseBits === 0 || bytes.byteLength === 0) return [];
  const bitLimit = Math.min(numInUseBits, bytes.byteLength * 8, maxScan);
  const out = [];
  for (let bit = 0; bit < bitLimit; bit += 1) {
    const byteIdx = bit >>> 3;
    const mask = 1 << (bit & 7);
    if ((bytes[byteIdx] & mask) !== 0) out.push(bit);
  }
  return out;
}

function inspectAndSanitizeBio(input, maxBioLength) {
  if (typeof input !== 'string') {
    return { ok: false, code: 'invalid_type', error: 'Biography must be a string.' };
  }
  const wellFormed = input.toWellFormed().replace(/\r\n?/g, '\n');
  let removedControlChars = 0;
  const stripped = wellFormed.replace(BIO_DISALLOWED_RE, () => {
    removedControlChars += 1;
    return '';
  });
  const normalizedLength = stripped.trim().length;
  if (normalizedLength > maxBioLength) {
    return {
      ok: false,
      code: 'too_long',
      error: `Biography exceeds maximum length of ${maxBioLength} characters.`,
      length: normalizedLength,
      maxLength: maxBioLength,
      removedControlChars,
    };
  }
  const sanitized = sanitizeBiographyText(wellFormed, maxBioLength);
  return {
    ok: true,
    text: sanitized,
    length: sanitized.length,
    maxLength: maxBioLength,
    removedControlChars,
  };
}

function normalizeSlotSpec(raw, fallbackKey) {
  if (!raw || typeof raw !== 'object') return null;
  const slotKey = raw.slotKey ?? raw.key ?? fallbackKey;
  if (!isValidKey(slotKey)) return null;
  const targetRaw = Number(raw.target ?? raw.max ?? 1);
  const target = Number.isFinite(targetRaw) ? Math.max(1, Math.trunc(targetRaw)) : 1;
  const currentRaw = Number(raw.current ?? raw.count ?? (raw.completed ? target : 0));
  const current = Number.isFinite(currentRaw)
    ? Math.max(0, Math.min(target, Math.trunc(currentRaw)))
    : (raw.completed ? target : 0);
  const completed = Boolean(raw.completed) || current >= target;
  return {
    key: slotKey,
    label: sanitizeLabel(raw.label ?? raw.title ?? slotKey, 64, slotKey),
    current: completed ? target : current,
    target,
    completed,
    bitIndex: Number.isInteger(raw.bitIndex) && raw.bitIndex >= 0 ? raw.bitIndex : null,
    bank: raw.bank === 1 ? 1 : 0,
  };
}

function normalizeBadgeSpec(raw, fallbackId) {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.id ?? raw.badgeId ?? raw.key ?? fallbackId;
  if (!isValidKey(id)) return null;
  const name = sanitizeLabel(raw.name ?? raw.title ?? id, 64, id);
  const category = sanitizeLabel(raw.category ?? 'general', 48, 'general');
  const description = sanitizeLabel(raw.description ?? '', 240, '');
  const titleLabel = sanitizeLabel(raw.titleLabel ?? raw.title ?? name, 64, name);
  const bitIndex = Number.isInteger(raw.bitIndex) && raw.bitIndex >= 0 ? raw.bitIndex : null;
  const bank = raw.bank === 1 ? 1 : 0;
  const icon = sanitizeLabel(raw.icon ?? '', 48, '');
  const earned = Boolean(raw.earned);
  const earnedAtRaw = Number(raw.earnedAt);
  const earnedAt = earned && Number.isFinite(earnedAtRaw) && earnedAtRaw >= 0 ? Math.trunc(earnedAtRaw) : null;
  return {
    id,
    name,
    category,
    description,
    titleLabel,
    bitIndex,
    bank,
    icon,
    earned,
    earnedAt,
  };
}

function matchesQuery(queryLower, ...fields) {
  if (!queryLower) return true;
  for (const field of fields) {
    if (typeof field === 'string' && field.toLowerCase().includes(queryLower)) return true;
  }
  return false;
}

export function createCollectionsBadgesRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const clock = typeof options.clock === 'function'
    ? () => {
        const v = Number(options.clock());
        return Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0;
      }
    : () => 0;

  const maxCollections = clampInt(options.maxCollections, DEFAULT_MAX_COLLECTIONS, 1, 4096);
  const maxBooks = clampInt(options.maxBooks, DEFAULT_MAX_BOOKS, 1, 256);
  const maxPagesPerBook = clampInt(options.maxPagesPerBook, DEFAULT_MAX_PAGES_PER_BOOK, 1, 256);
  const maxSlotsPerCollection = clampInt(options.maxSlotsPerCollection, DEFAULT_MAX_SLOTS_PER_COLLECTION, 1, 512);
  const maxBadges = clampInt(options.maxBadges, DEFAULT_MAX_BADGES, 1, 4096);
  const maxServerFirsts = clampInt(options.maxServerFirsts, DEFAULT_MAX_SERVER_FIRSTS, 1, 4096);
  const maxBioLength = clampInt(options.maxBioLength, SWG_BIOGRAPHY_LIMITS.maxLength, 1, 8192);
  const maxSubscribers = clampInt(options.maxSubscribers, DEFAULT_MAX_SUBSCRIBERS, 1, 256);
  const maxBitScan = clampInt(options.maxBitScan, DEFAULT_MAX_BIT_SCAN, 8, 65536);
  const configuredCharacterId = normalizeId(options.characterId);

  const initialSlotCatalog = Array.isArray(options.slotCatalog) ? options.slotCatalog : [];
  const initialBadgeCatalog = Array.isArray(options.badgeCatalog) ? options.badgeCatalog : [];

  const characterStore = new CharacterStateStore();
  let bioCollections = new BiographyCollectionsModel({ maxBioLength });

  // Maps
  const books = new Map(); // bookKey -> { key, title, pageKeys: Set<string>, pages: Map<pageKey, { key, title, collectionKeys: Set<string> }> }
  const collections = new Map(); // collectionKey -> { key, modelKey, book, page, title, completed, total, slots: Map<slotKey, slot>, bitIndex, bank }
  const badges = new Map(); // badgeId -> badge record
  const serverFirstsByKey = new Map(); // collectionName -> frozen entry
  const slotByBit = new Map(); // `${bank}:${bitIndex}` -> { collectionKey, slotKey }
  const badgeByBit = new Map(); // `${bank}:${bitIndex}` -> badgeId
  const subscribers = new Set();

  let serverFirstVersion = null;
  let selectedBook = null;
  let showCompleted = true;
  let filter = { query: '', status: 'all', category: 'all' };
  let activeBadgeId = null;
  let activeTitle = null;
  let bioLastError = null;
  let bioRemovedControlChars = 0;

  let playCollectionsBits = [];
  let playCollections2Bits = [];
  let playSkillTitle = '';
  let playPrivilegedTitle = null;

  let stats = {
    packetsApplied: 0,
    packetsIgnored: 0,
    packetsInvalid: 0,
    messagesApplied: 0,
    lastMessageType: null,
  };

  let cachedSnapshot = null;

  function ensureBookAndPage(bookKey, bookTitle, pageKey, pageTitle) {
    let book = books.get(bookKey);
    if (!book) {
      if (books.size >= maxBooks) return null;
      book = {
        key: bookKey,
        title: sanitizeLabel(bookTitle ?? bookKey, 64, bookKey),
        pages: new Map(),
      };
      books.set(bookKey, book);
    } else if (bookTitle) {
      book.title = sanitizeLabel(bookTitle, 64, book.title);
    }
    let page = book.pages.get(pageKey);
    if (!page) {
      if (book.pages.size >= maxPagesPerBook) return null;
      page = {
        key: pageKey,
        title: sanitizeLabel(pageTitle ?? pageKey, 64, pageKey),
        collectionKeys: new Set(),
      };
      book.pages.set(pageKey, page);
    } else if (pageTitle) {
      page.title = sanitizeLabel(pageTitle, 64, page.title);
    }
    return { book, page };
  }

  function syncCollectionProgressFromSlots(col) {
    if (col.slots.size > 0) {
      let completedCount = 0;
      for (const slot of col.slots.values()) {
        if (slot.completed || slot.current >= slot.target) completedCount += 1;
      }
      col.total = col.slots.size;
      col.completed = completedCount;
    }
    bioCollections.upsertCollection(col.modelKey, {
      book: col.book,
      title: col.title,
      completed: col.completed,
      total: col.total,
    });
  }

  function upsertCollectionInternal(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const key = raw.key ?? raw.collectionKey;
    if (!isValidKey(key)) return null;

    const existing = collections.get(key);
    if (!existing && collections.size >= maxCollections) return null;

    const bookKey = isValidKey(raw.book) ? raw.book : (existing?.book ?? 'general');
    const pageKey = isValidKey(raw.page) ? raw.page : (existing?.page ?? 'main');
    const ensured = ensureBookAndPage(
      bookKey,
      raw.bookTitle ?? (existing ? undefined : bookKey),
      pageKey,
      raw.pageTitle ?? (existing ? undefined : pageKey),
    );
    if (!ensured) return null;

    const prevBitIndex = existing?.bitIndex ?? null;
    const prevBank = existing?.bank ?? 0;
    let col = existing;
    if (!col) {
      col = {
        key,
        modelKey: toModelKey(key, 'col'),
        book: bookKey,
        page: pageKey,
        title: sanitizeLabel(raw.title ?? key, 64, key),
        completed: 0,
        total: 1,
        slots: new Map(),
        bitIndex: Number.isInteger(raw.bitIndex) && raw.bitIndex >= 0 ? raw.bitIndex : null,
        bank: raw.bank === 1 ? 1 : 0,
      };
      collections.set(key, col);
    } else {
      if (col.book !== bookKey || col.page !== pageKey) {
        const oldPage = books.get(col.book)?.pages.get(col.page);
        if (oldPage) oldPage.collectionKeys.delete(key);
      }
      col.book = bookKey;
      col.page = pageKey;
      if (raw.title !== undefined) col.title = sanitizeLabel(raw.title, 64, col.title);
      if (Number.isInteger(raw.bitIndex) && raw.bitIndex >= 0) col.bitIndex = raw.bitIndex;
      if (raw.bank === 0 || raw.bank === 1) col.bank = raw.bank;
    }

    ensured.page.collectionKeys.add(key);

    if (Array.isArray(raw.slots)) {
      for (let i = 0; i < raw.slots.length; i += 1) {
        const slot = normalizeSlotSpec(raw.slots[i], `slot_${i}`);
        if (!slot) continue;
        if (!col.slots.has(slot.key) && col.slots.size >= maxSlotsPerCollection) continue;
        const prevSlot = col.slots.get(slot.key);
        if (prevSlot && prevSlot.bitIndex !== null) {
          const oldKey = `${prevSlot.bank}:${prevSlot.bitIndex}`;
          const mapped = slotByBit.get(oldKey);
          if (mapped && mapped.collectionKey === col.key && mapped.slotKey === slot.key) {
            slotByBit.delete(oldKey);
          }
        }
        col.slots.set(slot.key, slot);
        if (slot.bitIndex !== null) {
          slotByBit.set(`${slot.bank}:${slot.bitIndex}`, { collectionKey: col.key, slotKey: slot.key });
        }
      }
    }

    if (col.slots.size === 0) {
      const totalRaw = Number(raw.total ?? col.total);
      const total = Number.isFinite(totalRaw) ? Math.max(1, Math.trunc(totalRaw)) : col.total;
      const completedRaw = Number(raw.completed ?? col.completed);
      const completed = Number.isFinite(completedRaw)
        ? Math.max(0, Math.min(total, Math.trunc(completedRaw)))
        : col.completed;
      col.total = total;
      col.completed = completed;
    }

    if (existing && prevBitIndex !== null) {
      const oldColBitKey = `${prevBank}:${prevBitIndex}`;
      const mapped = slotByBit.get(oldColBitKey);
      if (mapped && mapped.collectionKey === col.key && mapped.slotKey === null) {
        slotByBit.delete(oldColBitKey);
      }
    }
    if (col.bitIndex !== null && col.slots.size === 0) {
      slotByBit.set(`${col.bank}:${col.bitIndex}`, { collectionKey: col.key, slotKey: null });
    }

    syncCollectionProgressFromSlots(col);
    return col;
  }

  function upsertSlotInternal(raw) {
    if (!raw || typeof raw !== 'object') return false;
    const collectionKey = raw.collectionKey ?? raw.key;
    if (!isValidKey(collectionKey)) return false;
    let col = collections.get(collectionKey);
    if (!col) {
      col = upsertCollectionInternal({
        key: collectionKey,
        book: raw.book,
        bookTitle: raw.bookTitle,
        page: raw.page,
        pageTitle: raw.pageTitle,
        title: raw.title ?? collectionKey,
        completed: 0,
        total: 1,
      });
      if (!col) return false;
    }
    const slot = normalizeSlotSpec(raw, raw.slotKey);
    if (!slot) return false;
    if (!col.slots.has(slot.key) && col.slots.size >= maxSlotsPerCollection) return false;
    const prevSlot = col.slots.get(slot.key);
    if (prevSlot && prevSlot.bitIndex !== null) {
      const oldKey = `${prevSlot.bank}:${prevSlot.bitIndex}`;
      const mapped = slotByBit.get(oldKey);
      if (mapped && mapped.collectionKey === col.key && mapped.slotKey === slot.key) {
        slotByBit.delete(oldKey);
      }
    }
    col.slots.set(slot.key, slot);
    if (slot.bitIndex !== null) {
      slotByBit.set(`${slot.bank}:${slot.bitIndex}`, { collectionKey: col.key, slotKey: slot.key });
    }
    syncCollectionProgressFromSlots(col);
    return true;
  }

  function upsertBadgeInternal(raw, { markEarned = false } = {}) {
    if (!raw || typeof raw !== 'object') return null;
    const spec = normalizeBadgeSpec(raw, null);
    if (!spec) return null;
    const existing = badges.get(spec.id);
    if (!existing && badges.size >= maxBadges) return null;

    const earned = markEarned ? true : (raw.earned !== undefined ? Boolean(raw.earned) : (existing?.earned ?? false));
    const earnedAt = earned
      ? (spec.earnedAt ?? existing?.earnedAt ?? clock())
      : null;

    const record = {
      id: spec.id,
      name: raw.name !== undefined || !existing ? spec.name : existing.name,
      category: raw.category !== undefined || !existing ? spec.category : existing.category,
      description: raw.description !== undefined || !existing ? spec.description : existing.description,
      titleLabel: raw.titleLabel !== undefined || raw.title !== undefined || !existing ? spec.titleLabel : existing.titleLabel,
      bitIndex: spec.bitIndex !== null ? spec.bitIndex : (existing?.bitIndex ?? null),
      bank: raw.bank === 1 || raw.bank === 0 ? spec.bank : (existing?.bank ?? 0),
      icon: raw.icon !== undefined || !existing ? spec.icon : existing.icon,
      earned,
      earnedAt,
    };

    if (existing && existing.bitIndex !== null) {
      const oldKey = `${existing.bank}:${existing.bitIndex}`;
      if (badgeByBit.get(oldKey) === existing.id) {
        badgeByBit.delete(oldKey);
      }
    }
    badges.set(record.id, record);
    if (record.bitIndex !== null) {
      badgeByBit.set(`${record.bank}:${record.bitIndex}`, record.id);
    }
    if (activeBadgeId === record.id) {
      if (record.earned) {
        activeTitle = record.titleLabel || record.name;
      } else {
        activeBadgeId = null;
        activeTitle = null;
      }
    }
    return record;
  }

  function recordServerFirstInternal(entry, { allowReplace = false } = {}) {
    if (!entry || typeof entry !== 'object') return false;
    const collectionName = sanitizeLabel(entry.collectionName ?? entry.collectionKey ?? '', 96, '');
    if (!collectionName || isForbiddenKey(collectionName)) return false;
    if (!serverFirstsByKey.has(collectionName) && serverFirstsByKey.size >= maxServerFirsts) return false;
    if (!allowReplace && serverFirstsByKey.has(collectionName)) return false;

    const claimantName = sanitizeLabel(entry.claimantName ?? entry.holderName ?? '', 64, '');
    if (!claimantName) return false;

    const claimTimeRaw = Number(entry.claimTime ?? entry.timestampMs ?? 0);
    const claimTime = Number.isFinite(claimTimeRaw) && claimTimeRaw >= 0 ? Math.trunc(claimTimeRaw) : 0;
    const claimantId = normalizeId(entry.claimantId);

    const record = Object.freeze({
      claimTime,
      collectionName,
      claimantId,
      claimantName,
    });
    serverFirstsByKey.set(collectionName, record);
    bioCollections.recordServerFirst(toModelKey(collectionName, 'sf'), claimantName, claimTime);
    return true;
  }

  function reconcileBitArray(bank, bits) {
    const bitSet = new Set(bits);
    // Update cataloged badges bound to this bank
    for (const badge of badges.values()) {
      if (badge.bitIndex !== null && badge.bank === bank) {
        const has = bitSet.has(badge.bitIndex);
        if (has && !badge.earned) {
          badge.earned = true;
          badge.earnedAt = clock();
        }
      }
    }
    // Update cataloged collection slots/collections bound to this bank
    for (const bit of bits) {
      const mapped = slotByBit.get(`${bank}:${bit}`);
      if (!mapped) continue;
      const col = collections.get(mapped.collectionKey);
      if (!col) continue;
      if (mapped.slotKey) {
        const slot = col.slots.get(mapped.slotKey);
        if (slot && !slot.completed) {
          slot.current = slot.target;
          slot.completed = true;
          syncCollectionProgressFromSlots(col);
        }
      } else if (col.completed < col.total) {
        col.completed = col.total;
        syncCollectionProgressFromSlots(col);
      }
    }
  }

  function seedCatalogs() {
    for (const item of initialBadgeCatalog) {
      upsertBadgeInternal(item, { markEarned: Boolean(item?.earned) });
    }
    for (const item of initialSlotCatalog) {
      if (!item || typeof item !== 'object') continue;
      const colKey = item.collectionKey ?? item.key;
      if (!isValidKey(colKey)) continue;
      if (item.slotKey) {
        upsertSlotInternal({
          collectionKey: colKey,
          book: item.book,
          bookTitle: item.bookTitle,
          page: item.page,
          pageTitle: item.pageTitle,
          title: item.title ?? colKey,
          slotKey: item.slotKey,
          label: item.slotLabel ?? item.label ?? item.slotKey,
          current: item.current ?? 0,
          target: item.target ?? 1,
          completed: Boolean(item.completed),
          bitIndex: item.bitIndex,
          bank: item.bank,
        });
      } else {
        upsertCollectionInternal(item);
      }
    }
  }

  function buildSnapshot() {
    const queryLower = filter.query.toLowerCase();
    const categoryLower = filter.category && filter.category !== 'all' ? filter.category.toLowerCase() : '';

    // Server firsts list (sorted deterministically by claimTime asc, then collectionName asc)
    const sfEntries = [...serverFirstsByKey.values()].sort(
      (a, b) => (a.claimTime - b.claimTime) || a.collectionName.localeCompare(b.collectionName),
    );
    const sfByModelKey = new Map();
    for (const sf of sfEntries) {
      sfByModelKey.set(toModelKey(sf.collectionName, 'sf'), sf);
    }

    // Books & pages
    let totalSlots = 0;
    let completedSlots = 0;
    let totalCollections = 0;
    let completedCollections = 0;

    const bookList = [];
    const filteredCollections = [];

    for (const book of books.values()) {
      let bookTotal = 0;
      let bookCompleted = 0;
      let bookTotalCollections = 0;
      let bookCompletedCollections = 0;
      const pageList = [];

      for (const page of book.pages.values()) {
        let pageTotal = 0;
        let pageCompleted = 0;
        const pageCols = [];

        for (const colKey of page.collectionKeys) {
          const col = collections.get(colKey);
          if (!col) continue;

          const isComplete = col.completed >= col.total;
          const ratio = safeRatio(col.completed, col.total);
          const sf = serverFirstsByKey.get(col.key) ?? sfByModelKey.get(col.modelKey) ?? null;

          totalCollections += 1;
          if (isComplete) completedCollections += 1;
          totalSlots += col.total;
          completedSlots += col.completed;

          bookTotalCollections += 1;
          if (isComplete) bookCompletedCollections += 1;
          bookTotal += col.total;
          bookCompleted += col.completed;

          pageTotal += col.total;
          pageCompleted += col.completed;

          const slotList = [];
          for (const slot of col.slots.values()) {
            slotList.push(Object.freeze({
              key: slot.key,
              label: slot.label,
              current: slot.current,
              target: slot.target,
              completed: slot.completed,
              ratio: safeRatio(slot.current, slot.target),
              bitIndex: slot.bitIndex,
              bank: slot.bank,
            }));
          }

          const frozenCol = Object.freeze({
            key: col.key,
            book: col.book,
            bookTitle: book.title,
            page: col.page,
            pageTitle: page.title,
            title: col.title,
            completed: col.completed,
            total: col.total,
            ratio,
            isComplete,
            slots: Object.freeze(slotList),
            serverFirst: sf,
          });

          pageCols.push(frozenCol);

          const bookMatch = selectedBook === null || col.book === selectedBook;
          const completedMatch = showCompleted || !isComplete;
          const statusMatch =
            filter.status === 'all' ||
            (filter.status === 'complete' && isComplete) ||
            (filter.status === 'incomplete' && !isComplete);
          const queryMatch = matchesQuery(
            queryLower,
            col.key,
            col.title,
            book.title,
            page.title,
            ...slotList.map((s) => s.label),
          );

          const categoryMatch =
            !categoryLower ||
            col.book.toLowerCase() === categoryLower ||
            col.page.toLowerCase() === categoryLower;
          if (bookMatch && completedMatch && statusMatch && categoryMatch && queryMatch) {
            filteredCollections.push(frozenCol);
          }
        }

        pageList.push(Object.freeze({
          key: page.key,
          title: page.title,
          completed: pageCompleted,
          total: pageTotal,
          ratio: safeRatio(pageCompleted, pageTotal),
          collections: Object.freeze(pageCols),
        }));
      }

      bookList.push(Object.freeze({
        key: book.key,
        title: book.title,
        completed: bookCompleted,
        total: bookTotal,
        completedCollections: bookCompletedCollections,
        totalCollections: bookTotalCollections,
        ratio: safeRatio(bookCompleted, bookTotal),
        pages: Object.freeze(pageList),
      }));
    }

    // Badges
    const categorySet = new Set();
    let earnedBadges = 0;
    const badgeList = [];
    for (const badge of badges.values()) {
      categorySet.add(badge.category);
      if (badge.earned) earnedBadges += 1;
      if (categoryLower && badge.category.toLowerCase() !== categoryLower) continue;
      badgeList.push(Object.freeze({
        id: badge.id,
        name: badge.name,
        category: badge.category,
        description: badge.description,
        titleLabel: badge.titleLabel,
        earned: badge.earned,
        earnedAt: badge.earnedAt,
        bitIndex: badge.bitIndex,
        bank: badge.bank,
        icon: badge.icon,
        isActiveTitle: activeBadgeId === badge.id,
      }));
    }
    badgeList.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

    const bio = bioCollections.getBiography();

    return Object.freeze({
      selectedBook,
      showCompleted,
      filter: Object.freeze({
        query: filter.query,
        status: filter.status,
        category: filter.category,
      }),
      books: Object.freeze(bookList),
      collections: Object.freeze(filteredCollections),
      allCollectionsCount: collections.size,
      collectionsSummary: Object.freeze({
        totalCollections,
        completedCollections,
        totalSlots,
        completedSlots,
        ratio: safeRatio(completedSlots, totalSlots),
      }),
      serverFirsts: Object.freeze({
        version: serverFirstVersion,
        entries: Object.freeze(sfEntries),
        count: sfEntries.length,
      }),
      badges: Object.freeze(badgeList),
      badgesSummary: Object.freeze({
        total: badges.size,
        earned: earnedBadges,
        activeBadgeId,
        activeTitle,
        categories: Object.freeze([...categorySet].sort()),
      }),
      biography: Object.freeze({
        text: bio.text,
        status: bio.status,
        length: bio.length,
        maxLength: maxBioLength,
        remaining: Math.max(0, maxBioLength - bio.length),
        lastError: bioLastError,
        removedControlChars: bioRemovedControlChars,
      }),
      playState: Object.freeze({
        collectionsBits: Object.freeze([...playCollectionsBits]),
        collections2Bits: Object.freeze([...playCollections2Bits]),
        totalBitsSet: playCollectionsBits.length + playCollections2Bits.length,
        skillTitle: playSkillTitle,
        privilegedTitle: playPrivilegedTitle,
      }),
      stats: Object.freeze({ ...stats }),
    });
  }

  function getSnapshot() {
    if (!cachedSnapshot) {
      cachedSnapshot = buildSnapshot();
    }
    return cachedSnapshot;
  }

  function emit() {
    cachedSnapshot = buildSnapshot();
    for (const fn of subscribers) {
      try {
        fn(cachedSnapshot);
      } catch {
        // Subscriber errors must not break runtime updates or other listeners.
      }
    }
    return cachedSnapshot;
  }

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;
    const type = typeof msg.type === 'string' ? msg.type : null;
    if (!type || isForbiddenKey(type)) return false;

    switch (type) {
      case 'CollectionServerFirstListResponse': {
        characterStore.apply(msg);
        const storeSnap = characterStore.snapshot();
        if (storeSnap.collections) {
          serverFirstVersion = sanitizeLabel(storeSnap.collections.version ?? '', 64, '');
          serverFirstsByKey.clear();
          for (const entry of storeSnap.collections.entries) {
            recordServerFirstInternal(entry, { allowReplace: true });
          }
        }
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'BaselinesMessage':
      case 'DeltasMessage': {
        if (!msg.supported || msg.wireTag !== OBJECT_TAGS.PLAY) return false;
        if (configuredCharacterId !== null) {
          const targetId = normalizeId(msg.target);
          if (targetId !== null && targetId !== configuredCharacterId) return false;
        }
        if (msg.packageId !== BASELINE_PACKAGE_IDS.SHARED && msg.packageId !== BASELINE_PACKAGE_IDS.SHARED_NP) {
          return false;
        }
        const fields = msg.fields;
        if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return false;

        let changed = false;
        if (Object.hasOwn(fields, 'collections')) {
          const bits = extractSetBits(fields.collections, maxBitScan);
          if (bits !== null) {
            playCollectionsBits = bits;
            reconcileBitArray(0, bits);
            changed = true;
          }
        }
        if (Object.hasOwn(fields, 'collections2')) {
          const bits2 = extractSetBits(fields.collections2, maxBitScan);
          if (bits2 !== null) {
            playCollections2Bits = bits2;
            reconcileBitArray(1, bits2);
            changed = true;
          }
        }
        if (Object.hasOwn(fields, 'skillTitle') && typeof fields.skillTitle === 'string') {
          playSkillTitle = sanitizeLabel(fields.skillTitle, 96, '');
          changed = true;
        }
        if (Object.hasOwn(fields, 'privledgedTitle') && Number.isInteger(fields.privledgedTitle)) {
          playPrivilegedTitle = Math.max(-128, Math.min(127, fields.privledgedTitle));
          changed = true;
        }
        if (changed) {
          stats.messagesApplied += 1;
          stats.lastMessageType = type;
        }
        return changed;
      }

      case 'CM_biographyRetrieved': {
        if (configuredCharacterId !== null) {
          const msgCharId = normalizeId(msg.characterId);
          if (msgCharId !== null && msgCharId !== configuredCharacterId) return false;
        }
        if (typeof msg.biography !== 'string') return false;
        const checked = inspectAndSanitizeBio(msg.biography, maxBioLength);
        bioRemovedControlChars = checked.ok ? checked.removedControlChars : 0;
        const nextText = checked.ok ? checked.text : sanitizeBiographyText(msg.biography, maxBioLength);
        bioCollections.setBiography(nextText);
        bioCollections.markBiographySaved();
        bioLastError = checked.ok ? null : checked.error;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'CM_characterMatchRetrieved': {
        if (configuredCharacterId === null || !Array.isArray(msg.matchingCharacterBiography)) {
          return false;
        }
        let found = false;
        for (const entry of msg.matchingCharacterBiography) {
          if (!entry || typeof entry !== 'object') continue;
          if (normalizeId(entry.characterId) !== configuredCharacterId) continue;
          if (typeof entry.biography !== 'string') continue;
          const checked = inspectAndSanitizeBio(entry.biography, maxBioLength);
          bioRemovedControlChars = checked.ok ? checked.removedControlChars : 0;
          const nextText = checked.ok ? checked.text : sanitizeBiographyText(entry.biography, maxBioLength);
          bioCollections.setBiography(nextText);
          bioCollections.markBiographySaved();
          bioLastError = checked.ok ? null : checked.error;
          found = true;
          break;
        }
        if (found) {
          stats.messagesApplied += 1;
          stats.lastMessageType = type;
        }
        return found;
      }

      case 'CollectionUpdate': {
        const col = upsertCollectionInternal(msg);
        if (!col) return false;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'CollectionSlotUpdate': {
        if (!upsertSlotInternal(msg)) return false;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'ServerFirstUpdate': {
        if (!recordServerFirstInternal(msg, { allowReplace: false })) return false;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'BadgeEarn':
      case 'BadgeUpdate': {
        const markEarned = type === 'BadgeEarn' || msg.earned === true;
        const badge = upsertBadgeInternal(msg, { markEarned });
        if (!badge) return false;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'BadgeTitleSelect': {
        const res = setBadgeTitleInternal(msg.badgeId ?? null);
        if (!res.ok) return false;
        stats.messagesApplied += 1;
        stats.lastMessageType = type;
        return true;
      }

      case 'BiographyUpdate': {
        let changed = false;
        if (typeof msg.text === 'string') {
          const checked = inspectAndSanitizeBio(msg.text, maxBioLength);
          if (!checked.ok) {
            bioLastError = checked.error;
            return false;
          }
          bioRemovedControlChars = checked.removedControlChars;
          bioLastError = null;
          bioCollections.setBiography(checked.text);
          changed = true;
        }
        if (typeof msg.status === 'string' && BIO_STATUSES.has(msg.status)) {
          if (msg.status === 'saved') bioCollections.markBiographySaved();
          else if (msg.status === 'timeout') bioCollections.markBiographyTimeout();
          changed = true;
        }
        if (changed) {
          stats.messagesApplied += 1;
          stats.lastMessageType = type;
        }
        return changed;
      }

      default:
        return false;
    }
  }

  function setBadgeTitleInternal(badgeId) {
    if (badgeId === null || badgeId === undefined || badgeId === '') {
      activeBadgeId = null;
      activeTitle = null;
      return { ok: true, activeBadgeId: null, activeTitle: null };
    }
    if (!isValidKey(badgeId)) {
      return fail('invalid_badge', 'Invalid badge id.');
    }
    const badge = badges.get(badgeId);
    if (!badge) {
      return fail('unknown_badge', 'Badge not found.');
    }
    if (!badge.earned) {
      return fail('badge_not_earned', 'Badge has not been earned.');
    }
    activeBadgeId = badge.id;
    activeTitle = badge.titleLabel || badge.name;
    return { ok: true, activeBadgeId, activeTitle };
  }

  function applyMessage(msg) {
    const applied = applyMessageInternal(msg);
    if (applied) emit();
    return Object.freeze({
      ok: true,
      applied,
      type: msg && typeof msg === 'object' && typeof msg.type === 'string' ? msg.type : null,
    });
  }

  function applyPacket(bytes) {
    if (!isUsableByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsInvalid += 1;
      cachedSnapshot = null;
      return Object.freeze({ ok: false, applied: false, code: 'invalid_packet', type: null, message: null });
    }
    const dv = createView(bytes);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);

    let parsed = null;
    try {
      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        parsed = parseParityObjectMessage(bytes);
      } else if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        if (memberCount !== 5 || bytes.byteLength < 26) {
          stats.packetsInvalid += 1;
          cachedSnapshot = null;
          return Object.freeze({ ok: false, applied: false, code: 'invalid_packet', type: null, message: null });
        }
        const controllerId = dv.getInt32(10, true);
        if (
          controllerId !== CM_CODES.CM_biographyRetrieved &&
          controllerId !== CM_CODES.CM_characterMatchRetrieved
        ) {
          stats.packetsIgnored += 1;
          cachedSnapshot = null;
          return Object.freeze({ ok: true, applied: false, code: 'ignored', type: null, message: null });
        }
        parsed = parseParityControllerPayload(controllerId, bytes.subarray(26));
      } else {
        parsed = parseParityMessage(bytes);
      }
    } catch {
      stats.packetsInvalid += 1;
      cachedSnapshot = null;
      return Object.freeze({ ok: false, applied: false, code: 'protocol_error', type: null, message: null });
    }

    if (!parsed) {
      stats.packetsIgnored += 1;
      cachedSnapshot = null;
      return Object.freeze({ ok: true, applied: false, code: 'ignored', type: null, message: null });
    }

    const applied = applyMessageInternal(parsed);
    if (applied) {
      stats.packetsApplied += 1;
      emit();
    } else {
      stats.packetsIgnored += 1;
      cachedSnapshot = null;
    }
    return Object.freeze({
      ok: true,
      applied,
      type: parsed.type ?? null,
      message: parsed,
    });
  }

  function selectBook(book) {
    if (book === null || book === undefined || book === '' || book === 'all') {
      selectedBook = null;
      const snap = emit();
      return Object.freeze({ ok: true, selectedBook: snap.selectedBook });
    }
    if (!isValidKey(book)) {
      return fail('invalid_book', 'Invalid book key.');
    }
    if (!books.has(book)) {
      return fail('unknown_book', 'Collection book not found.');
    }
    selectedBook = book;
    const snap = emit();
    return Object.freeze({ ok: true, selectedBook: snap.selectedBook });
  }

  function setFilter(nextFilter) {
    if (typeof nextFilter === 'string') {
      filter.query = sanitizeLabel(nextFilter, MAX_QUERY_LENGTH, '');
    } else if (nextFilter && typeof nextFilter === 'object' && !Array.isArray(nextFilter)) {
      if (nextFilter.query !== undefined || nextFilter.search !== undefined) {
        const rawQuery = nextFilter.query ?? nextFilter.search;
        filter.query = sanitizeLabel(rawQuery, MAX_QUERY_LENGTH, '');
      }
      if (nextFilter.status !== undefined) {
        const st = String(nextFilter.status).toLowerCase();
        filter.status = FILTER_STATUSES.has(st) ? st : 'all';
      }
      if (nextFilter.category !== undefined) {
        const cat = sanitizeLabel(nextFilter.category, 48, 'all');
        filter.category = isForbiddenKey(cat) ? 'all' : cat;
      }
      if (nextFilter.book !== undefined) {
        if (nextFilter.book === null || nextFilter.book === '' || nextFilter.book === 'all') {
          selectedBook = null;
        } else if (isValidKey(nextFilter.book) && books.has(nextFilter.book)) {
          selectedBook = nextFilter.book;
        }
      }
    } else if (nextFilter === null || nextFilter === undefined) {
      filter = { query: '', status: 'all', category: 'all' };
    } else {
      return fail('invalid_filter', 'Filter must be a string or plain object.');
    }
    const snap = emit();
    return Object.freeze({ ok: true, filter: snap.filter });
  }

  function setBiography(text) {
    const checked = inspectAndSanitizeBio(text, maxBioLength);
    if (!checked.ok) {
      bioLastError = checked.error;
      emit();
      return fail(checked.code, checked.error, {
        length: checked.length,
        maxLength: checked.maxLength ?? maxBioLength,
      });
    }
    bioLastError = null;
    bioRemovedControlChars = checked.removedControlChars;
    bioCollections.setBiography(checked.text);
    const snap = emit();
    return Object.freeze({
      ok: true,
      text: checked.text,
      length: checked.length,
      maxLength: checked.maxLength,
      removedControlChars: checked.removedControlChars,
      biography: snap.biography,
    });
  }

  function toggleShowCompleted(flag) {
    showCompleted = flag === undefined ? !showCompleted : Boolean(flag);
    bioCollections.setShowCompleted(showCompleted);
    const snap = emit();
    return Object.freeze({ ok: true, showCompleted: snap.showCompleted });
  }

  function setBadgeTitle(badgeId) {
    const res = setBadgeTitleInternal(badgeId);
    if (!res.ok) return res;
    const snap = emit();
    return Object.freeze({
      ok: true,
      activeBadgeId: snap.badgesSummary.activeBadgeId,
      activeTitle: snap.badgesSummary.activeTitle,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError('Maximum subscriber limit reached');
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
    characterStore.reset();
    bioCollections = new BiographyCollectionsModel({ maxBioLength });
    books.clear();
    collections.clear();
    badges.clear();
    serverFirstsByKey.clear();
    slotByBit.clear();
    badgeByBit.clear();

    serverFirstVersion = null;
    selectedBook = null;
    showCompleted = true;
    filter = { query: '', status: 'all', category: 'all' };
    activeBadgeId = null;
    activeTitle = null;
    bioLastError = null;
    bioRemovedControlChars = 0;

    playCollectionsBits = [];
    playCollections2Bits = [];
    playSkillTitle = '';
    playPrivilegedTitle = null;

    stats = {
      packetsApplied: 0,
      packetsIgnored: 0,
      packetsInvalid: 0,
      messagesApplied: 0,
      lastMessageType: null,
    };

    seedCatalogs();
    return emit();
  }

  // Initialize from provided catalogs
  seedCatalogs();

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectBook,
    setFilter,
    setBiography,
    toggleShowCompleted,
    setBadgeTitle,
    getSnapshot,
    subscribe,
    reset,
  });
}

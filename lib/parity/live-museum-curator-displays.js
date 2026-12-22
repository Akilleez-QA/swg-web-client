// Live Player Museum, Exhibit Provenance & Guestbook Manager runtime.
// Reuses existing SWG Source parity modules:
//   - lib/parity/object-baselines.js (OBJECT_TAGS.TANO, WIRE_TAG_TO_NAME)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS)
//
// Pure, zero-host-path ESM (browser/Node-safe, zero Node-only imports, zero DOM globals).

import { OBJECT_TAGS, WIRE_TAG_TO_NAME } from './object-baselines.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const TANO_WIRE_TAG = OBJECT_TAGS.TANO;
const TANO_OBJECT_TYPE = WIRE_TAG_TO_NAME[TANO_WIRE_TAG] ?? 'TANO';
const TANO_TAG_REGISTERED = PARITY_OBJECT_TAGS.includes(TANO_WIRE_TAG);

export const MUSEUM_TABS = Object.freeze([
  'halls',
  'tour',
  'ledger',
]);

export const EXHIBIT_WINGS = Object.freeze([
  'Weapons',
  'Armor',
  'Artifacts',
  'Creature Trophies',
  'Starships',
  'Paintings',
  'Rare Resources',
]);

export const EXHIBIT_WING_METADATA = Object.freeze({
  Weapons: Object.freeze({ name: 'Weapons', slug: 'weapons', sortOrder: 0, code: 'WPN' }),
  Armor: Object.freeze({ name: 'Armor', slug: 'armor', sortOrder: 1, code: 'ARM' }),
  Artifacts: Object.freeze({ name: 'Artifacts', slug: 'artifacts', sortOrder: 2, code: 'ART' }),
  'Creature Trophies': Object.freeze({ name: 'Creature Trophies', slug: 'creature-trophies', sortOrder: 3, code: 'TRH' }),
  Starships: Object.freeze({ name: 'Starships', slug: 'starships', sortOrder: 4, code: 'SHP' }),
  Paintings: Object.freeze({ name: 'Paintings', slug: 'paintings', sortOrder: 5, code: 'PNT' }),
  'Rare Resources': Object.freeze({ name: 'Rare Resources', slug: 'rare-resources', sortOrder: 6, code: 'RES' }),
});

export const MUSEUM_SERVER_ERAS = Object.freeze([
  'Launch',
  'Pre-CU',
  'CU',
  'NGE',
  'Classic',
  'World Event',
]);

export const MUSEUM_LEDGER_KINDS = Object.freeze([
  'admission',
  'tip',
  'withdrawal',
  'fee_change',
]);

export const MUSEUM_WITHDRAW_SOURCES = Object.freeze([
  'tips',
  'admission',
  'all',
]);

export const MUSEUM_LIMITS = Object.freeze({
  defaultMaxExhibits: 120,
  maxExhibitsCap: 500,
  defaultMaxGuestbookEntries: 64,
  maxGuestbookEntriesCap: 256,
  defaultMaxLedgerEntries: 128,
  maxLedgerEntriesCap: 512,
  defaultMaxTrackedVisitors: 1024,
  defaultAdmissionFee: 0,
  maxAdmissionFee: 1_000_000,
  maxTipAmount: 100_000_000,
  maxAppraisedValue: 2_000_000_000,
  maxBalance: 2_000_000_000,
  maxMuseumNameLength: 80,
  maxTitleLength: 96,
  maxDescriptionLength: 240,
  maxAuthorLength: 48,
  maxMessageLength: 240,
  maxNoteLength: 160,
  maxProvenanceFieldLength: 64,
  minRating: 1,
  maxRating: 5,
  tanoWireTag: TANO_WIRE_TAG,
  tanoObjectType: TANO_OBJECT_TYPE,
  tanoTagRegistered: TANO_TAG_REGISTERED,
  maxSubscribers: 64,
});

const WING_LOOKUP = new Map();
for (let i = 0; i < EXHIBIT_WINGS.length; i += 1) {
  const name = EXHIBIT_WINGS[i];
  const meta = EXHIBIT_WING_METADATA[name];
  WING_LOOKUP.set(name.toLowerCase(), name);
  WING_LOOKUP.set(meta.slug, name);
  WING_LOOKUP.set(meta.slug.replaceAll('-', '_'), name);
}

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (
    Object.hasOwn(obj, '__proto__')
    || Object.hasOwn(obj, 'constructor')
    || Object.hasOwn(obj, 'prototype')
  ) {
    return true;
  }
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (isForbiddenKey(keys[i])) return true;
  }
  return false;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidSafeKey(value) {
  return typeof value === 'string' && !isForbiddenKey(value) && SAFE_KEY_RE.test(value);
}

function isNonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isSafeNonNegativeInt(value, max) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function isSafePositiveInt(value, max) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;
}

function toWellFormedString(value) {
  if (typeof value !== 'string') return '';
  return typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
}

function sanitizeText(value, maxLength) {
  if (typeof value === 'string') {
    const cleaned = toWellFormedString(value)
      .replace(/[\t\r\n]+/g, ' ')
      .replace(CONTROL_AND_BIDI_RE, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value).slice(0, maxLength);
  }
  return '';
}

function normalizeWing(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = sanitizeText(raw, 48).toLowerCase();
  if (!cleaned || isForbiddenKey(cleaned)) return null;
  return WING_LOOKUP.get(cleaned) ?? null;
}

function resolveCap(value, fallback, maxCap) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) return fallback;
  return Math.min(value, maxCap);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return value;
}

// Deterministic dual-lane FNV-1a 64-bit hex hash (zero Node imports, zero Math.random).
export function computeProvenanceHash(input = {}) {
  const payload = isPlainObject(input) ? input : {};
  const canonical = [
    sanitizeText(payload.objectTag ?? TANO_WIRE_TAG, 8),
    sanitizeText(payload.id ?? '', 64),
    sanitizeText(payload.title ?? '', MUSEUM_LIMITS.maxTitleLength),
    sanitizeText(payload.wing ?? '', 48),
    sanitizeText(payload.crafter ?? '', MUSEUM_LIMITS.maxProvenanceFieldLength),
    sanitizeText(payload.serverEra ?? '', MUSEUM_LIMITS.maxProvenanceFieldLength),
    sanitizeText(payload.originPlanet ?? '', MUSEUM_LIMITS.maxProvenanceFieldLength),
    sanitizeText(payload.serialSeed ?? '', MUSEUM_LIMITS.maxProvenanceFieldLength),
  ].join('|');

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < canonical.length; i += 1) {
    const code = canonical.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (code + i + 17) >>> 0;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }
  h1 ^= h2 >>> 16;
  h1 = Math.imul(h1, 0x01000193) >>> 0;
  h2 ^= h1 >>> 15;
  h2 = Math.imul(h2, 0xc2b2ae35) >>> 0;
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function createEmptyWingCounts() {
  const counts = Object.create(null);
  for (let i = 0; i < EXHIBIT_WINGS.length; i += 1) {
    counts[EXHIBIT_WINGS[i]] = 0;
  }
  return counts;
}

export function createMuseumCuratorDisplaysRuntime(opts = {}) {
  if (opts !== undefined && !isPlainObject(opts)) {
    throw new TypeError('createMuseumCuratorDisplaysRuntime expects an options object.');
  }
  if (hasForbiddenOwnKey(opts)) {
    throw new TypeError('Forbidden prototype key in museum runtime options.');
  }

  const museumName = sanitizeText(opts.museumName, MUSEUM_LIMITS.maxMuseumNameLength)
    || 'SWG Source Galactic Museum';
  const maxExhibits = resolveCap(
    opts.maxExhibits,
    MUSEUM_LIMITS.defaultMaxExhibits,
    MUSEUM_LIMITS.maxExhibitsCap,
  );
  const maxGuestbookEntries = resolveCap(
    opts.maxGuestbookEntries,
    MUSEUM_LIMITS.defaultMaxGuestbookEntries,
    MUSEUM_LIMITS.maxGuestbookEntriesCap,
  );
  const maxLedgerEntries = resolveCap(
    opts.maxLedgerEntries,
    MUSEUM_LIMITS.defaultMaxLedgerEntries,
    MUSEUM_LIMITS.maxLedgerEntriesCap,
  );
  const maxTrackedVisitors = resolveCap(
    opts.maxTrackedVisitors,
    MUSEUM_LIMITS.defaultMaxTrackedVisitors,
    4096,
  );

  const initialNowCandidate = opts.initialNowMs !== undefined ? opts.initialNowMs : opts.nowMs;
  const initialNowMs = isNonNegativeFinite(initialNowCandidate) ? initialNowCandidate : 0;
  const clockFn = typeof opts.clock === 'function' ? opts.clock : null;
  const initialAdmissionFee = isSafeNonNegativeInt(opts.admissionFee, MUSEUM_LIMITS.maxAdmissionFee)
    ? opts.admissionFee
    : MUSEUM_LIMITS.defaultAdmissionFee;

  let nowMs = initialNowMs;
  let exhibitSeq = 0;
  let guestbookSeq = 0;
  let ledgerSeq = 0;

  let admissionFee = initialAdmissionFee;
  let tipJarBalance = 0;
  let admissionBalance = 0;
  let totalTipsReceived = 0;
  let totalTipsWithdrawn = 0;
  let totalAdmissionCollected = 0;
  let totalAdmissionWithdrawn = 0;

  let totalVisitorViews = 0;
  let exhibitViewsTotal = 0;
  let guestbookEvictedCount = 0;
  let ledgerEvictedCount = 0;
  let lastError = null;

  const exhibits = new Map();
  let tourOrder = [];
  const guestbook = [];
  const ledger = [];
  const seenVisitors = new Set();
  const subscribers = new Set();

  function syncClockIfProvided() {
    if (!clockFn) return true;
    let next;
    try {
      next = clockFn();
    } catch {
      return false;
    }
    if (!isNonNegativeFinite(next) || next < nowMs) return false;
    nowMs = next;
    return true;
  }

  function recordError(code) {
    lastError = code;
    return deepFreeze({ ok: false, error: code, nowMs });
  }

  function pushLedger(entry) {
    if (ledger.length >= maxLedgerEntries) {
      ledger.shift();
      ledgerEvictedCount += 1;
    }
    const seq = ++ledgerSeq;
    const record = {
      seq,
      kind: entry.kind,
      source: entry.source ?? null,
      amount: entry.amount,
      actor: sanitizeText(entry.actor, MUSEUM_LIMITS.maxAuthorLength) || 'System',
      exhibitId: entry.exhibitId ?? null,
      note: sanitizeText(entry.note, MUSEUM_LIMITS.maxNoteLength),
      balanceAfter: tipJarBalance + admissionBalance,
      timestampMs: nowMs,
    };
    ledger.push(record);
    return record;
  }

  function cloneExhibit(record, tourPosition) {
    return {
      id: record.id,
      title: record.title,
      wing: record.wing,
      description: record.description,
      tourPosition,
      visitorViews: record.visitorViews,
      createdAtMs: record.createdAtMs,
      lastViewedAtMs: record.lastViewedAtMs,
      provenance: {
        crafter: record.provenance.crafter,
        serverEra: record.provenance.serverEra,
        originPlanet: record.provenance.originPlanet,
        serialSeed: record.provenance.serialSeed,
        serialHash: record.provenance.serialHash,
        appraisedValue: record.provenance.appraisedValue,
        objectTag: record.provenance.objectTag,
        objectType: record.provenance.objectType,
      },
    };
  }

  function buildSnapshot() {
    const wingCounts = createEmptyWingCounts();
    const orderedExhibits = [];
    let totalAppraisedValue = 0;

    for (let i = 0; i < tourOrder.length; i += 1) {
      const id = tourOrder[i];
      const rec = exhibits.get(id);
      if (!rec) continue;
      wingCounts[rec.wing] += 1;
      totalAppraisedValue += rec.provenance.appraisedValue;
      orderedExhibits.push(cloneExhibit(rec, i + 1));
    }

    const wingCountsPlain = {};
    for (let i = 0; i < EXHIBIT_WINGS.length; i += 1) {
      const wing = EXHIBIT_WINGS[i];
      wingCountsPlain[wing] = wingCounts[wing];
    }

    return deepFreeze({
      museumName,
      nowMs,
      parity: {
        objectTag: TANO_WIRE_TAG,
        objectType: TANO_OBJECT_TYPE,
        tagRegistered: TANO_TAG_REGISTERED,
      },
      wings: [...EXHIBIT_WINGS],
      wingCounts: wingCountsPlain,
      exhibits: orderedExhibits,
      tourOrder: [...tourOrder],
      exhibitCount: orderedExhibits.length,
      totalAppraisedValue,
      visitorStats: {
        totalViews: totalVisitorViews,
        uniqueVisitors: seenVisitors.size,
        exhibitViewsTotal,
      },
      guestbook: guestbook.map((item) => ({ ...item })),
      guestbookCount: guestbook.length,
      guestbookEvictedCount,
      finance: {
        admissionFee,
        tipJarBalance,
        admissionBalance,
        vaultBalance: tipJarBalance + admissionBalance,
        totalTipsReceived,
        totalTipsWithdrawn,
        totalAdmissionCollected,
        totalAdmissionWithdrawn,
        ledgerCount: ledger.length,
        ledgerEvictedCount,
      },
      ledger: ledger.map((item) => ({ ...item })),
      caps: {
        maxExhibits,
        maxGuestbookEntries,
        maxLedgerEntries,
      },
      lastError,
    });
  }

  function emit() {
    const snap = buildSnapshot();
    for (const listener of [...subscribers]) {
      try {
        listener(snap);
      } catch {
        // Subscriber errors must not break runtime transitions.
      }
    }
    return snap;
  }

  function addExhibit(input) {
    if (!isPlainObject(input)) return recordError('invalid_exhibit');
    if (hasForbiddenOwnKey(input)) return recordError('forbidden_key');
    syncClockIfProvided();

    if (exhibits.size >= maxExhibits) return recordError('exhibit_cap_reached');

    let id;
    if (input.id !== undefined && input.id !== '') {
      if (!isValidSafeKey(input.id)) return recordError('invalid_exhibit_id');
      id = input.id;
    } else {
      exhibitSeq += 1;
      id = `exhibit_${exhibitSeq}`;
      while (exhibits.has(id)) {
        exhibitSeq += 1;
        id = `exhibit_${exhibitSeq}`;
      }
    }
    if (exhibits.has(id)) return recordError('duplicate_exhibit_id');

    const title = sanitizeText(input.title, MUSEUM_LIMITS.maxTitleLength);
    if (!title) return recordError('invalid_title');

    const wing = normalizeWing(input.wing);
    if (!wing) return recordError('invalid_wing');

    const description = sanitizeText(input.description, MUSEUM_LIMITS.maxDescriptionLength);

    let provInput = {};
    if (input.provenance !== undefined) {
      if (!isPlainObject(input.provenance)) return recordError('invalid_provenance');
      if (hasForbiddenOwnKey(input.provenance)) return recordError('forbidden_key');
      provInput = input.provenance;
    }

    const rawAppraisal = provInput.appraisedValue !== undefined
      ? provInput.appraisedValue
      : input.appraisedValue;
    let appraisedValue = 0;
    if (rawAppraisal !== undefined) {
      if (!isSafeNonNegativeInt(rawAppraisal, MUSEUM_LIMITS.maxAppraisedValue)) {
        return recordError('invalid_appraised_value');
      }
      appraisedValue = rawAppraisal;
    }

    const crafter = sanitizeText(
      provInput.crafter !== undefined ? provInput.crafter : input.crafter,
      MUSEUM_LIMITS.maxProvenanceFieldLength,
    ) || 'Unknown';
    const serverEra = sanitizeText(
      provInput.serverEra !== undefined ? provInput.serverEra : input.serverEra,
      MUSEUM_LIMITS.maxProvenanceFieldLength,
    ) || 'NGE';
    const originPlanet = sanitizeText(
      provInput.originPlanet !== undefined ? provInput.originPlanet : input.originPlanet,
      MUSEUM_LIMITS.maxProvenanceFieldLength,
    ) || 'Corellia';
    const serialSeed = sanitizeText(
      provInput.serialSeed !== undefined ? provInput.serialSeed : (input.serialSeed ?? id),
      MUSEUM_LIMITS.maxProvenanceFieldLength,
    ) || id;

    const serialHash = computeProvenanceHash({
      objectTag: TANO_WIRE_TAG,
      id,
      title,
      wing,
      crafter,
      serverEra,
      originPlanet,
      serialSeed,
    });

    const record = {
      id,
      title,
      wing,
      description,
      visitorViews: 0,
      createdAtMs: nowMs,
      lastViewedAtMs: null,
      provenance: {
        crafter,
        serverEra,
        originPlanet,
        serialSeed,
        serialHash,
        appraisedValue,
        objectTag: TANO_WIRE_TAG,
        objectType: TANO_OBJECT_TYPE,
      },
    };

    exhibits.set(id, record);
    tourOrder.push(id);
    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      exhibit: cloneExhibit(record, tourOrder.length),
      snapshot,
    });
  }

  function removeExhibit(exhibitId) {
    if (!isValidSafeKey(exhibitId)) return recordError('invalid_exhibit_id');
    syncClockIfProvided();

    const existing = exhibits.get(exhibitId);
    if (!existing) return recordError('exhibit_not_found');

    const prevPos = tourOrder.indexOf(exhibitId);
    exhibits.delete(exhibitId);
    tourOrder = tourOrder.filter((id) => id !== exhibitId);
    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      removedId: exhibitId,
      exhibit: cloneExhibit(existing, prevPos >= 0 ? prevPos + 1 : 0),
      snapshot,
    });
  }

  function reorderExhibits(orderedIds) {
    if (!Array.isArray(orderedIds)) return recordError('invalid_order');
    syncClockIfProvided();

    if (orderedIds.length !== exhibits.size) return recordError('incomplete_order');

    const seen = new Set();
    const nextOrder = [];
    for (let i = 0; i < orderedIds.length; i += 1) {
      const id = orderedIds[i];
      if (!isValidSafeKey(id)) return recordError('invalid_exhibit_id');
      if (seen.has(id)) return recordError('duplicate_exhibit_id');
      if (!exhibits.has(id)) return recordError('exhibit_not_found');
      seen.add(id);
      nextOrder.push(id);
    }

    tourOrder = nextOrder;
    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      tourOrder: [...tourOrder],
      snapshot,
    });
  }

  function recordVisitorView(input = {}) {
    let exhibitId = null;
    let visitorName = '';
    let payAdmission = true;

    if (typeof input === 'string') {
      exhibitId = input;
    } else if (isPlainObject(input)) {
      if (hasForbiddenOwnKey(input)) return recordError('forbidden_key');
      if (input.exhibitId !== undefined && input.exhibitId !== null && input.exhibitId !== '') {
        exhibitId = input.exhibitId;
      }
      visitorName = sanitizeText(input.visitorName, MUSEUM_LIMITS.maxAuthorLength);
      if (input.payAdmission !== undefined) {
        payAdmission = Boolean(input.payAdmission);
      }
    } else {
      return recordError('invalid_visitor_event');
    }

    syncClockIfProvided();

    let exhibitRecord = null;
    if (exhibitId !== null) {
      if (!isValidSafeKey(exhibitId)) return recordError('invalid_exhibit_id');
      exhibitRecord = exhibits.get(exhibitId) ?? null;
      if (!exhibitRecord) return recordError('exhibit_not_found');
    }

    let admissionPaid = 0;
    if (payAdmission && admissionFee > 0) {
      const nextAdmission = admissionBalance + admissionFee;
      const nextTotalAdmission = totalAdmissionCollected + admissionFee;
      if (
        !Number.isSafeInteger(nextAdmission)
        || nextAdmission > MUSEUM_LIMITS.maxBalance
        || !Number.isSafeInteger(nextTotalAdmission)
      ) {
        return recordError('balance_overflow');
      }
      admissionBalance = nextAdmission;
      totalAdmissionCollected = nextTotalAdmission;
      admissionPaid = admissionFee;
      pushLedger({
        kind: 'admission',
        source: 'admission',
        amount: admissionFee,
        actor: visitorName || 'Visitor',
        exhibitId,
        note: exhibitRecord ? `Viewed ${exhibitRecord.title}` : 'Museum admission',
      });
    }

    totalVisitorViews += 1;
    if (visitorName && seenVisitors.size < maxTrackedVisitors) {
      seenVisitors.add(visitorName.toLowerCase());
    }
    if (exhibitRecord) {
      exhibitRecord.visitorViews += 1;
      exhibitRecord.lastViewedAtMs = nowMs;
      exhibitViewsTotal += 1;
    }

    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      exhibitId,
      exhibitViews: exhibitRecord ? exhibitRecord.visitorViews : null,
      totalVisitorViews,
      admissionPaid,
      snapshot,
    });
  }

  function signGuestbook(input) {
    if (!isPlainObject(input)) return recordError('invalid_guestbook_entry');
    if (hasForbiddenOwnKey(input)) return recordError('forbidden_key');
    syncClockIfProvided();

    const author = sanitizeText(input.author, MUSEUM_LIMITS.maxAuthorLength);
    if (!author) return recordError('invalid_author');

    const message = sanitizeText(input.message, MUSEUM_LIMITS.maxMessageLength);
    if (!message) return recordError('invalid_message');

    let rating = MUSEUM_LIMITS.maxRating;
    if (input.rating !== undefined) {
      if (
        typeof input.rating !== 'number'
        || !Number.isSafeInteger(input.rating)
        || input.rating < MUSEUM_LIMITS.minRating
        || input.rating > MUSEUM_LIMITS.maxRating
      ) {
        return recordError('invalid_rating');
      }
      rating = input.rating;
    }

    let exhibitId = null;
    if (input.exhibitId !== undefined && input.exhibitId !== null && input.exhibitId !== '') {
      if (!isValidSafeKey(input.exhibitId)) return recordError('invalid_exhibit_id');
      if (!exhibits.has(input.exhibitId)) return recordError('exhibit_not_found');
      exhibitId = input.exhibitId;
    }

    let evicted = false;
    if (guestbook.length >= maxGuestbookEntries) {
      guestbook.shift();
      guestbookEvictedCount += 1;
      evicted = true;
    }

    const seq = ++guestbookSeq;
    const entry = {
      id: `gb_${seq}`,
      seq,
      author,
      message,
      rating,
      exhibitId,
      createdAtMs: nowMs,
    };
    guestbook.push(entry);
    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      entry: { ...entry },
      evicted,
      evictedCount: guestbookEvictedCount,
      snapshot,
    });
  }

  function addTip(input) {
    if (!isPlainObject(input)) return recordError('invalid_tip');
    if (hasForbiddenOwnKey(input)) return recordError('forbidden_key');
    syncClockIfProvided();

    const amount = input.amount;
    if (!isSafePositiveInt(amount, MUSEUM_LIMITS.maxTipAmount)) {
      return recordError('invalid_amount');
    }

    const nextTipJar = tipJarBalance + amount;
    const nextVault = nextTipJar + admissionBalance;
    const nextTotal = totalTipsReceived + amount;
    if (
      !Number.isSafeInteger(nextTipJar)
      || !Number.isSafeInteger(nextVault)
      || nextVault > MUSEUM_LIMITS.maxBalance
      || !Number.isSafeInteger(nextTotal)
    ) {
      return recordError('balance_overflow');
    }

    let exhibitId = null;
    if (input.exhibitId !== undefined && input.exhibitId !== null && input.exhibitId !== '') {
      if (!isValidSafeKey(input.exhibitId)) return recordError('invalid_exhibit_id');
      if (!exhibits.has(input.exhibitId)) return recordError('exhibit_not_found');
      exhibitId = input.exhibitId;
    }

    const donor = sanitizeText(input.donor, MUSEUM_LIMITS.maxAuthorLength) || 'Anonymous';
    const note = sanitizeText(input.note, MUSEUM_LIMITS.maxNoteLength);

    tipJarBalance = nextTipJar;
    totalTipsReceived = nextTotal;
    const entry = pushLedger({
      kind: 'tip',
      source: 'tips',
      amount,
      actor: donor,
      exhibitId,
      note,
    });

    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      amount,
      tipJarBalance,
      totalTipsReceived,
      entry: { ...entry },
      snapshot,
    });
  }

  function withdrawTips(input = {}) {
    if (input !== undefined && !isPlainObject(input)) return recordError('invalid_withdrawal');
    if (hasForbiddenOwnKey(input)) return recordError('forbidden_key');
    syncClockIfProvided();

    const source = input.source === undefined ? 'tips' : input.source;
    if (typeof source !== 'string' || !MUSEUM_WITHDRAW_SOURCES.includes(source)) {
      return recordError('invalid_source');
    }

    const available = source === 'tips'
      ? tipJarBalance
      : source === 'admission'
        ? admissionBalance
        : tipJarBalance + admissionBalance;

    let amount;
    if (input.amount === undefined || input.amount === null) {
      amount = available;
    } else {
      if (!isSafePositiveInt(input.amount, MUSEUM_LIMITS.maxBalance)) {
        return recordError('invalid_amount');
      }
      amount = input.amount;
    }

    if (amount <= 0 || amount > available) {
      return recordError('insufficient_funds');
    }

    if (source === 'tips') {
      tipJarBalance -= amount;
      totalTipsWithdrawn += amount;
    } else if (source === 'admission') {
      admissionBalance -= amount;
      totalAdmissionWithdrawn += amount;
    } else {
      const fromTips = Math.min(tipJarBalance, amount);
      const fromAdmission = amount - fromTips;
      tipJarBalance -= fromTips;
      totalTipsWithdrawn += fromTips;
      admissionBalance -= fromAdmission;
      totalAdmissionWithdrawn += fromAdmission;
    }

    const recipient = sanitizeText(input.recipient, MUSEUM_LIMITS.maxAuthorLength) || 'Curator';
    const note = sanitizeText(input.note, MUSEUM_LIMITS.maxNoteLength);
    const entry = pushLedger({
      kind: 'withdrawal',
      source,
      amount,
      actor: recipient,
      exhibitId: null,
      note: note || `Withdrew ${amount} cr from ${source}`,
    });

    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      withdrawn: amount,
      source,
      tipJarBalance,
      admissionBalance,
      totalWithdrawn: totalTipsWithdrawn + totalAdmissionWithdrawn,
      entry: { ...entry },
      snapshot,
    });
  }

  function setAdmissionFee(fee) {
    syncClockIfProvided();
    if (!isSafeNonNegativeInt(fee, MUSEUM_LIMITS.maxAdmissionFee)) {
      return recordError('invalid_fee');
    }

    const previousFee = admissionFee;
    admissionFee = fee;
    pushLedger({
      kind: 'fee_change',
      source: 'admission',
      amount: fee,
      actor: 'Curator',
      exhibitId: null,
      note: `Admission fee changed from ${previousFee} to ${fee}`,
    });

    lastError = null;
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      admissionFee,
      previousFee,
      snapshot,
    });
  }

  function tick(explicitNowMs) {
    if (explicitNowMs === undefined) {
      if (clockFn) {
        let next;
        try {
          next = clockFn();
        } catch {
          return deepFreeze({ ok: false, error: 'invalid_timestamp', nowMs });
        }
        if (!isNonNegativeFinite(next)) {
          return deepFreeze({ ok: false, error: 'invalid_timestamp', nowMs });
        }
        if (next < nowMs) {
          return deepFreeze({ ok: false, error: 'clock_regression', nowMs });
        }
        const deltaMs = next - nowMs;
        nowMs = next;
        return deepFreeze({
          ok: true,
          nowMs,
          deltaMs,
          exhibitCount: exhibits.size,
          guestbookCount: guestbook.length,
          visitorCount: totalVisitorViews,
        });
      }
      return deepFreeze({
        ok: true,
        nowMs,
        deltaMs: 0,
        exhibitCount: exhibits.size,
        guestbookCount: guestbook.length,
        visitorCount: totalVisitorViews,
      });
    }

    if (!isNonNegativeFinite(explicitNowMs)) {
      return deepFreeze({ ok: false, error: 'invalid_timestamp', nowMs });
    }
    if (explicitNowMs < nowMs) {
      return deepFreeze({ ok: false, error: 'clock_regression', nowMs });
    }
    const deltaMs = explicitNowMs - nowMs;
    nowMs = explicitNowMs;
    return deepFreeze({
      ok: true,
      nowMs,
      deltaMs,
      exhibitCount: exhibits.size,
      guestbookCount: guestbook.length,
      visitorCount: totalVisitorViews,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!subscribers.has(fn) && subscribers.size >= MUSEUM_LIMITS.maxSubscribers) {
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
    exhibits.clear();
    tourOrder = [];
    guestbook.length = 0;
    ledger.length = 0;
    seenVisitors.clear();
    nowMs = initialNowMs;
    exhibitSeq = 0;
    guestbookSeq = 0;
    ledgerSeq = 0;
    admissionFee = initialAdmissionFee;
    tipJarBalance = 0;
    admissionBalance = 0;
    totalTipsReceived = 0;
    totalTipsWithdrawn = 0;
    totalAdmissionCollected = 0;
    totalAdmissionWithdrawn = 0;
    totalVisitorViews = 0;
    exhibitViewsTotal = 0;
    guestbookEvictedCount = 0;
    ledgerEvictedCount = 0;
    lastError = null;
    return emit();
  }

  return Object.freeze({
    addExhibit,
    removeExhibit,
    reorderExhibits,
    recordVisitorView,
    signGuestbook,
    addTip,
    withdrawTips,
    setAdmissionFee,
    tick,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

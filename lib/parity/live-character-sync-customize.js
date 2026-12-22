// Live Character Sheet, Appearance/Stats Customization & PLAY Tag runtime.
// Wired directly to SWG parity codecs in lib/parity/:
//   - lib/parity/character-messages.js (CharacterSheetResponseMessage,
//     CharacterSheetResponseResLoc, EditAppearanceMessage, EditStatsMessage,
//     FactionResponseMessage, PlayerMoneyResponse, CharacterStateStore)
//   - lib/parity/object-baselines.js (OBJECT_TAGS.PLAY, BASELINE_PACKAGE_IDS,
//     ObjectDeltaAccumulator)
//   - lib/parity/client-misc-messages.js (ExpertiseRequestMessage,
//     StomachRequestMessage, VerifyPlayerNameMessage codecs)
//   - lib/parity/controller-wave5.js (CM_biographyRetrieved=475,
//     CM_setCurrentWorkingSkill=1115, CM_setProfessionTemplate=1116,
//     CM_openCustomizationWindow=1226)
//   - lib/parity/controller-wave7.js (CM_imageDesignerCancel=569,
//     CM_customizeFinished=1225)
//   - lib/parity/index.js (parseParityMessage, parseParityObjectMessage,
//     parseParityControllerPayload)
//
// Pure, zero-host-path ESM using standard Uint8Array/DataView only.
// No Node builtins, no binary-global references, deep-frozen immutable snapshots.

import { opcode } from '../login.js';
import {
  CHARACTER_MESSAGE_NAMES,
  CharacterStateStore,
} from './character-messages.js';
import {
  OBJECT_TAGS,
  ObjectDeltaAccumulator,
} from './object-baselines.js';
import {
  encodeVerifyPlayerNameMessage,
} from './client-misc-messages.js';
import { CONTROLLER_WAVE5_CODES } from './controller-wave5.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import {
  parseParityControllerPayload,
  parseParityMessage,
  parseParityObjectMessage,
} from './index.js';

const OBJ_CONTROLLER_OPCODE = opcode('ObjControllerMessage');
const BASELINES_OPCODE = opcode('BaselinesMessage');
const DELTAS_OPCODE = opcode('DeltasMessage');
const CHARACTER_MSG_SET = new Set(CHARACTER_MESSAGE_NAMES);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_./:-]{0,63}$/;
const SAFE_FACTION_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;
const NAME_CHARS_RE = /^[A-Za-z][A-Za-z' -]*$/;
const DOUBLE_SEP_RE = /[' -]{2,}/;
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const INT64_STR_RE = /^(?:0|-?[1-9]\d{0,18})$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

const CORE_FACTIONS = new Set(['rebel', 'imperial', 'criminal']);
const RESERVED_NAMES = new Set([
  'admin',
  'administrator',
  'csr',
  'dev',
  'developer',
  'gm',
  'moderator',
  'staff',
  'support',
  'system',
]);

export const CHARACTER_SYNC_CM_CODES = Object.freeze({
  CM_biographyRetrieved: CONTROLLER_WAVE5_CODES.CM_biographyRetrieved, // 475
  CM_imageDesignerCancel: CONTROLLER_WAVE7_CODES.CM_imageDesignerCancel, // 569
  CM_setCurrentWorkingSkill: CONTROLLER_WAVE5_CODES.CM_setCurrentWorkingSkill, // 1115
  CM_setProfessionTemplate: CONTROLLER_WAVE5_CODES.CM_setProfessionTemplate, // 1116
  CM_customizeFinished: CONTROLLER_WAVE7_CODES.CM_customizeFinished, // 1225
  CM_openCustomizationWindow: CONTROLLER_WAVE5_CODES.CM_openCustomizationWindow, // 1226
});

const SUPPORTED_CM_CODE_SET = new Set(Object.values(CHARACTER_SYNC_CM_CODES));

export const CHARACTER_SYNC_LIMITS = Object.freeze({
  maxFactions: 256,
  maxSkills: 512,
  maxTitles: 128,
  maxAppearanceVars: 128,
  maxAttributes: 16,
  maxHistory: 64,
  maxBioLength: 2048,
  maxLots: 100,
  defaultMaxLots: 10,
  minFactionStanding: -5000,
  maxFactionStanding: 5000,
  minNameLength: 3,
  maxNameLength: 32,
  maxMorphChanges: 128,
  maxIndexChanges: 128,
  maxAppearanceValueAbs: 1_000_000,
  maxExpertiseList: 256,
  maxStomachValue: 1000,
  defaultMaxStomach: 100,
});

// --- Pure guards & utilities ---

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function isSafeVarKey(key) {
  return typeof key === 'string' && SAFE_KEY_RE.test(key) && !FORBIDDEN_KEYS.has(key);
}

function isSafeFactionKey(key) {
  return typeof key === 'string' && SAFE_FACTION_RE.test(key) && !FORBIDDEN_KEYS.has(key);
}

function isUsableByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !(bytes.buffer && bytes.buffer.detached);
  } catch {
    return false;
  }
}

function makeDataView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function sanitizeText(value, maxLen = 256) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.isWellFormed === 'function' && !value.isWellFormed()
    ? value.toWellFormed()
    : value;
  return wellFormed.replace(CONTROL_AND_BIDI_RE, '').slice(0, maxLen);
}

function sanitizeBio(value, maxLen = CHARACTER_SYNC_LIMITS.maxBioLength) {
  if (typeof value !== 'string') return '';
  const wellFormed = typeof value.isWellFormed === 'function' && !value.isWellFormed()
    ? value.toWellFormed()
    : value;
  return wellFormed
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, '')
    .slice(0, maxLen);
}

function normalizeId(value) {
  if (typeof value === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return BigInt(value).toString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!INT64_STR_RE.test(trimmed)) return null;
    const big = BigInt(trimmed);
    if (big < INT64_MIN || big > INT64_MAX) return null;
    return big.toString();
  }
  return null;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function cloneFiniteVec(vec) {
  if (!vec || typeof vec !== 'object') return null;
  if (!Number.isFinite(vec.x) || !Number.isFinite(vec.y) || !Number.isFinite(vec.z)) return null;
  return { x: vec.x, y: vec.y, z: vec.z };
}

function pushBounded(list, item, maxLen) {
  list.push(item);
  if (list.length > maxLen) {
    list.splice(0, list.length - maxLen);
  }
}

function roundDiff(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1_000_000) / 1_000_000;
}

function createSafeRecord(entries) {
  const obj = Object.create(null);
  for (const [k, v] of entries) {
    if (isForbiddenKey(k)) continue;
    obj[k] = v;
  }
  return obj;
}

function deepFreeze(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
  if (seen.has(value)) return value;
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

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function encodeObjControllerPacket(controllerId, receiverIdStr, payloadBytes) {
  const headerSize = 26;
  const payload = payloadBytes instanceof Uint8Array ? payloadBytes : new Uint8Array(0);
  const out = new Uint8Array(headerSize + payload.byteLength);
  const dv = makeDataView(out);
  dv.setUint16(0, 5, true); // memberCount = 5
  dv.setUint32(2, OBJ_CONTROLLER_OPCODE, true);
  dv.setUint32(6, 0x23, true); // flags
  dv.setInt32(10, controllerId, true);
  dv.setBigInt64(14, BigInt(receiverIdStr), true);
  dv.setUint32(22, 0, true); // value
  out.set(payload, headerSize);
  return out;
}

function encodeBioRequestPayload(objectIdStr) {
  // Matches CM_biographyRetrieved (475) layout: i64 characterId + u32 wideLen (0).
  const out = new Uint8Array(12);
  const dv = makeDataView(out);
  dv.setBigInt64(0, BigInt(objectIdStr), true);
  dv.setUint32(8, 0, true);
  return out;
}

function copyToUint8Array(bytes) {
  if (!isUsableByteView(bytes)) return new Uint8Array(0);
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
}

function normalizeGcwRegion(region) {
  if (!region || typeof region !== 'object') return null;
  return {
    regionName: sanitizeText(region.regionName, 128),
    valid: Boolean(region.valid),
    active: Boolean(region.active),
  };
}

function sanitizeImageDesignCancel(msg) {
  const morphs = [];
  if (Array.isArray(msg.morphChanges)) {
    const count = Math.min(msg.morphChanges.length, CHARACTER_SYNC_LIMITS.maxMorphChanges);
    for (let i = 0; i < count; i += 1) {
      const entry = msg.morphChanges[i];
      if (!entry || typeof entry !== 'object') continue;
      if (!isSafeVarKey(entry.name)) continue;
      if (typeof entry.value !== 'number' || !Number.isFinite(entry.value)) continue;
      morphs.push({ name: entry.name, value: entry.value });
    }
  }
  const indexes = [];
  if (Array.isArray(msg.indexChanges)) {
    const count = Math.min(msg.indexChanges.length, CHARACTER_SYNC_LIMITS.maxIndexChanges);
    for (let i = 0; i < count; i += 1) {
      const entry = msg.indexChanges[i];
      if (!entry || typeof entry !== 'object') continue;
      if (!isSafeVarKey(entry.name)) continue;
      if (typeof entry.value !== 'number' || !Number.isFinite(entry.value)) continue;
      indexes.push({ name: entry.name, value: Math.trunc(entry.value) });
    }
  }
  return {
    designerId: normalizeId(msg.designerId),
    recipientId: normalizeId(msg.recipientId),
    terminalId: normalizeId(msg.terminalId),
    newHairSet: Boolean(msg.newHairSet),
    newHairAsset: sanitizeText(msg.newHairAsset, 192),
    hairCustomizationData: sanitizeText(msg.hairCustomizationData, 512),
    designType: Number.isFinite(msg.designType) ? Math.trunc(msg.designType) : 0,
    startingTime: Number.isFinite(msg.startingTime) ? Math.trunc(msg.startingTime) : 0,
    designerRequiredCredits: Number.isFinite(msg.designerRequiredCredits) ? Math.trunc(msg.designerRequiredCredits) : 0,
    recipientPaidCredits: Number.isFinite(msg.recipientPaidCredits) ? Math.trunc(msg.recipientPaidCredits) : 0,
    accepted: Boolean(msg.accepted),
    origin: Number.isFinite(msg.origin) ? Math.trunc(msg.origin) : 0,
    bodySkillMod: Number.isFinite(msg.bodySkillMod) ? Math.trunc(msg.bodySkillMod) : 0,
    faceSkillMod: Number.isFinite(msg.faceSkillMod) ? Math.trunc(msg.faceSkillMod) : 0,
    markingsSkillMod: Number.isFinite(msg.markingsSkillMod) ? Math.trunc(msg.markingsSkillMod) : 0,
    hairSkillMod: Number.isFinite(msg.hairSkillMod) ? Math.trunc(msg.hairSkillMod) : 0,
    morphChanges: morphs,
    indexChanges: indexes,
    holoEmote: sanitizeText(msg.holoEmote, 96),
  };
}

export function validatePlayerName(name, opts = {}) {
  const minLen = clampInt(opts.minLength, CHARACTER_SYNC_LIMITS.minNameLength, 1, 32);
  const maxLen = clampInt(opts.maxLength, CHARACTER_SYNC_LIMITS.maxNameLength, minLen, 64);
  if (typeof name !== 'string') {
    return Object.freeze({ valid: false, name: '', reason: 'Name must be a string.' });
  }
  const clean = sanitizeText(name, maxLen + 16).trim();
  if (clean.length === 0) {
    return Object.freeze({ valid: false, name: '', reason: 'Name cannot be empty.' });
  }
  if (typeof clean.isWellFormed === 'function' && !clean.isWellFormed()) {
    return Object.freeze({ valid: false, name: '', reason: 'Name contains malformed Unicode.' });
  }
  if (clean.length < minLen) {
    return Object.freeze({ valid: false, name: clean, reason: `Name must be at least ${minLen} characters.` });
  }
  if (clean.length > maxLen) {
    return Object.freeze({ valid: false, name: clean, reason: `Name must be at most ${maxLen} characters.` });
  }
  if (!NAME_CHARS_RE.test(clean)) {
    return Object.freeze({ valid: false, name: clean, reason: 'Name must start with a letter and use only letters, spaces, hyphens, or apostrophes.' });
  }
  if (DOUBLE_SEP_RE.test(clean)) {
    return Object.freeze({ valid: false, name: clean, reason: 'Name cannot contain consecutive spaces, hyphens, or apostrophes.' });
  }
  const firstToken = clean.split(/\s+/)[0].toLowerCase();
  if (RESERVED_NAMES.has(firstToken) || RESERVED_NAMES.has(clean.toLowerCase())) {
    return Object.freeze({ valid: false, name: clean, reason: 'Name is reserved.' });
  }
  return Object.freeze({ valid: true, name: clean, reason: 'ok' });
}

export function createCharacterSyncCustomizeRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clock = typeof options.clock === 'function' ? options.clock : () => 0;
  const maxLots = clampInt(options.maxLots, CHARACTER_SYNC_LIMITS.defaultMaxLots, 1, CHARACTER_SYNC_LIMITS.maxLots);
  const maxFactions = clampInt(options.maxFactions, CHARACTER_SYNC_LIMITS.maxFactions, 1, 1024);
  const maxSkills = clampInt(options.maxSkills, CHARACTER_SYNC_LIMITS.maxSkills, 1, 2048);
  const maxTitles = clampInt(options.maxTitles, CHARACTER_SYNC_LIMITS.maxTitles, 1, 512);
  const maxAppearanceVars = clampInt(options.maxAppearanceVars, CHARACTER_SYNC_LIMITS.maxAppearanceVars, 1, 512);
  const maxHistory = clampInt(options.maxHistory, CHARACTER_SYNC_LIMITS.maxHistory, 1, 256);
  const maxBioLength = clampInt(options.maxBioLength, CHARACTER_SYNC_LIMITS.maxBioLength, 1, 8192);
  const minFactionStanding = clampInt(
    options.minFactionStanding,
    CHARACTER_SYNC_LIMITS.minFactionStanding,
    -1_000_000,
    0,
  );
  const maxFactionStanding = clampInt(
    options.maxFactionStanding,
    CHARACTER_SYNC_LIMITS.maxFactionStanding,
    0,
    1_000_000,
  );
  const defaultSourceNetworkId = normalizeId(options.characterId ?? options.sourceNetworkId ?? '0') ?? '0';

  const subscribers = new Set();

  let store;
  let accumulator;
  let characterId;
  let playObjectId;
  let coreFactions;
  let npcStandings;
  let skillsSet;
  let titlesSet;
  let currentWorkingSkill;
  let professionTemplate;
  let stomach;
  let expertiseState;
  let biography;
  let appearanceVars;
  let appearanceBaseline;
  let rawAppearanceData;
  let scaleFactor;
  let statsState;
  let customization;
  let nameCheck;
  let counters;
  let lastUpdatedAt;
  let cachedSnapshot;

  function initState() {
    store = new CharacterStateStore();
    accumulator = new ObjectDeltaAccumulator({ maxObjects: 64, maxGaps: 64 });
    characterId = normalizeId(options.characterId) ?? null;
    playObjectId = null;

    coreFactions = { rebel: 0, imperial: 0, criminal: 0 };
    npcStandings = new Map();
    skillsSet = new Set();
    titlesSet = new Set();
    currentWorkingSkill = '';
    professionTemplate = '';

    stomach = {
      food: 0,
      drink: 0,
      maxFood: CHARACTER_SYNC_LIMITS.defaultMaxStomach,
      maxDrink: CHARACTER_SYNC_LIMITS.defaultMaxStomach,
      requestCount: 0,
      lastRequestedAt: null,
    };

    expertiseState = {
      requestedCount: 0,
      lastClearFirst: false,
      pendingList: [],
      history: [],
    };

    biography = {
      characterId,
      text: '',
      status: 'idle',
      requestedObjectId: null,
      requestCount: 0,
      lastRequestedAt: null,
      requests: [],
    };

    appearanceVars = new Map();
    appearanceBaseline = new Map();
    if (options.initialAppearance && typeof options.initialAppearance === 'object' && !Array.isArray(options.initialAppearance)) {
      for (const [k, v] of Object.entries(options.initialAppearance)) {
        if (!isSafeVarKey(k) || typeof v !== 'number' || !Number.isFinite(v)) continue;
        if (Math.abs(v) > CHARACTER_SYNC_LIMITS.maxAppearanceValueAbs) continue;
        if (appearanceVars.size >= maxAppearanceVars) break;
        appearanceVars.set(k, v);
        appearanceBaseline.set(k, v);
      }
    }
    rawAppearanceData = '';
    scaleFactor = 1;

    statsState = {
      targetId: null,
      attributes: [],
      maxAttributes: [],
      unmodifiedMaxAttributes: [],
      baselineAttributes: [],
      level: null,
    };

    customization = {
      open: false,
      targetId: null,
      paletteName: '',
      openedAt: null,
      lastFinishedAt: null,
      lastFinished: null,
      lastCancel: null,
      history: [],
    };

    nameCheck = {
      status: 'idle',
      name: '',
      sourceNetworkId: defaultSourceNetworkId,
      valid: null,
      reason: '',
      lastCheckedAt: null,
      history: [],
    };

    counters = {
      packetsApplied: 0,
      packetsIgnored: 0,
      packetsInvalid: 0,
      messagesApplied: 0,
      messagesRejected: 0,
      playBaselinesApplied: 0,
      playDeltasApplied: 0,
    };

    lastUpdatedAt = null;
    cachedSnapshot = null;
  }

  initState();

  function touch() {
    const t = clock();
    lastUpdatedAt = Number.isFinite(t) ? t : 0;
    cachedSnapshot = null;
  }

  function addSkill(name) {
    const clean = sanitizeText(name, 96).trim();
    if (!clean || isForbiddenKey(clean)) return;
    if (skillsSet.size < maxSkills || skillsSet.has(clean)) {
      skillsSet.add(clean);
    }
  }

  function addTitle(name) {
    const clean = sanitizeText(name, 96).trim();
    if (!clean || isForbiddenKey(clean)) return;
    if (titlesSet.size < maxTitles || titlesSet.has(clean)) {
      titlesSet.add(clean);
    }
  }

  function computeAppearanceDiff() {
    const keys = new Set([...appearanceBaseline.keys(), ...appearanceVars.keys()]);
    const diff = [];
    for (const key of keys) {
      if (!isSafeVarKey(key)) continue;
      const before = appearanceBaseline.has(key) ? appearanceBaseline.get(key) : 0;
      const after = appearanceVars.has(key) ? appearanceVars.get(key) : 0;
      if (before !== after) {
        diff.push({ key, before, after, delta: roundDiff(after - before) });
      }
    }
    diff.sort((a, b) => a.key.localeCompare(b.key));
    return diff;
  }

  function computeStatsDiff() {
    const len = Math.max(statsState.baselineAttributes.length, statsState.attributes.length);
    const diff = [];
    for (let i = 0; i < len; i += 1) {
      const before = Number.isFinite(statsState.baselineAttributes[i]) ? statsState.baselineAttributes[i] : 0;
      const after = Number.isFinite(statsState.attributes[i]) ? statsState.attributes[i] : 0;
      if (before !== after) {
        diff.push({ index: i, before, after, delta: roundDiff(after - before) });
      }
    }
    return diff;
  }

  function syncPlayDerivedFields(msg) {
    if (!msg.fields || typeof msg.fields !== 'object') return;
    if (typeof msg.fields.skillTitle === 'string' && msg.fields.skillTitle) {
      addTitle(msg.fields.skillTitle);
    }
    if (typeof msg.fields.skillTemplate === 'string' && msg.fields.skillTemplate) {
      professionTemplate = sanitizeText(msg.fields.skillTemplate, 96);
    }
    if (Number.isFinite(msg.fields.privledgedTitle) && msg.fields.privledgedTitle > 0) {
      addTitle(`privileged_${Math.trunc(msg.fields.privledgedTitle)}`);
    }
  }

  function syncCreoDerivedFields(objId) {
    const creo = accumulator.getObject(objId);
    if (!creo || !creo.fields) return;
    const f = creo.fields;
    if (Number.isFinite(f.cashBalance) || Number.isFinite(f.bankBalance)) {
      const prev = store.snapshot().money;
      const cash = Number.isFinite(f.cashBalance) ? Math.trunc(f.cashBalance) : (prev?.cash ?? 0);
      const bank = Number.isFinite(f.bankBalance) ? Math.trunc(f.bankBalance) : (prev?.bank ?? 0);
      store.apply({ type: 'PlayerMoneyResponse', cash, bank });
    }
    if (f.skills && f.skills.set instanceof Set) {
      for (const s of f.skills.set) addSkill(s);
    }
    if (typeof f.appearanceData === 'string') {
      rawAppearanceData = sanitizeText(f.appearanceData, 1024);
    }
    if (Number.isFinite(f.scaleFactor)) {
      scaleFactor = f.scaleFactor;
    }
    if (Number.isFinite(f.level)) {
      statsState.level = Math.trunc(f.level);
    }
    if (f.attributes && Array.isArray(f.attributes.values)) {
      const vals = f.attributes.values
        .slice(0, CHARACTER_SYNC_LIMITS.maxAttributes)
        .filter((n) => typeof n === 'number' && Number.isFinite(n))
        .map((n) => Math.trunc(n));
      if (statsState.baselineAttributes.length === 0 && vals.length > 0) {
        statsState.baselineAttributes = vals.slice();
      }
      statsState.attributes = vals;
    }
    if (f.maxAttributes && Array.isArray(f.maxAttributes.values)) {
      statsState.maxAttributes = f.maxAttributes.values
        .slice(0, CHARACTER_SYNC_LIMITS.maxAttributes)
        .filter((n) => typeof n === 'number' && Number.isFinite(n))
        .map((n) => Math.trunc(n));
    }
    if (f.unmodifiedMaxAttributes && Array.isArray(f.unmodifiedMaxAttributes.values)) {
      statsState.unmodifiedMaxAttributes = f.unmodifiedMaxAttributes.values
        .slice(0, CHARACTER_SYNC_LIMITS.maxAttributes)
        .filter((n) => typeof n === 'number' && Number.isFinite(n))
        .map((n) => Math.trunc(n));
    }
  }

  function buildPlaySnapshot() {
    const obj = playObjectId ? accumulator.getObject(playObjectId) : null;
    if (!obj) {
      return {
        id: null,
        wireTag: OBJECT_TAGS.PLAY,
        tagName: 'PLAY',
        skillTitle: '',
        skillTemplate: '',
        bornDate: null,
        playedTime: null,
        roleIconChoice: null,
        currentGcwPoints: 0,
        currentPvpKills: 0,
        lifetimeGcwPoints: '0',
        lifetimePvpKills: 0,
        currentGcwRank: 0,
        currentGcwRankProgress: 0,
        maxGcwImperialRank: 0,
        maxGcwRebelRank: 0,
        citizenshipCity: '',
        citizenshipType: 0,
        privledgedTitle: 0,
        showBackpack: true,
        showHelmet: true,
        objectName: '',
        volume: 0,
        complexity: 0,
        collectionsBytesCount: 0,
        collections2BytesCount: 0,
        cityGcwDefenderRegion: null,
        guildGcwDefenderRegion: null,
        squelchedById: null,
        squelchedByName: '',
        squelchExpireTimeServerEpoch: 0,
        environmentFlags: 0,
        defaultAttackOverride: '',
        gaps: [],
      };
    }
    const f = obj.fields;
    return {
      id: obj.id,
      wireTag: obj.wireTag,
      tagName: obj.tagName,
      skillTitle: sanitizeText(f.skillTitle, 96),
      skillTemplate: sanitizeText(f.skillTemplate, 96),
      bornDate: Number.isFinite(f.bornDate) ? Math.trunc(f.bornDate) : null,
      playedTime: Number.isFinite(f.playedTime) ? Math.trunc(f.playedTime) : null,
      roleIconChoice: Number.isFinite(f.roleIconChoice) ? Math.trunc(f.roleIconChoice) : null,
      currentGcwPoints: Number.isFinite(f.currentGcwPoints) ? Math.trunc(f.currentGcwPoints) : 0,
      currentPvpKills: Number.isFinite(f.currentPvpKills) ? Math.trunc(f.currentPvpKills) : 0,
      lifetimeGcwPoints: typeof f.lifetimeGcwPoints === 'string' ? f.lifetimeGcwPoints : '0',
      lifetimePvpKills: Number.isFinite(f.lifetimePvpKills) ? Math.trunc(f.lifetimePvpKills) : 0,
      currentGcwRank: Number.isFinite(f.currentGcwRank) ? Math.trunc(f.currentGcwRank) : 0,
      currentGcwRankProgress: Number.isFinite(f.currentGcwRankProgress) ? f.currentGcwRankProgress : 0,
      maxGcwImperialRank: Number.isFinite(f.maxGcwImperialRank) ? Math.trunc(f.maxGcwImperialRank) : 0,
      maxGcwRebelRank: Number.isFinite(f.maxGcwRebelRank) ? Math.trunc(f.maxGcwRebelRank) : 0,
      citizenshipCity: sanitizeText(f.citizenshipCity, 96),
      citizenshipType: Number.isFinite(f.citizenshipType) ? Math.trunc(f.citizenshipType) : 0,
      privledgedTitle: Number.isFinite(f.privledgedTitle) ? Math.trunc(f.privledgedTitle) : 0,
      showBackpack: f.showBackpack !== undefined ? Boolean(f.showBackpack) : true,
      showHelmet: f.showHelmet !== undefined ? Boolean(f.showHelmet) : true,
      objectName: sanitizeText(f.objectName, 96),
      volume: Number.isFinite(f.volume) ? Math.trunc(f.volume) : 0,
      complexity: Number.isFinite(f.complexity) ? f.complexity : 0,
      collectionsBytesCount: f.collections?.numInUseBytes ?? 0,
      collections2BytesCount: f.collections2?.numInUseBytes ?? 0,
      cityGcwDefenderRegion: normalizeGcwRegion(f.cityGcwDefenderRegion),
      guildGcwDefenderRegion: normalizeGcwRegion(f.guildGcwDefenderRegion),
      squelchedById: normalizeId(f.squelchedById),
      squelchedByName: sanitizeText(f.squelchedByName, 96),
      squelchExpireTimeServerEpoch: Number.isFinite(f.squelchExpireTimeServerEpoch)
        ? Math.trunc(f.squelchExpireTimeServerEpoch)
        : 0,
      environmentFlags: Number.isFinite(f.environmentFlags) ? Math.trunc(f.environmentFlags) : 0,
      defaultAttackOverride: sanitizeText(f.defaultAttackOverride, 96),
      gaps: obj.gaps.map((g) => ({
        packageId: g.packageId,
        fieldName: g.fieldName,
        expectedAfter: g.expectedAfter,
        received: g.received,
      })),
    };
  }

  function getSnapshot() {
    if (cachedSnapshot) return cachedSnapshot;
    const cs = store.snapshot();
    const rawSheet = cs.sheet;
    const money = cs.money;
    const cash = Number.isFinite(money?.cash) ? Math.trunc(money.cash) : 0;
    const bank = Number.isFinite(money?.bank) ? Math.trunc(money.bank) : 0;
    const lotsUsed = Number.isFinite(rawSheet?.lotsUsed) ? Math.max(0, Math.trunc(rawSheet.lotsUsed)) : 0;
    const playObject = buildPlaySnapshot();
    const appearanceDiff = computeAppearanceDiff();
    const statsDiff = computeStatsDiff();

    const snap = {
      characterId,
      sheet: {
        bornDate: Number.isFinite(rawSheet?.bornDate) ? Math.trunc(rawSheet.bornDate) : playObject.bornDate,
        played: Number.isFinite(rawSheet?.played) ? Math.trunc(rawSheet.played) : playObject.playedTime,
        bind: {
          planet: sanitizeText(rawSheet?.bindPlanet, 96),
          loc: cloneFiniteVec(rawSheet?.bindLoc),
        },
        bank: {
          planet: sanitizeText(rawSheet?.bankPlanet, 96),
          loc: cloneFiniteVec(rawSheet?.bankLoc),
        },
        home: {
          planet: sanitizeText(rawSheet?.residencePlanet, 96),
          loc: cloneFiniteVec(rawSheet?.residenceLoc),
          raw: sanitizeText(rawSheet?.residenceLocRaw, 192),
          parsed: rawSheet?.parsedResidence
            ? {
                planet: sanitizeText(rawSheet.parsedResidence.planet, 96),
                x: rawSheet.parsedResidence.x,
                y: rawSheet.parsedResidence.y,
                z: rawSheet.parsedResidence.z,
              }
            : null,
          citizensOf: sanitizeText(rawSheet?.citizensOf, 96),
        },
        spouseName: sanitizeText(rawSheet?.spouseName, 96),
        lotsUsed,
        maxLots,
        lotsRemaining: Math.max(0, maxLots - lotsUsed),
      },
      factions: {
        rebel: coreFactions.rebel,
        imperial: coreFactions.imperial,
        criminal: coreFactions.criminal,
        npc: Array.from(npcStandings, ([name, value]) => ({ name, value }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      },
      credits: {
        cash,
        bank,
        total: cash + bank,
      },
      stomach: {
        food: stomach.food,
        drink: stomach.drink,
        maxFood: stomach.maxFood,
        maxDrink: stomach.maxDrink,
        requestCount: stomach.requestCount,
        lastRequestedAt: stomach.lastRequestedAt,
      },
      skills: [...skillsSet].sort(),
      currentWorkingSkill,
      professionTemplate,
      titles: {
        skillTitle: playObject.skillTitle,
        privledgedTitle: playObject.privledgedTitle,
        list: [...titlesSet].sort(),
      },
      expertise: {
        requestedCount: expertiseState.requestedCount,
        lastClearFirst: expertiseState.lastClearFirst,
        pendingList: [...expertiseState.pendingList],
        history: expertiseState.history.map((h) => ({
          clearAllExpertisesFirst: h.clearAllExpertisesFirst,
          addExpertisesList: [...h.addExpertisesList],
          at: h.at,
        })),
      },
      playObject,
      biography: {
        characterId: biography.characterId,
        text: biography.text,
        status: biography.status,
        requestedObjectId: biography.requestedObjectId,
        requestCount: biography.requestCount,
        lastRequestedAt: biography.lastRequestedAt,
        requests: biography.requests.map((r) => ({ objectId: r.objectId, at: r.at })),
      },
      edits: {
        appearanceTargetId: normalizeId(cs.edits?.appearanceTargetId),
        statsTargetId: normalizeId(cs.edits?.statsTargetId),
      },
      appearance: {
        vars: createSafeRecord(appearanceVars.entries()),
        baseline: createSafeRecord(appearanceBaseline.entries()),
        diff: appearanceDiff,
        rawAppearanceData,
        scaleFactor,
      },
      stats: {
        targetId: statsState.targetId,
        attributes: statsState.attributes.slice(),
        maxAttributes: statsState.maxAttributes.slice(),
        unmodifiedMaxAttributes: statsState.unmodifiedMaxAttributes.slice(),
        baselineAttributes: statsState.baselineAttributes.slice(),
        diff: statsDiff,
        level: statsState.level,
      },
      customization: {
        open: customization.open,
        targetId: customization.targetId,
        paletteName: customization.paletteName,
        openedAt: customization.openedAt,
        lastFinishedAt: customization.lastFinishedAt,
        lastFinished: customization.lastFinished ? { ...customization.lastFinished } : null,
        lastCancel: customization.lastCancel
          ? {
              ...customization.lastCancel,
              morphChanges: customization.lastCancel.morphChanges.map((m) => ({ ...m })),
              indexChanges: customization.lastCancel.indexChanges.map((x) => ({ ...x })),
            }
          : null,
        history: customization.history.map((h) => ({ ...h })),
      },
      nameCheck: {
        status: nameCheck.status,
        name: nameCheck.name,
        sourceNetworkId: nameCheck.sourceNetworkId,
        valid: nameCheck.valid,
        reason: nameCheck.reason,
        lastCheckedAt: nameCheck.lastCheckedAt,
        history: nameCheck.history.map((h) => ({ ...h })),
      },
      counters: { ...counters },
      lastUpdatedAt,
    };

    cachedSnapshot = deepFreeze(snap);
    return cachedSnapshot;
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not break runtime updates.
      }
    }
  }

  function applyCoreMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      counters.messagesRejected += 1;
      touch();
      return fail('invalid_message', 'Message must be a non-null plain object.');
    }
    const type = msg.type;
    if (typeof type !== 'string' || !type) {
      counters.messagesRejected += 1;
      touch();
      return fail('invalid_message', 'Message missing string type.');
    }

    // 1. BaselinesMessage / DeltasMessage (PLAY primary, CREO auxiliary)
    if (type === 'BaselinesMessage' || type === 'DeltasMessage') {
      if (!msg.supported || !msg.fields || typeof msg.fields !== 'object' || Array.isArray(msg.fields)) {
        counters.packetsIgnored += 1;
        touch();
        return Object.freeze({ ok: true, applied: false, code: 'ignored', type });
      }
      const targetId = normalizeId(msg.target);
      if (targetId === null) {
        counters.messagesRejected += 1;
        touch();
        return fail('invalid_target', 'Invalid target NetworkId.');
      }
      if (msg.wireTag !== OBJECT_TAGS.PLAY && msg.wireTag !== OBJECT_TAGS.CREO) {
        counters.packetsIgnored += 1;
        touch();
        return Object.freeze({ ok: true, applied: false, code: 'ignored', type });
      }
      const applied = accumulator.apply(msg);
      if (!applied) {
        counters.messagesRejected += 1;
        touch();
        return fail('object_mismatch', 'Failed to apply object baseline/delta.');
      }
      if (msg.wireTag === OBJECT_TAGS.PLAY) {
        playObjectId = targetId;
        if (!characterId) characterId = targetId;
        syncPlayDerivedFields(msg);
        if (type === 'BaselinesMessage') counters.playBaselinesApplied += 1;
        else counters.playDeltasApplied += 1;
      } else {
        syncCreoDerivedFields(targetId);
      }
      counters.messagesApplied += 1;
      touch();
      notify();
      return Object.freeze({ ok: true, applied: true, type, targetId, wireTag: msg.wireTag });
    }

    // 2. Character wire messages (character-messages.js)
    if (CHARACTER_MSG_SET.has(type)) {
      if (type === 'FactionResponseMessage') {
        if (
          !Number.isFinite(msg.rebel) ||
          !Number.isFinite(msg.imperial) ||
          !Number.isFinite(msg.criminal)
        ) {
          counters.messagesRejected += 1;
          touch();
          return fail('invalid_faction', 'Faction standings must be finite numbers.');
        }
        const namesOk = Array.isArray(msg.npcFactionNames);
        const valsOk = Array.isArray(msg.npcFactionValues);
        const equalLen = namesOk && valsOk && msg.npcFactionNames.length === msg.npcFactionValues.length;
        const safeNames = [];
        const safeVals = [];
        if (equalLen) {
          const cap = Math.min(msg.npcFactionNames.length, maxFactions);
          for (let i = 0; i < cap; i += 1) {
            const fname = msg.npcFactionNames[i];
            const fval = msg.npcFactionValues[i];
            if (!isSafeFactionKey(fname) || typeof fval !== 'number' || !Number.isFinite(fval)) continue;
            safeNames.push(fname);
            safeVals.push(clampInt(fval, 0, minFactionStanding, maxFactionStanding));
          }
          npcStandings.clear();
          for (let i = 0; i < safeNames.length; i += 1) {
            npcStandings.set(safeNames[i], safeVals[i]);
          }
        }
        coreFactions.rebel = clampInt(msg.rebel, 0, minFactionStanding, maxFactionStanding);
        coreFactions.imperial = clampInt(msg.imperial, 0, minFactionStanding, maxFactionStanding);
        coreFactions.criminal = clampInt(msg.criminal, 0, minFactionStanding, maxFactionStanding);
        store.apply({
          type: 'FactionResponseMessage',
          rebel: coreFactions.rebel,
          imperial: coreFactions.imperial,
          criminal: coreFactions.criminal,
          npcFactionNames: equalLen ? safeNames : [],
          npcFactionValues: equalLen ? safeVals : [],
        });
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type });
      }

      if (type === 'EditAppearanceMessage') {
        const targetId = normalizeId(msg.targetId);
        if (targetId === null) {
          counters.messagesRejected += 1;
          touch();
          return fail('invalid_target', 'Invalid EditAppearanceMessage targetId.');
        }
        store.apply({ type, targetId });
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, targetId });
      }

      if (type === 'EditStatsMessage') {
        const targetId = normalizeId(msg.targetId);
        if (targetId === null) {
          counters.messagesRejected += 1;
          touch();
          return fail('invalid_target', 'Invalid EditStatsMessage targetId.');
        }
        statsState.targetId = targetId;
        store.apply({ type, targetId });
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, targetId });
      }

      if (type === 'CharacterSheetResponseMessage') {
        const safeSheet = {
          type,
          bornDate: Number.isFinite(msg.bornDate) ? Math.trunc(msg.bornDate) : 0,
          played: Number.isFinite(msg.played) ? Math.trunc(msg.played) : 0,
          bindLoc: cloneFiniteVec(msg.bindLoc) ?? { x: 0, y: 0, z: 0 },
          bindPlanet: sanitizeText(msg.bindPlanet, 96),
          bankLoc: cloneFiniteVec(msg.bankLoc) ?? { x: 0, y: 0, z: 0 },
          bankPlanet: sanitizeText(msg.bankPlanet, 96),
          residenceLoc: cloneFiniteVec(msg.residenceLoc) ?? { x: 0, y: 0, z: 0 },
          residencePlanet: sanitizeText(msg.residencePlanet, 96),
          citizensOf: sanitizeText(msg.citizensOf, 96),
          spouseName: sanitizeText(msg.spouseName, 96),
          lotsUsed: Number.isFinite(msg.lotsUsed) ? Math.max(0, Math.trunc(msg.lotsUsed)) : 0,
        };
        store.apply(safeSheet);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type });
      }

      if (type === 'CharacterSheetResponseResLoc') {
        const safeResLoc = {
          type,
          residenceLoc: sanitizeText(msg.residenceLoc, 192),
          citizensOf: sanitizeText(msg.citizensOf, 96),
          parsedResidence: msg.parsedResidence &&
            typeof msg.parsedResidence === 'object' &&
            Number.isFinite(msg.parsedResidence.x) &&
            Number.isFinite(msg.parsedResidence.y) &&
            Number.isFinite(msg.parsedResidence.z)
            ? {
                planet: sanitizeText(msg.parsedResidence.planet, 96),
                x: Math.trunc(msg.parsedResidence.x),
                y: Math.trunc(msg.parsedResidence.y),
                z: Math.trunc(msg.parsedResidence.z),
              }
            : null,
        };
        store.apply(safeResLoc);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type });
      }

      if (type === 'PlayerMoneyResponse') {
        if (!Number.isFinite(msg.cash) || !Number.isFinite(msg.bank)) {
          counters.messagesRejected += 1;
          touch();
          return fail('invalid_money', 'Cash and bank must be finite numbers.');
        }
        store.apply({
          type,
          cash: Math.trunc(msg.cash),
          bank: Math.trunc(msg.bank),
        });
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type });
      }

      // Pass remaining character-messages.js types (collections/name changed/etc.) to store.
      const ok = store.apply(msg);
      if (!ok) {
        counters.messagesRejected += 1;
        touch();
        return fail('rejected_message', `Store rejected ${type}.`);
      }
      counters.messagesApplied += 1;
      touch();
      notify();
      return Object.freeze({ ok: true, applied: true, type });
    }

    // 3. client-misc-messages.js codecs
    switch (type) {
      case 'ExpertiseRequestMessage': {
        const rawList = Array.isArray(msg.addExpertisesList) ? msg.addExpertisesList : [];
        const cleanList = [];
        const cap = Math.min(rawList.length, CHARACTER_SYNC_LIMITS.maxExpertiseList);
        for (let i = 0; i < cap; i += 1) {
          const item = sanitizeText(rawList[i], 96).trim();
          if (!item || isForbiddenKey(item)) continue;
          cleanList.push(item);
        }
        const clearAll = Boolean(msg.clearAllExpertisesFirst);
        if (clearAll) {
          skillsSet.clear();
        }
        for (const s of cleanList) addSkill(s);
        expertiseState.requestedCount += 1;
        expertiseState.lastClearFirst = clearAll;
        expertiseState.pendingList = cleanList;
        const at = Number.isFinite(clock()) ? clock() : 0;
        pushBounded(expertiseState.history, {
          clearAllExpertisesFirst: clearAll,
          addExpertisesList: cleanList,
          at,
        }, maxHistory);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type });
      }

      case 'StomachRequestMessage': {
        const at = Number.isFinite(clock()) ? clock() : 0;
        stomach.requestCount += 1;
        stomach.lastRequestedAt = at;
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type });
      }

      case 'StomachUpdate': {
        if (msg.food !== undefined) {
          if (typeof msg.food !== 'number' || !Number.isFinite(msg.food)) {
            counters.messagesRejected += 1;
            touch();
            return fail('invalid_stomach', 'Stomach values must be finite numbers.');
          }
          stomach.food = clampInt(msg.food, stomach.food, 0, CHARACTER_SYNC_LIMITS.maxStomachValue);
        }
        if (msg.drink !== undefined) {
          if (typeof msg.drink !== 'number' || !Number.isFinite(msg.drink)) {
            counters.messagesRejected += 1;
            touch();
            return fail('invalid_stomach', 'Stomach values must be finite numbers.');
          }
          stomach.drink = clampInt(msg.drink, stomach.drink, 0, CHARACTER_SYNC_LIMITS.maxStomachValue);
        }
        if (msg.maxFood !== undefined && Number.isFinite(msg.maxFood) && msg.maxFood > 0) {
          stomach.maxFood = clampInt(msg.maxFood, stomach.maxFood, 1, CHARACTER_SYNC_LIMITS.maxStomachValue);
        }
        if (msg.maxDrink !== undefined && Number.isFinite(msg.maxDrink) && msg.maxDrink > 0) {
          stomach.maxDrink = clampInt(msg.maxDrink, stomach.maxDrink, 1, CHARACTER_SYNC_LIMITS.maxStomachValue);
        }
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type });
      }

      case 'VerifyPlayerNameMessage': {
        const check = validatePlayerName(msg.playerName);
        const sourceId = normalizeId(msg.sourceNetworkId) ?? defaultSourceNetworkId;
        const at = Number.isFinite(clock()) ? clock() : 0;
        nameCheck.status = check.valid ? 'pending' : 'invalid';
        nameCheck.name = check.name;
        nameCheck.sourceNetworkId = sourceId;
        nameCheck.valid = check.valid;
        nameCheck.reason = check.reason;
        nameCheck.lastCheckedAt = at;
        pushBounded(nameCheck.history, {
          name: check.name,
          status: nameCheck.status,
          valid: check.valid,
          reason: check.reason,
          sourceNetworkId: sourceId,
          at,
        }, maxHistory);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, valid: check.valid });
      }

      case 'VerifyPlayerNameResponse': {
        const at = Number.isFinite(clock()) ? clock() : 0;
        const name = sanitizeText(msg.playerName ?? msg.name ?? nameCheck.name, CHARACTER_SYNC_LIMITS.maxNameLength);
        const valid = Boolean(msg.valid ?? msg.accepted);
        const reason = sanitizeText(msg.reason ?? (valid ? 'ok' : 'Name rejected by server.'), 160);
        nameCheck.status = valid ? 'valid' : 'invalid';
        nameCheck.name = name;
        nameCheck.valid = valid;
        nameCheck.reason = reason;
        nameCheck.lastCheckedAt = at;
        pushBounded(nameCheck.history, {
          name,
          status: nameCheck.status,
          valid,
          reason,
          sourceNetworkId: nameCheck.sourceNetworkId,
          at,
        }, maxHistory);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, valid });
      }

      // 4. Six CM_* controller messages (475, 569, 1115, 1116, 1225, 1226)
      case 'CM_biographyRetrieved': {
        const cid = normalizeId(msg.characterId);
        if (cid === null) {
          counters.messagesRejected += 1;
          touch();
          return fail('invalid_character_id', 'Invalid biography characterId.');
        }
        const bioText = sanitizeBio(msg.biography, maxBioLength);
        biography.characterId = cid;
        biography.text = bioText;
        biography.status = 'loaded';
        if (!characterId) characterId = cid;
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, code: CHARACTER_SYNC_CM_CODES.CM_biographyRetrieved });
      }

      case 'CM_imageDesignerCancel': {
        const clean = sanitizeImageDesignCancel(msg);
        const at = Number.isFinite(clock()) ? clock() : 0;
        customization.open = false;
        customization.lastCancel = clean;
        // Revert uncommitted appearance edits back to baseline on cancel.
        appearanceVars = new Map(appearanceBaseline);
        pushBounded(customization.history, {
          event: 'cancel',
          targetId: clean.recipientId ?? clean.designerId,
          paletteName: customization.paletteName,
          diffCount: clean.morphChanges.length + clean.indexChanges.length,
          at,
        }, maxHistory);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, code: CHARACTER_SYNC_CM_CODES.CM_imageDesignerCancel });
      }

      case 'CM_setCurrentWorkingSkill': {
        const skill = sanitizeText(msg.text ?? msg.skill ?? '', 96).trim();
        currentWorkingSkill = skill;
        if (skill) addSkill(skill);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, code: CHARACTER_SYNC_CM_CODES.CM_setCurrentWorkingSkill });
      }

      case 'CM_setProfessionTemplate': {
        const tmpl = sanitizeText(msg.text ?? msg.template ?? '', 96).trim();
        professionTemplate = tmpl;
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, code: CHARACTER_SYNC_CM_CODES.CM_setProfessionTemplate });
      }

      case 'CM_openCustomizationWindow': {
        const targetId = normalizeId(msg.targetId);
        if (targetId === null) {
          counters.messagesRejected += 1;
          touch();
          return fail('invalid_target', 'Invalid customization targetId.');
        }
        const paletteName = sanitizeText(msg.paletteName, 128);
        const at = Number.isFinite(clock()) ? clock() : 0;
        customization.open = true;
        customization.targetId = targetId;
        customization.paletteName = paletteName;
        customization.openedAt = at;
        store.apply({ type: 'EditAppearanceMessage', targetId });
        pushBounded(customization.history, {
          event: 'open',
          targetId,
          paletteName,
          diffCount: 0,
          at,
        }, maxHistory);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, code: CHARACTER_SYNC_CM_CODES.CM_openCustomizationWindow });
      }

      case 'CM_customizeFinished': {
        const targetId = normalizeId(msg.targetId);
        if (targetId === null) {
          counters.messagesRejected += 1;
          touch();
          return fail('invalid_target', 'Invalid customizeFinished targetId.');
        }
        const paletteName = sanitizeText(msg.paletteName, 128);
        const at = Number.isFinite(clock()) ? clock() : 0;
        const diffCount = computeAppearanceDiff().length;
        customization.open = false;
        customization.targetId = targetId;
        customization.paletteName = paletteName;
        customization.lastFinishedAt = at;
        customization.lastFinished = { targetId, paletteName, diffCount, at };
        // Commit current appearance edits as the new baseline.
        appearanceBaseline = new Map(appearanceVars);
        pushBounded(customization.history, {
          event: 'finished',
          targetId,
          paletteName,
          diffCount,
          at,
        }, maxHistory);
        counters.messagesApplied += 1;
        touch();
        notify();
        return Object.freeze({ ok: true, applied: true, type, code: CHARACTER_SYNC_CM_CODES.CM_customizeFinished });
      }

      default:
        counters.packetsIgnored += 1;
        touch();
        return Object.freeze({ ok: true, applied: false, code: 'ignored', type });
    }
  }

  function applyPacket(bytes) {
    if (!isUsableByteView(bytes) || bytes.byteLength < 6) {
      counters.packetsInvalid += 1;
      touch();
      return fail('invalid_packet', 'Packet must be a non-detached Uint8Array of at least 6 bytes.');
    }
    const dv = makeDataView(bytes);
    const memberCount = dv.getUint16(0, true);
    const cmd = dv.getUint32(2, true);

    let parsed = null;
    try {
      if (cmd === BASELINES_OPCODE || cmd === DELTAS_OPCODE) {
        parsed = parseParityObjectMessage(bytes);
      } else if (cmd === OBJ_CONTROLLER_OPCODE) {
        if (memberCount !== 5 || bytes.byteLength < 26) {
          counters.packetsInvalid += 1;
          touch();
          return fail('invalid_packet', 'Malformed ObjControllerMessage frame.');
        }
        const controllerId = dv.getInt32(10, true);
        if (!SUPPORTED_CM_CODE_SET.has(controllerId)) {
          counters.packetsIgnored += 1;
          touch();
          return Object.freeze({ ok: true, applied: false, code: 'ignored', type: null, controllerId });
        }
        parsed = parseParityControllerPayload(controllerId, bytes.subarray(26));
      } else {
        parsed = parseParityMessage(bytes);
      }
    } catch {
      counters.packetsInvalid += 1;
      touch();
      return fail('protocol_error', 'Failed to decode wire packet.');
    }

    if (!parsed) {
      counters.packetsIgnored += 1;
      touch();
      return Object.freeze({ ok: true, applied: false, code: 'ignored', type: null });
    }

    const res = applyCoreMessage(parsed);
    if (res.ok && res.applied) {
      counters.packetsApplied += 1;
      cachedSnapshot = null;
    }
    return res;
  }

  function applyMessage(msg) {
    return applyCoreMessage(msg);
  }

  function updateAppearanceVar(key, value) {
    if (isForbiddenKey(key) || !isSafeVarKey(key)) {
      return fail('invalid_key', 'Appearance variable key is invalid or forbidden.');
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail('invalid_value', 'Appearance variable value must be a finite number.');
    }
    if (Math.abs(value) > CHARACTER_SYNC_LIMITS.maxAppearanceValueAbs) {
      return fail('out_of_range', `Appearance variable value exceeds +/-${CHARACTER_SYNC_LIMITS.maxAppearanceValueAbs}.`);
    }
    if (!appearanceVars.has(key) && appearanceVars.size >= maxAppearanceVars) {
      return fail('capacity_exceeded', `Maximum appearance variables (${maxAppearanceVars}) reached.`);
    }
    if (!appearanceBaseline.has(key)) {
      appearanceBaseline.set(key, 0);
    }
    appearanceVars.set(key, value);
    touch();
    notify();
    const before = appearanceBaseline.get(key);
    return deepFreeze({
      ok: true,
      key,
      before,
      after: value,
      delta: roundDiff(value - before),
      diffCount: computeAppearanceDiff().length,
    });
  }

  function setFactionStanding(faction, value) {
    if (isForbiddenKey(faction) || !isSafeFactionKey(faction)) {
      return fail('invalid_faction', 'Faction key is invalid or forbidden.');
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail('invalid_value', 'Faction standing must be a finite number.');
    }
    const clamped = clampInt(value, 0, minFactionStanding, maxFactionStanding);
    const lower = faction.toLowerCase();
    if (CORE_FACTIONS.has(lower)) {
      coreFactions[lower] = clamped;
      store.apply({
        type: 'FactionResponseMessage',
        rebel: coreFactions.rebel,
        imperial: coreFactions.imperial,
        criminal: coreFactions.criminal,
        npcFactionNames: Array.from(npcStandings.keys()),
        npcFactionValues: Array.from(npcStandings.values()),
      });
      touch();
      notify();
      return deepFreeze({ ok: true, faction: lower, value: clamped, scope: 'core' });
    }
    if (!npcStandings.has(faction) && npcStandings.size >= maxFactions) {
      return fail('capacity_exceeded', `Maximum NPC factions (${maxFactions}) reached.`);
    }
    npcStandings.set(faction, clamped);
    store.apply({
      type: 'FactionResponseMessage',
      rebel: coreFactions.rebel,
      imperial: coreFactions.imperial,
      criminal: coreFactions.criminal,
      npcFactionNames: Array.from(npcStandings.keys()),
      npcFactionValues: Array.from(npcStandings.values()),
    });
    touch();
    notify();
    return deepFreeze({ ok: true, faction, value: clamped, scope: 'npc' });
  }

  function buildVerifyName(name) {
    const check = validatePlayerName(name);
    const sourceId = characterId ?? defaultSourceNetworkId;
    const at = Number.isFinite(clock()) ? clock() : 0;
    if (!check.valid) {
      nameCheck.status = 'invalid';
      nameCheck.name = check.name;
      nameCheck.sourceNetworkId = sourceId;
      nameCheck.valid = false;
      nameCheck.reason = check.reason;
      nameCheck.lastCheckedAt = at;
      pushBounded(nameCheck.history, {
        name: check.name,
        status: 'invalid',
        valid: false,
        reason: check.reason,
        sourceNetworkId: sourceId,
        at,
      }, maxHistory);
      touch();
      notify();
      return fail('invalid_name', check.reason, { name: check.name, valid: false, status: 'invalid' });
    }
    let packet;
    try {
      packet = copyToUint8Array(
        encodeVerifyPlayerNameMessage({
          playerName: check.name,
          sourceNetworkId: sourceId,
        }),
      );
    } catch {
      return fail('encode_error', 'Failed to encode VerifyPlayerNameMessage.');
    }
    nameCheck.status = 'pending';
    nameCheck.name = check.name;
    nameCheck.sourceNetworkId = sourceId;
    nameCheck.valid = true;
    nameCheck.reason = 'pending_server_verification';
    nameCheck.lastCheckedAt = at;
    pushBounded(nameCheck.history, {
      name: check.name,
      status: 'pending',
      valid: true,
      reason: 'pending_server_verification',
      sourceNetworkId: sourceId,
      at,
    }, maxHistory);
    touch();
    notify();
    return Object.freeze({
      ok: true,
      type: 'VerifyPlayerNameMessage',
      name: check.name,
      sourceNetworkId: sourceId,
      valid: true,
      status: 'pending',
      packet,
    });
  }

  function buildBiographyRequest(objectId) {
    const oid = normalizeId(objectId ?? characterId ?? playObjectId);
    if (oid === null) {
      return fail('invalid_object_id', 'Biography request requires a valid int64 objectId.');
    }
    const at = Number.isFinite(clock()) ? clock() : 0;
    const payload = encodeBioRequestPayload(oid);
    const packet = encodeObjControllerPacket(CHARACTER_SYNC_CM_CODES.CM_biographyRetrieved, oid, payload);
    biography.requestedObjectId = oid;
    biography.requestCount += 1;
    biography.lastRequestedAt = at;
    biography.status = 'pending';
    pushBounded(biography.requests, { objectId: oid, at }, maxHistory);
    touch();
    notify();
    return Object.freeze({
      ok: true,
      type: 'BiographyRequest',
      controllerId: CHARACTER_SYNC_CM_CODES.CM_biographyRetrieved,
      objectId: oid,
      packet,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    initState();
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    updateAppearanceVar,
    setFactionStanding,
    buildVerifyName,
    buildBiographyRequest,
    getSnapshot,
    subscribe,
    reset,
  });
}

// Live Housing, Structures & Factory Crates runtime wired directly to SWG parity
// codecs for BUIO/INSO (object-baselines-ext.js), FCYT/STAO (object-baselines-ship.js),
// PermissionListCreateMessage (trade-messages.js), and the unified index dispatcher.
//
// Browser/Node-safe ESM (zero node:* imports, zero host paths, zero credentials).

import { LoginError, Reader } from '../login.js';
import { parseParityMessage, parseParityObjectMessage } from './index.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  SET_DELTA_CMDS,
  mergeAutoDeltaSet,
  mergeAutoDeltaVector,
} from './object-baselines.js';
import { parseExtObjectMessage } from './object-baselines-ext.js';
import {
  SHIP_OBJECT_TAGS,
  parseShipObjectMessage,
} from './object-baselines-ship.js';
import {
  TRADE_OPCODES,
  parsePermissionListCreateMessage,
} from './trade-messages.js';

export const PERMISSION_LISTS = Object.freeze(['ADMIN', 'ENTRY', 'BAN', 'HOPPER']);

const PERMISSION_LIST_SET = new Set(PERMISSION_LISTS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_ID_RE = /^[a-z0-9_.:-]{1,64}$/i;

const DEFAULT_MAX_LOTS = 10;
const DEFAULT_MAX_STRUCTURES = 512;
const DEFAULT_MAX_CRATES = 1024;
const DEFAULT_MAX_CRATE_COUNT = 1_000_000_000;
const DEFAULT_MAX_PERMISSION_MEMBERS = 64;

const DEFAULT_LOTS_BY_KIND = Object.freeze({
  building: 2,
  installation: 1,
  factory: 1,
  static: 0,
  structure: 1,
});

const EXT_HOUSING_TAGS = new Set([OBJECT_TAGS.BUIO, OBJECT_TAGS.INSO]);
const SHIP_HOUSING_TAGS = new Set([SHIP_OBJECT_TAGS.FCYT, SHIP_OBJECT_TAGS.STAO]);

function toBytes(input) {
  if (!(input instanceof Uint8Array)) throw new LoginError('protocol');
  const backing = input.buffer;
  if (backing?.detached) throw new LoginError('protocol');
  return new Uint8Array(backing, input.byteOffset, input.byteLength);
}

function isForbiddenKey(key) {
  return FORBIDDEN_KEYS.has(String(key ?? '').toLowerCase());
}

function normalizeId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return null;
  }
  const s = String(raw).trim();
  if (!s || isForbiddenKey(s) || !SAFE_ID_RE.test(s)) return null;
  return s;
}

function toFiniteNumber(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function toNonNegativeNumber(value, fallback = 0) {
  const n = toFiniteNumber(value, fallback);
  return n < 0 ? 0 : n;
}

function toNonNegativeInt(value, fallback = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = toFiniteNumber(value, fallback);
  if (n < 0) return 0;
  const t = Math.trunc(n);
  if (!Number.isSafeInteger(t)) {
    const safeFb = typeof fallback === 'number' && Number.isSafeInteger(fallback) && fallback >= 0
      ? fallback
      : 0;
    return Math.min(safeFb, max);
  }
  return t > max ? max : t;
}

function buildSplitCrateId(baseId, seq) {
  const suffix = `_split_${seq}`;
  const maxBaseLen = Math.max(1, 64 - suffix.length);
  if (baseId.length <= maxBaseLen) {
    return `${baseId}${suffix}`;
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < baseId.length; i += 1) {
    hash ^= baseId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hashTag = (hash >>> 0).toString(16).padStart(8, '0');
  const prefixLen = Math.max(0, maxBaseLen - hashTag.length - 1);
  const prefix = prefixLen > 0
    ? `${baseId.slice(0, prefixLen)}_${hashTag}`
    : hashTag.slice(0, maxBaseLen);
  return `${prefix}${suffix}`;
}

function normalizeListName(raw) {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if (!upper || isForbiddenKey(upper)) return null;
  return PERMISSION_LIST_SET.has(upper) ? upper : null;
}

function sanitizeMemberName(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'bigint') {
    return null;
  }
  const s = String(raw).trim();
  if (!s || s.length > 64 || s.includes('\0') || isForbiddenKey(s)) return null;
  return s;
}

function sanitizeMembers(members, cap) {
  const list = Array.isArray(members) ? members : [];
  const seen = new Set();
  const out = [];
  let truncated = false;
  let rejected = 0;
  for (let i = 0; i < list.length; i += 1) {
    const clean = sanitizeMemberName(list[i]);
    if (!clean) {
      rejected += 1;
      continue;
    }
    const folded = clean.toLowerCase();
    if (seen.has(folded)) continue;
    if (out.length >= cap) {
      truncated = true;
      break;
    }
    seen.add(folded);
    out.push(clean);
  }
  return { members: out, truncated, rejected };
}

function createEmptyPermissions() {
  const perms = Object.create(null);
  for (const name of PERMISSION_LISTS) {
    perms[name] = [];
  }
  return perms;
}

function freezePermissions(perms) {
  const out = Object.create(null);
  for (const name of PERMISSION_LISTS) {
    out[name] = Object.freeze(Array.isArray(perms?.[name]) ? [...perms[name]] : []);
  }
  return Object.freeze(out);
}

function freezeHopper(contents) {
  return Object.freeze(
    (Array.isArray(contents) ? contents : []).map((entry) =>
      Object.freeze({
        resourceId: String(entry?.resourceId ?? '0'),
        quantity: toNonNegativeNumber(entry?.quantity, 0),
      }),
    ),
  );
}

function freezeAttributes(attrs) {
  return Object.freeze(
    (Array.isArray(attrs) ? attrs : []).map((entry) =>
      Object.freeze({
        name: String(entry?.name ?? ''),
        value: String(entry?.value ?? ''),
      }),
    ),
  );
}

function freezeCrate(crate) {
  return Object.freeze({
    id: crate.id,
    name: crate.name,
    template: crate.template,
    count: crate.count,
    maxCount: crate.maxCount,
    schematicName: crate.schematicName,
    serial: crate.serial,
    volume: crate.volume,
    attributes: freezeAttributes(crate.attributes),
  });
}

function makeStructureRecord(id, kind = 'structure', wireTag = null, tagName = null) {
  return {
    id,
    kind,
    wireTag,
    tagName,
    name: id,
    lots: DEFAULT_LOTS_BY_KIND[kind] ?? 1,
    activated: false,
    power: 0,
    powerRate: 0,
    maintenanceCredits: 0,
    maintenanceRatePerHour: 0,
    condition: 0,
    maxHitPoints: 0,
    damageTaken: 0,
    extractionRateMax: 0,
    extractionRateCur: 0,
    extractionRateInstalled: 0,
    hopperContentsCur: 0,
    hopperContentsMax: 0,
    hopperContents: [],
    accessList: [],
    guildAccessList: [],
    permissions: createEmptyPermissions(),
    _accessSetState: null,
    _guildSetState: null,
    _hopperVecState: null,
  };
}

function freezeStructure(s) {
  return Object.freeze({
    id: s.id,
    kind: s.kind,
    wireTag: s.wireTag,
    tagName: s.tagName,
    name: s.name,
    lots: s.lots,
    activated: Boolean(s.activated),
    power: s.power,
    powerRate: s.powerRate,
    maintenanceCredits: s.maintenanceCredits,
    maintenanceRatePerHour: s.maintenanceRatePerHour,
    maintenanceRunway: computeMaintenanceRunway(s.maintenanceCredits, s.maintenanceRatePerHour),
    powerRunway: computeMaintenanceRunway(s.power, s.powerRate),
    condition: s.condition,
    maxHitPoints: s.maxHitPoints,
    damageTaken: s.damageTaken,
    extractionRateMax: s.extractionRateMax,
    extractionRateCur: s.extractionRateCur,
    extractionRateInstalled: s.extractionRateInstalled,
    hopperContentsCur: s.hopperContentsCur,
    hopperContentsMax: s.hopperContentsMax,
    hopperContents: freezeHopper(s.hopperContents),
    accessList: Object.freeze([...s.accessList]),
    guildAccessList: Object.freeze([...s.guildAccessList]),
    permissions: freezePermissions(s.permissions),
  });
}

function applyShipSetUpdate(currentSet, rawUpdate, cap = 4096) {
  const next = new Set(Array.isArray(currentSet) ? currentSet : []);
  if (!rawUpdate || typeof rawUpdate !== 'object') return [...next];
  if (Array.isArray(rawUpdate.items)) {
    const fresh = new Set();
    for (const item of rawUpdate.items) {
      if (fresh.size >= cap) break;
      fresh.add(String(item));
    }
    return [...fresh];
  }
  if (Array.isArray(rawUpdate.commands)) {
    for (const entry of rawUpdate.commands) {
      if (entry.cmd === SET_DELTA_CMDS.INSERT) {
        if (next.size < cap || next.has(String(entry.value))) next.add(String(entry.value));
      } else if (entry.cmd === SET_DELTA_CMDS.ERASE) {
        next.delete(String(entry.value));
      } else if (entry.cmd === SET_DELTA_CMDS.CLEAR) {
        next.clear();
      }
    }
  }
  return [...next];
}

function applyShipIntSetUpdate(currentSet, rawUpdate, cap = 4096) {
  const next = new Set(Array.isArray(currentSet) ? currentSet : []);
  if (!rawUpdate || typeof rawUpdate !== 'object') return [...next];
  if (Array.isArray(rawUpdate.items)) {
    const fresh = new Set();
    for (const item of rawUpdate.items) {
      if (fresh.size >= cap) break;
      fresh.add(toNonNegativeInt(item, 0));
    }
    return [...fresh];
  }
  if (Array.isArray(rawUpdate.commands)) {
    for (const entry of rawUpdate.commands) {
      if (entry.cmd === SET_DELTA_CMDS.INSERT) {
        const val = toNonNegativeInt(entry.value, 0);
        if (next.size < cap || next.has(val)) next.add(val);
      } else if (entry.cmd === SET_DELTA_CMDS.ERASE) {
        next.delete(toNonNegativeInt(entry.value, 0));
      } else if (entry.cmd === SET_DELTA_CMDS.CLEAR) {
        next.clear();
      }
    }
  }
  return [...next];
}

function tagToKind(wireTag) {
  if (wireTag === OBJECT_TAGS.BUIO) return { kind: 'building', tagName: 'BUIO' };
  if (wireTag === OBJECT_TAGS.INSO) return { kind: 'installation', tagName: 'INSO' };
  if (wireTag === SHIP_OBJECT_TAGS.FCYT) return { kind: 'factory', tagName: 'FCYT' };
  if (wireTag === SHIP_OBJECT_TAGS.STAO) return { kind: 'static', tagName: 'STAO' };
  return { kind: 'structure', tagName: null };
}

function peekWireEnvelope(bytes) {
  if (bytes.byteLength < 6) throw new LoginError('protocol');
  const r = new Reader(bytes);
  const memberCount = r.u16();
  const cmd = r.u32();
  if (memberCount === 5 && bytes.byteLength >= 19) {
    r.id();
    const wireTag = String.fromCharCode(
      bytes[r.pos],
      bytes[r.pos + 1],
      bytes[r.pos + 2],
      bytes[r.pos + 3],
    );
    return { memberCount, cmd, wireTag };
  }
  return { memberCount, cmd, wireTag: null };
}

export function computeMaintenanceRunway(credits, ratePerHour) {
  const safeCredits = toNonNegativeNumber(credits, 0);
  const safeRate = toNonNegativeNumber(ratePerHour, 0);
  if (safeRate === 0) {
    return Object.freeze({
      credits: safeCredits,
      ratePerHour: 0,
      hours: null,
      days: null,
      infinite: true,
      depleted: false,
      low: false,
    });
  }
  const hours = safeCredits / safeRate;
  const days = hours / 24;
  return Object.freeze({
    credits: safeCredits,
    ratePerHour: safeRate,
    hours,
    days,
    depleted: safeCredits <= 0,
    low: hours < 24,
  });
}

export function createHousingRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const maxLots = Number.isInteger(options.maxLots) && options.maxLots >= 0
    ? options.maxLots
    : DEFAULT_MAX_LOTS;
  const maxStructures = Number.isInteger(options.maxStructures) && options.maxStructures > 0
    ? options.maxStructures
    : DEFAULT_MAX_STRUCTURES;
  const maxCrates = Number.isInteger(options.maxCrates) && options.maxCrates > 0
    ? options.maxCrates
    : DEFAULT_MAX_CRATES;
  const maxCrateCount = Number.isSafeInteger(options.maxCrateCount) && options.maxCrateCount > 0
    ? options.maxCrateCount
    : DEFAULT_MAX_CRATE_COUNT;
  const maxPermissionMembers = Number.isInteger(options.maxPermissionMembers)
    && options.maxPermissionMembers > 0
    && options.maxPermissionMembers <= 1024
    ? options.maxPermissionMembers
    : DEFAULT_MAX_PERMISSION_MEMBERS;

  let structures = new Map();
  let crates = new Map();
  let activeStructureId = null;
  let lastPermissionPrompt = null;
  let nextSplitSeq = 1;
  let stats = {
    packetsApplied: 0,
    messagesApplied: 0,
    unknownPackets: 0,
    invalidPackets: 0,
    permissionUpdates: 0,
    crateSplits: 0,
  };

  const subscribers = new Set();

  function notify() {
    if (subscribers.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function ensureStructure(id, wireTag = null) {
    if (structures.has(id)) {
      const existing = structures.get(id);
      if (wireTag && !existing.wireTag) {
        const meta = tagToKind(wireTag);
        existing.wireTag = wireTag;
        existing.tagName = meta.tagName;
        if (existing.kind === 'structure') existing.kind = meta.kind;
      }
      return existing;
    }
    if (structures.size >= maxStructures) return null;
    const meta = tagToKind(wireTag);
    const record = makeStructureRecord(id, meta.kind, wireTag, meta.tagName);
    structures.set(id, record);
    if (!activeStructureId) activeStructureId = id;
    return record;
  }

  function upsertCrateInternal(input) {
    if (!input || typeof input !== 'object') return null;
    const id = normalizeId(input.id);
    if (!id) return null;
    let crate = crates.get(id);
    if (!crate) {
      if (crates.size >= maxCrates) return null;
      const initialCount = toNonNegativeInt(input.count, 0, maxCrateCount);
      crate = {
        id,
        name: typeof input.name === 'string' && input.name ? input.name : id,
        template: typeof input.template === 'string' ? input.template : 'object/factory/factory_crate.iff',
        count: initialCount,
        maxCount: Math.max(initialCount, toNonNegativeInt(input.maxCount, Math.max(100, initialCount), maxCrateCount)),
        schematicName: typeof input.schematicName === 'string' ? input.schematicName : '',
        serial: typeof input.serial === 'string' ? input.serial : '',
        volume: toNonNegativeInt(input.volume, 1),
        attributes: [],
      };
      crates.set(id, crate);
    } else {
      if (typeof input.name === 'string' && input.name) crate.name = input.name;
      if (typeof input.template === 'string') crate.template = input.template;
      if (input.count !== undefined) crate.count = toNonNegativeInt(input.count, crate.count, maxCrateCount);
      if (input.maxCount !== undefined) {
        crate.maxCount = Math.max(crate.count, toNonNegativeInt(input.maxCount, crate.maxCount, maxCrateCount));
      } else if (crate.count > crate.maxCount) {
        crate.maxCount = crate.count;
      }
      if (typeof input.schematicName === 'string') crate.schematicName = input.schematicName;
      if (typeof input.serial === 'string') crate.serial = input.serial;
      if (input.volume !== undefined) crate.volume = toNonNegativeInt(input.volume, crate.volume);
    }
    if (Array.isArray(input.attributes)) {
      crate.attributes = input.attributes
        .filter((a) => a && typeof a === 'object' && typeof a.name === 'string' && !isForbiddenKey(a.name))
        .slice(0, 64)
        .map((a) => ({ name: a.name, value: String(a.value ?? '') }));
    }
    return crate;
  }

  function applyExtFieldsToStructure(s, packageId, fields) {
    if (!fields || typeof fields !== 'object') return false;
    if (packageId === BASELINE_PACKAGE_IDS.SHARED) {
      if (typeof fields.objectName === 'string' && fields.objectName) s.name = fields.objectName;
      if (fields.condition !== undefined) s.condition = toNonNegativeInt(fields.condition, s.condition);
      if (fields.damageTaken !== undefined) s.damageTaken = toNonNegativeInt(fields.damageTaken, s.damageTaken);
      if (fields.maxHitPoints !== undefined) s.maxHitPoints = toNonNegativeInt(fields.maxHitPoints, s.maxHitPoints);
      if (typeof fields.activated === 'boolean') s.activated = fields.activated;
      if (fields.power !== undefined) s.power = toNonNegativeNumber(fields.power, s.power);
      if (fields.powerRate !== undefined) s.powerRate = toNonNegativeNumber(fields.powerRate, s.powerRate);
      return true;
    }
    if (packageId === BASELINE_PACKAGE_IDS.SHARED_NP) {
      if (fields.accessList) {
        const merged = mergeAutoDeltaSet(s._accessSetState, fields.accessList);
        s._accessSetState = merged;
        s.accessList = [...merged.set].map(String);
      }
      if (fields.guildAccessList) {
        const merged = mergeAutoDeltaSet(s._guildSetState, fields.guildAccessList);
        s._guildSetState = merged;
        s.guildAccessList = [...merged.set].map((v) => toNonNegativeInt(v, 0));
      }
      return true;
    }
    if (packageId === BASELINE_PACKAGE_IDS.UI) {
      if (fields.active !== undefined) s.activated = Boolean(fields.active);
      if (fields.extractionRateMax !== undefined) {
        s.extractionRateMax = toNonNegativeNumber(fields.extractionRateMax, s.extractionRateMax);
      }
      if (fields.extractionRateCur !== undefined) {
        s.extractionRateCur = toNonNegativeNumber(fields.extractionRateCur, s.extractionRateCur);
      }
      if (fields.extractionRateInstalled !== undefined) {
        s.extractionRateInstalled = toNonNegativeNumber(fields.extractionRateInstalled, s.extractionRateInstalled);
      }
      if (fields.hopperContentsCur !== undefined) {
        s.hopperContentsCur = toNonNegativeNumber(fields.hopperContentsCur, s.hopperContentsCur);
      }
      if (fields.hopperContentsMax !== undefined) {
        s.hopperContentsMax = toNonNegativeNumber(fields.hopperContentsMax, s.hopperContentsMax);
      }
      if (fields.hopperContents) {
        const merged = mergeAutoDeltaVector(s._hopperVecState, fields.hopperContents);
        s._hopperVecState = merged;
        if (Array.isArray(merged.values)) {
          s.hopperContents = merged.values.map((entry) => ({
            resourceId: String(entry?.resourceId ?? '0'),
            quantity: toNonNegativeNumber(entry?.quantity, 0),
          }));
        }
      }
      if (fields.condition !== undefined) {
        s.condition = toNonNegativeInt(fields.condition, s.condition);
      }
      return true;
    }
    return false;
  }

  function applyShipObjectFields(s, fieldMap, isFactory) {
    if (!fieldMap || typeof fieldMap !== 'object') return false;
    if (typeof fieldMap.objectName === 'string' && fieldMap.objectName) s.name = fieldMap.objectName;
    if (fieldMap.condition !== undefined) s.condition = toNonNegativeInt(fieldMap.condition, s.condition);
    if (fieldMap.damageTaken !== undefined) s.damageTaken = toNonNegativeInt(fieldMap.damageTaken, s.damageTaken);
    if (fieldMap.maxHitPoints !== undefined) s.maxHitPoints = toNonNegativeInt(fieldMap.maxHitPoints, s.maxHitPoints);
    if (fieldMap.accessList) s.accessList = applyShipSetUpdate(s.accessList, fieldMap.accessList);
    if (fieldMap.guildAccessList) {
      s.guildAccessList = applyShipIntSetUpdate(s.guildAccessList, fieldMap.guildAccessList);
    }
    if (isFactory) {
      const cratePatch = { id: s.id };
      if (typeof fieldMap.objectName === 'string' && fieldMap.objectName) cratePatch.name = fieldMap.objectName;
      if (fieldMap.count !== undefined) cratePatch.count = toNonNegativeInt(fieldMap.count, 0);
      if (fieldMap.volume !== undefined) cratePatch.volume = toNonNegativeInt(fieldMap.volume, 1);
      if (fieldMap.count !== undefined || fieldMap.objectName !== undefined || fieldMap.volume !== undefined) {
        upsertCrateInternal(cratePatch);
      }
    }
    return true;
  }

  function applyPermissionListCreate(msg) {
    const listName = normalizeListName(msg.listName);
    if (!listName) return false;
    const requestedId = msg.structureId !== undefined ? normalizeId(msg.structureId) : null;
    const targetId = requestedId ?? activeStructureId ?? structures.keys().next().value ?? null;
    if (!targetId) return false;
    const s = structures.get(targetId);
    if (!s) return false;
    const membersClean = sanitizeMembers(msg.currentMembers, maxPermissionMembers);
    const nearbyClean = sanitizeMembers(msg.nearbyPeople, maxPermissionMembers);
    s.permissions[listName] = membersClean.members;
    lastPermissionPrompt = Object.freeze({
      structureId: targetId,
      listName,
      currentMembers: Object.freeze([...membersClean.members]),
      nearbyPeople: Object.freeze([...nearbyClean.members]),
    });
    stats.permissionUpdates += 1;
    return true;
  }

  function applyObjectMessageInternal(msg) {
    const id = normalizeId(msg.target);
    if (!id) return false;
    const wireTag = msg.wireTag;
    if (EXT_HOUSING_TAGS.has(wireTag)) {
      if (!msg.supported || !msg.fields) return false;
      const s = ensureStructure(id, wireTag);
      if (!s) return false;
      return applyExtFieldsToStructure(s, msg.packageId, msg.fields);
    }
    if (SHIP_HOUSING_TAGS.has(wireTag)) {
      if (!msg.decoded) return false;
      const s = ensureStructure(id, wireTag);
      if (!s) return false;
      const isFactory = wireTag === SHIP_OBJECT_TAGS.FCYT;
      if (msg.type === 'BaselinesMessage' && msg.fields) {
        return applyShipObjectFields(s, msg.fields, isFactory);
      }
      if (msg.type === 'DeltasMessage' && Array.isArray(msg.updates)) {
        const patch = Object.create(null);
        for (const u of msg.updates) {
          if (!u || typeof u.name !== 'string' || isForbiddenKey(u.name)) continue;
          patch[u.name] = u.value;
        }
        return applyShipObjectFields(s, patch, isFactory);
      }
    }
    return false;
  }

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return false;
    switch (msg.type) {
      case 'BaselinesMessage':
      case 'DeltasMessage':
        return applyObjectMessageInternal(msg);
      case 'PermissionListCreateMessage':
        return applyPermissionListCreate(msg);
      case 'FactoryCrateUpsert':
      case 'FactoryCrateUpdate': {
        const created = upsertCrateInternal(msg.crate ?? msg);
        return created !== null;
      }
      case 'StructureUpsert':
      case 'StructureUpdate': {
        return upsertStructureInternal(msg.structure ?? msg) !== null;
      }
      default:
        return false;
    }
  }

  function upsertStructureInternal(input) {
    if (!input || typeof input !== 'object') return null;
    const id = normalizeId(input.id);
    if (!id) return null;
    const rawKind = typeof input.kind === 'string' && Object.hasOwn(DEFAULT_LOTS_BY_KIND, input.kind)
      ? input.kind
      : null;
    const existing = structures.get(id);
    if (!existing && structures.size >= maxStructures) return null;
    const s = existing ?? makeStructureRecord(id, rawKind ?? 'structure', null, null);
    if (rawKind) s.kind = rawKind;
    if (typeof input.wireTag === 'string' && input.wireTag) s.wireTag = input.wireTag;
    if (typeof input.tagName === 'string' && input.tagName) s.tagName = input.tagName;
    if (typeof input.name === 'string' && input.name) s.name = input.name;
    if (input.lots !== undefined) s.lots = toNonNegativeInt(input.lots, s.lots);
    if (typeof input.activated === 'boolean') s.activated = input.activated;
    if (input.power !== undefined) s.power = toNonNegativeNumber(input.power, s.power);
    if (input.powerRate !== undefined) s.powerRate = toNonNegativeNumber(input.powerRate, s.powerRate);
    if (input.maintenanceCredits !== undefined) {
      s.maintenanceCredits = toNonNegativeNumber(input.maintenanceCredits, s.maintenanceCredits);
    }
    if (input.maintenanceRatePerHour !== undefined) {
      s.maintenanceRatePerHour = toNonNegativeNumber(input.maintenanceRatePerHour, s.maintenanceRatePerHour);
    }
    if (input.condition !== undefined) s.condition = toNonNegativeInt(input.condition, s.condition);
    if (input.maxHitPoints !== undefined) s.maxHitPoints = toNonNegativeInt(input.maxHitPoints, s.maxHitPoints);
    if (input.damageTaken !== undefined) s.damageTaken = toNonNegativeInt(input.damageTaken, s.damageTaken);
    if (input.extractionRateMax !== undefined) {
      s.extractionRateMax = toNonNegativeNumber(input.extractionRateMax, s.extractionRateMax);
    }
    if (input.extractionRateCur !== undefined) {
      s.extractionRateCur = toNonNegativeNumber(input.extractionRateCur, s.extractionRateCur);
    }
    if (input.extractionRateInstalled !== undefined) {
      s.extractionRateInstalled = toNonNegativeNumber(input.extractionRateInstalled, s.extractionRateInstalled);
    }
    if (input.hopperContentsCur !== undefined) {
      s.hopperContentsCur = toNonNegativeNumber(input.hopperContentsCur, s.hopperContentsCur);
    }
    if (input.hopperContentsMax !== undefined) {
      s.hopperContentsMax = toNonNegativeNumber(input.hopperContentsMax, s.hopperContentsMax);
    }
    if (Array.isArray(input.hopperContents)) {
      s.hopperContents = input.hopperContents.map((e) => ({
        resourceId: String(e?.resourceId ?? '0'),
        quantity: toNonNegativeNumber(e?.quantity, 0),
      }));
    }
    if (input.permissions && typeof input.permissions === 'object') {
      for (const listName of PERMISSION_LISTS) {
        if (Object.hasOwn(input.permissions, listName) && Array.isArray(input.permissions[listName])) {
          s.permissions[listName] = sanitizeMembers(input.permissions[listName], maxPermissionMembers).members;
        }
      }
    }
    structures.set(id, s);
    if (!activeStructureId) activeStructureId = id;
    return s;
  }

  function upsertStructure(s) {
    const record = upsertStructureInternal(s);
    if (!record) return null;
    notify();
    return freezeStructure(record);
  }

  function setPermissionList(structureId, listName, members) {
    const id = normalizeId(structureId);
    if (!id) return Object.freeze({ ok: false, error: 'invalid_structure' });
    const list = normalizeListName(listName);
    if (!list) return Object.freeze({ ok: false, error: 'invalid_list' });
    const s = structures.get(id);
    if (!s) return Object.freeze({ ok: false, error: 'not_found' });
    const clean = sanitizeMembers(members, maxPermissionMembers);
    s.permissions[list] = clean.members;
    activeStructureId = id;
    stats.permissionUpdates += 1;
    notify();
    return Object.freeze({
      ok: true,
      structureId: id,
      listName: list,
      members: Object.freeze([...clean.members]),
      truncated: clean.truncated,
      rejected: clean.rejected,
    });
  }

  function computeLotUsage() {
    let used = 0;
    for (const s of structures.values()) {
      used += toNonNegativeInt(s.lots, 0);
    }
    return Object.freeze({
      used,
      max: maxLots,
      remaining: Math.max(0, maxLots - used),
      overLimit: used > maxLots,
      ratio: maxLots > 0 ? Math.min(1, used / maxLots) : (used > 0 ? 1 : 0),
      structureCount: structures.size,
    });
  }

  function inspectFactoryCrate(id) {
    const cleanId = normalizeId(id);
    if (!cleanId) return null;
    const crate = crates.get(cleanId);
    return crate ? freezeCrate(crate) : null;
  }

  function splitFactoryCrate(id, count) {
    const cleanId = normalizeId(id);
    if (!cleanId) return Object.freeze({ ok: false, error: 'invalid_id' });
    const source = crates.get(cleanId);
    if (!source) return Object.freeze({ ok: false, error: 'not_found' });
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) {
      return Object.freeze({ ok: false, error: 'invalid_count' });
    }
    if (!Number.isSafeInteger(source.count) || source.count < 2 || count >= source.count) {
      return Object.freeze({ ok: false, error: 'out_of_bounds' });
    }
    if (crates.size >= maxCrates) {
      return Object.freeze({ ok: false, error: 'crate_cap' });
    }
    let seq = nextSplitSeq;
    let newId = buildSplitCrateId(source.id, seq);
    while (crates.has(newId)) {
      seq += 1;
      newId = buildSplitCrateId(source.id, seq);
    }
    nextSplitSeq = seq + 1;
    source.count -= count;
    const created = {
      id: newId,
      name: source.name,
      template: source.template,
      count,
      maxCount: source.maxCount,
      schematicName: source.schematicName,
      serial: source.serial ? `${source.serial}-${seq}` : '',
      volume: source.volume,
      attributes: source.attributes.map((a) => ({ ...a })),
    };
    crates.set(newId, created);
    stats.crateSplits += 1;
    notify();
    return Object.freeze({
      ok: true,
      source: freezeCrate(source),
      created: freezeCrate(created),
    });
  }

  function applyMessage(msg) {
    const handled = applyMessageInternal(msg);
    if (handled) {
      stats.messagesApplied += 1;
      notify();
    }
    return handled;
  }

  function applyPacket(bytes) {
    let view;
    try {
      view = toBytes(bytes);
    } catch {
      stats.invalidPackets += 1;
      return undefined;
    }
    let env;
    try {
      env = peekWireEnvelope(view);
    } catch {
      stats.invalidPackets += 1;
      return undefined;
    }

    let parsed;
    try {
      if (env.wireTag && EXT_HOUSING_TAGS.has(env.wireTag)) {
        parsed = parseExtObjectMessage(view) ?? parseParityObjectMessage(view);
      } else if (env.wireTag && SHIP_HOUSING_TAGS.has(env.wireTag)) {
        parsed = parseShipObjectMessage(view) ?? parseParityObjectMessage(view);
      } else if (env.cmd === TRADE_OPCODES.PermissionListCreateMessage) {
        parsed = parsePermissionListCreateMessage(view);
      } else if (env.wireTag) {
        parsed = parseParityObjectMessage(view);
      } else {
        parsed = parseParityMessage(view);
      }
    } catch {
      stats.invalidPackets += 1;
      return undefined;
    }

    if (!parsed) {
      stats.unknownPackets += 1;
      return undefined;
    }

    stats.packetsApplied += 1;
    const handled = applyMessageInternal(parsed);
    if (handled) {
      stats.messagesApplied += 1;
      notify();
    }
    return parsed;
  }

  function getSnapshot() {
    return Object.freeze({
      lotUsage: computeLotUsage(),
      structures: Object.freeze([...structures.values()].map(freezeStructure)),
      crates: Object.freeze([...crates.values()].map(freezeCrate)),
      activeStructureId,
      lastPermissionPrompt,
      permissionLists: PERMISSION_LISTS,
      stats: Object.freeze({ ...stats }),
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    structures = new Map();
    crates = new Map();
    activeStructureId = null;
    lastPermissionPrompt = null;
    nextSplitSeq = 1;
    stats = {
      packetsApplied: 0,
      messagesApplied: 0,
      unknownPackets: 0,
      invalidPackets: 0,
      permissionUpdates: 0,
      crateSplits: 0,
    };
  }

  // Seed optional initial state without firing subscriber noise.
  if (Array.isArray(options.structures)) {
    for (const s of options.structures) upsertStructureInternal(s);
  }
  if (Array.isArray(options.crates)) {
    for (const c of options.crates) upsertCrateInternal(c);
  }

  return {
    applyPacket,
    applyMessage,
    upsertStructure,
    setPermissionList,
    computeLotUsage,
    inspectFactoryCrate,
    splitFactoryCrate,
    getSnapshot,
    subscribe,
    reset,
  };
}

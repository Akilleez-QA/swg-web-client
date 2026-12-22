// Live Resource Splitter, Factory Crates & Inventory Bulk Ops runtime.
// Reuses existing SWG parity modules:
//   - lib/parity/economy-messages.js (AUCTION_FLAGS, AUCTION_RESULT_NAMES, ECONOMY_MESSAGE_NAMES)
//   - lib/parity/object-baselines-ship.js (SHIP_OBJECT_TAGS.FCYT, SHIP_OBJECT_TAGS.RCNO)
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/index.js (PARITY_OBJECT_TAGS)
//
// Pure, zero-host-path ESM (browser/Node-safe, zero Node-only imports, zero DOM globals).

import {
  AUCTION_FLAGS,
  AUCTION_RESULT_NAMES,
  ECONOMY_MESSAGE_NAMES,
} from './economy-messages.js';
import { SHIP_OBJECT_TAGS } from './object-baselines-ship.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS } from './index.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const IN_CRATE_RESULT = AUCTION_RESULT_NAMES.includes('ar_IN_CRATE') ? 'ar_IN_CRATE' : 'ar_UNKNOWN';

export const RESOURCE_SPLITTER_TABS = Object.freeze(['splitter', 'crates']);

export const RESOURCE_ATTRIBUTE_KEYS = Object.freeze([
  'CR',
  'CD',
  'DR',
  'FL',
  'HR',
  'MA',
  'OQ',
  'PE',
  'SR',
  'UT',
  'ER',
]);

export const RESOURCE_SPLITTER_LIMITS = Object.freeze({
  maxStackQuantity: 100_000,
  defaultMaxStacks: 256,
  maxStacksCap: 1024,
  defaultMaxCrates: 256,
  maxCratesCap: 1024,
  defaultCrateCapacity: 100,
  maxCrateCapacityCap: 1000,
  defaultMaxUnpackedItems: 512,
  maxUnpackedItemsCap: 2048,
  defaultMaxHistory: 128,
  maxHistoryCap: 512,
  maxNameLength: 96,
  maxFilterLength: 96,
  maxAttributes: 16,
  maxAttributeValue: 1000,
  fcytWireTag: SHIP_OBJECT_TAGS.FCYT,
  rcnoWireTag: SHIP_OBJECT_TAGS.RCNO,
  inCrateResult: IN_CRATE_RESULT,
  auctionActiveFlag: AUCTION_FLAGS.ACTIVE,
});

function isForbiddenKey(key) {
  return typeof key === 'string' && FORBIDDEN_KEYS.has(key);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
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

function clampCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function isValidSafeKey(value) {
  return typeof value === 'string' && !isForbiddenKey(value) && SAFE_KEY_RE.test(value);
}

function sanitizeText(input, maxLength = RESOURCE_SPLITTER_LIMITS.maxNameLength) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return '';
  }
  const raw = String(input);
  if (!raw) return '';
  const wellFormed = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = wellFormed
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function isPositiveSafeInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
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

function cloneAttributes(rawAttrs, maxAttributes, maxValue) {
  const out = Object.create(null);
  if (rawAttrs === undefined || rawAttrs === null) {
    return { ok: true, attributes: out };
  }
  if (!isPlainObject(rawAttrs)) {
    return { ok: false, reason: 'invalid_attributes' };
  }
  if (hasForbiddenOwnKey(rawAttrs)) {
    return { ok: false, reason: 'forbidden_key' };
  }
  const keys = Object.keys(rawAttrs);
  let count = 0;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!isValidSafeKey(key)) {
      return { ok: false, reason: 'invalid_attribute_key' };
    }
    const rawVal = rawAttrs[key];
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) {
      return { ok: false, reason: 'invalid_attribute_value' };
    }
    if (count >= maxAttributes) break;
    const clamped = Math.max(0, Math.min(maxValue, Math.round(rawVal)));
    out[key] = clamped;
    count += 1;
  }
  return { ok: true, attributes: out };
}

function copyNullProtoObject(source) {
  const out = Object.create(null);
  const keys = Object.keys(source);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (!isForbiddenKey(k)) {
      out[k] = source[k];
    }
  }
  return out;
}

function formatSerial(prefix, seq) {
  return `${prefix}-${String(seq).padStart(6, '0')}`;
}

export function createResourceSplitterCratesRuntime(opts = {}) {
  const safeOpts = isPlainObject(opts) && !hasForbiddenOwnKey(opts) ? opts : {};

  const maxStackQuantity = clampCap(
    safeOpts.maxStackQuantity,
    RESOURCE_SPLITTER_LIMITS.maxStackQuantity,
    1,
    RESOURCE_SPLITTER_LIMITS.maxStackQuantity,
  );
  const maxStacks = clampCap(
    safeOpts.maxStacks,
    RESOURCE_SPLITTER_LIMITS.defaultMaxStacks,
    1,
    RESOURCE_SPLITTER_LIMITS.maxStacksCap,
  );
  const maxCrates = clampCap(
    safeOpts.maxCrates,
    RESOURCE_SPLITTER_LIMITS.defaultMaxCrates,
    1,
    RESOURCE_SPLITTER_LIMITS.maxCratesCap,
  );
  const defaultCrateCapacity = clampCap(
    safeOpts.defaultCrateCapacity,
    RESOURCE_SPLITTER_LIMITS.defaultCrateCapacity,
    1,
    RESOURCE_SPLITTER_LIMITS.maxCrateCapacityCap,
  );
  const maxUnpackedItems = clampCap(
    safeOpts.maxUnpackedItems,
    RESOURCE_SPLITTER_LIMITS.defaultMaxUnpackedItems,
    1,
    RESOURCE_SPLITTER_LIMITS.maxUnpackedItemsCap,
  );
  const maxHistory = clampCap(
    safeOpts.maxHistory,
    RESOURCE_SPLITTER_LIMITS.defaultMaxHistory,
    1,
    RESOURCE_SPLITTER_LIMITS.maxHistoryCap,
  );

  const hasFcytSchema = PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.FCYT);
  const hasRcnoSchema = PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.RCNO);

  let version = 0;
  let stackSeq = 0;
  let crateSeq = 0;
  let serialSeq = 0;
  let unpackSeq = 0;
  let opSeq = 0;

  let activeTab = 'splitter';
  let filterQuery = '';
  let filterResourceType = '';
  let filterItemType = '';
  let lastError = null;

  let totalAddedUnits = 0;
  let totalPackedUnits = 0;
  let totalUnpackedUnits = 0;

  let totalSplits = 0;
  let totalMerges = 0;
  let totalPacks = 0;
  let totalUnpacks = 0;
  let rejectedOps = 0;

  const stacks = new Map();
  const crates = new Map();
  const unpackedItems = [];
  const history = [];
  const subscribers = new Set();

  function fail(reason) {
    rejectedOps += 1;
    lastError = reason;
    return Object.freeze({ ok: false, reason });
  }

  function recordHistory(kind, summary, meta) {
    opSeq += 1;
    const entry = {
      seq: opSeq,
      kind,
      summary: sanitizeText(summary, 160),
      meta: meta ? copyNullProtoObject(meta) : Object.create(null),
    };
    history.push(entry);
    if (history.length > maxHistory) {
      history.splice(0, history.length - maxHistory);
    }
  }

  function cloneStackRecord(rec) {
    return {
      id: rec.id,
      resourceType: rec.resourceType,
      name: rec.name,
      parentClass: rec.parentClass,
      containerId: rec.containerId,
      serial: rec.serial,
      wireTag: rec.wireTag,
      quantity: rec.quantity,
      maxQuantity: rec.maxQuantity,
      attributes: copyNullProtoObject(rec.attributes),
    };
  }

  function cloneCrateRecord(rec) {
    return {
      id: rec.id,
      itemType: rec.itemType,
      name: rec.name,
      template: rec.template,
      containerId: rec.containerId,
      serial: rec.serial,
      wireTag: rec.wireTag,
      auctionStatus: rec.auctionStatus,
      quantity: rec.quantity,
      maxCapacity: rec.maxCapacity,
      unpackedCount: rec.unpackedCount,
      attributes: copyNullProtoObject(rec.attributes),
    };
  }

  function buildSnapshot() {
    const stackList = [];
    const filteredStackList = [];
    const stacksById = Object.create(null);
    const unitsByType = Object.create(null);
    const queryLower = filterQuery.toLowerCase();
    const resTypeLower = filterResourceType.toLowerCase();
    const itemTypeLower = filterItemType.toLowerCase();

    let totalCurrentUnits = 0;
    for (const rec of stacks.values()) {
      const cloned = cloneStackRecord(rec);
      stackList.push(cloned);
      stacksById[cloned.id] = cloned;
      totalCurrentUnits += cloned.quantity;
      unitsByType[cloned.resourceType] = (unitsByType[cloned.resourceType] ?? 0) + cloned.quantity;

      const matchesType = !resTypeLower || cloned.resourceType.toLowerCase() === resTypeLower;
      const matchesQuery = !queryLower
        || cloned.name.toLowerCase().includes(queryLower)
        || cloned.resourceType.toLowerCase().includes(queryLower)
        || cloned.id.toLowerCase().includes(queryLower)
        || cloned.serial.toLowerCase().includes(queryLower);
      if (matchesType && matchesQuery) {
        filteredStackList.push(cloned);
      }
    }

    const crateList = [];
    const filteredCrateList = [];
    const cratesById = Object.create(null);
    let totalCrateUnits = 0;
    for (const rec of crates.values()) {
      const cloned = cloneCrateRecord(rec);
      crateList.push(cloned);
      cratesById[cloned.id] = cloned;
      totalCrateUnits += cloned.quantity;

      const matchesType = !itemTypeLower || cloned.itemType.toLowerCase() === itemTypeLower;
      const matchesQuery = !queryLower
        || cloned.name.toLowerCase().includes(queryLower)
        || cloned.itemType.toLowerCase().includes(queryLower)
        || cloned.id.toLowerCase().includes(queryLower)
        || cloned.serial.toLowerCase().includes(queryLower);
      if (matchesType && matchesQuery) {
        filteredCrateList.push(cloned);
      }
    }

    const unpackedCopy = unpackedItems.map((entry) => ({
      seq: entry.seq,
      crateId: entry.crateId,
      serial: entry.serial,
      itemType: entry.itemType,
      name: entry.name,
      quantity: entry.quantity,
      remainingInCrate: entry.remainingInCrate,
    }));

    const historyCopy = history.map((entry) => ({
      seq: entry.seq,
      kind: entry.kind,
      summary: entry.summary,
      meta: copyNullProtoObject(entry.meta),
    }));

    const delta = totalCurrentUnits - totalAddedUnits;
    const crateDelta = (totalCrateUnits + totalUnpackedUnits) - totalPackedUnits;

    const filterObj = {
      query: filterQuery,
      resourceType: filterResourceType,
      itemType: filterItemType,
    };

    const snap = {
      version,
      tab: activeTab,
      filter: filterObj,
      limits: {
        maxStackQuantity,
        maxStacks,
        maxCrates,
        defaultCrateCapacity,
        maxUnpackedItems,
        maxHistory,
      },
      wire: {
        fcytTag: SHIP_OBJECT_TAGS.FCYT,
        rcnoTag: SHIP_OBJECT_TAGS.RCNO,
        inCrateResult: IN_CRATE_RESULT,
        auctionActiveFlag: AUCTION_FLAGS.ACTIVE,
        economyMessagesCount: ECONOMY_MESSAGE_NAMES.length,
        parityObjectTagsCount: PARITY_OBJECT_TAGS.length,
        hasFcytSchema,
        hasRcnoSchema,
      },
      conservation: {
        totalAddedUnits,
        totalCurrentUnits,
        delta,
        conserved: delta === 0,
        totalPackedUnits,
        totalCrateUnits,
        totalUnpackedUnits,
        crateDelta,
        cratesConserved: crateDelta === 0,
      },
      stacks: stackList,
      filteredStacks: filteredStackList,
      stacksById,
      unitsByType,
      crates: crateList,
      filteredCrates: filteredCrateList,
      cratesById,
      unpackedItems: unpackedCopy,
      history: historyCopy,
      lastError,
      stats: {
        stackCount: stacks.size,
        crateCount: crates.size,
        totalSplits,
        totalMerges,
        totalPacks,
        totalUnpacks,
        rejectedOps,
      },
    };

    return deepFreeze(snap);
  }

  function emit() {
    version += 1;
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must never corrupt runtime state.
      }
    }
  }

  function addResourceStack(stack) {
    if (!isPlainObject(stack)) return fail('invalid_stack');
    if (hasForbiddenOwnKey(stack)) return fail('forbidden_key');

    if (stacks.size >= maxStacks) return fail('max_stacks_reached');

    const rawQty = stack.quantity;
    if (!isPositiveSafeInt(rawQty)) return fail('invalid_quantity');
    if (rawQty > maxStackQuantity) return fail('exceeds_stack_cap');

    if (!Number.isSafeInteger(totalAddedUnits + rawQty)) {
      return fail('unit_overflow');
    }

    let id;
    if (stack.id === undefined || stack.id === null || stack.id === '') {
      stackSeq += 1;
      id = `res_${stackSeq}`;
      while (stacks.has(id)) {
        stackSeq += 1;
        id = `res_${stackSeq}`;
      }
    } else {
      if (!isValidSafeKey(stack.id)) return fail('invalid_id');
      id = stack.id;
      if (stacks.has(id)) return fail('duplicate_id');
    }

    if (typeof stack.resourceType !== 'string' || !isValidSafeKey(stack.resourceType)) {
      return fail('invalid_resource_type');
    }
    const resourceType = stack.resourceType;

    let containerId = 'inventory';
    if (stack.containerId !== undefined && stack.containerId !== null && stack.containerId !== '') {
      if (!isValidSafeKey(stack.containerId)) return fail('invalid_container_id');
      containerId = stack.containerId;
    }

    const attrResult = cloneAttributes(
      stack.attributes,
      RESOURCE_SPLITTER_LIMITS.maxAttributes,
      RESOURCE_SPLITTER_LIMITS.maxAttributeValue,
    );
    if (!attrResult.ok) return fail(attrResult.reason);

    const name = sanitizeText(stack.name ?? resourceType, RESOURCE_SPLITTER_LIMITS.maxNameLength) || resourceType;
    const parentClass = sanitizeText(stack.parentClass ?? 'resource', RESOURCE_SPLITTER_LIMITS.maxNameLength) || 'resource';

    serialSeq += 1;
    const serial = typeof stack.serial === 'string' && sanitizeText(stack.serial, 48)
      ? sanitizeText(stack.serial, 48)
      : formatSerial(SHIP_OBJECT_TAGS.RCNO, serialSeq);

    const rec = {
      id,
      resourceType,
      name,
      parentClass,
      containerId,
      serial,
      wireTag: SHIP_OBJECT_TAGS.RCNO,
      quantity: rawQty,
      maxQuantity: maxStackQuantity,
      attributes: attrResult.attributes,
    };

    stacks.set(id, rec);
    totalAddedUnits += rawQty;
    lastError = null;
    recordHistory('add_stack', `Added ${rawQty} ${name} (${id})`, { id, resourceType, quantity: rawQty });
    emit();

    return deepFreeze({ ok: true, stack: cloneStackRecord(rec) });
  }

  function splitStack(stackId, amount) {
    if (!isValidSafeKey(stackId)) return fail('invalid_id');
    const source = stacks.get(stackId);
    if (!source) return fail('stack_not_found');

    if (!isPositiveSafeInt(amount)) return fail('invalid_split_amount');
    if (amount >= source.quantity) return fail('split_exceeds_or_equals_stack');
    if (stacks.size >= maxStacks) return fail('max_stacks_reached');

    stackSeq += 1;
    let newId = `res_${stackSeq}`;
    while (stacks.has(newId)) {
      stackSeq += 1;
      newId = `res_${stackSeq}`;
    }

    serialSeq += 1;
    const newStack = {
      id: newId,
      resourceType: source.resourceType,
      name: source.name,
      parentClass: source.parentClass,
      containerId: source.containerId,
      serial: formatSerial(SHIP_OBJECT_TAGS.RCNO, serialSeq),
      wireTag: SHIP_OBJECT_TAGS.RCNO,
      quantity: amount,
      maxQuantity: maxStackQuantity,
      attributes: copyNullProtoObject(source.attributes),
    };

    source.quantity -= amount;
    stacks.set(newId, newStack);
    totalSplits += 1;
    lastError = null;
    recordHistory(
      'split_stack',
      `Split ${amount} from ${stackId} into ${newId}`,
      { sourceId: stackId, createdId: newId, amount, remaining: source.quantity },
    );
    emit();

    return deepFreeze({
      ok: true,
      source: cloneStackRecord(source),
      created: cloneStackRecord(newStack),
      transferred: amount,
    });
  }

  function mergeStacks(idA, idB) {
    if (!isValidSafeKey(idA) || !isValidSafeKey(idB)) return fail('invalid_id');
    if (idA === idB) return fail('cannot_merge_same_stack');

    const target = stacks.get(idA);
    const source = stacks.get(idB);
    if (!target || !source) return fail('stack_not_found');

    if (target.resourceType !== source.resourceType) {
      return fail('resource_type_mismatch');
    }

    if (!Number.isSafeInteger(target.quantity + source.quantity)) {
      return fail('unit_overflow');
    }

    const room = maxStackQuantity - target.quantity;
    if (room <= 0) return fail('target_at_cap');

    const transferred = Math.min(room, source.quantity);
    target.quantity += transferred;
    source.quantity -= transferred;

    let removedId = null;
    let partial = false;
    let sourceSnap = null;

    if (source.quantity === 0) {
      stacks.delete(idB);
      removedId = idB;
    } else {
      partial = true;
      sourceSnap = cloneStackRecord(source);
    }

    totalMerges += 1;
    lastError = null;
    recordHistory(
      'merge_stacks',
      partial
        ? `Partially merged ${transferred} from ${idB} into ${idA} (${source.quantity} left)`
        : `Merged ${transferred} from ${idB} into ${idA}`,
      { targetId: idA, sourceId: idB, transferred, partial },
    );
    emit();

    return deepFreeze({
      ok: true,
      target: cloneStackRecord(target),
      source: sourceSnap,
      removedId,
      transferred,
      partial,
    });
  }

  function packCrate(itemSpec, qty) {
    if (!isPlainObject(itemSpec)) return fail('invalid_item_spec');
    if (hasForbiddenOwnKey(itemSpec)) return fail('forbidden_key');
    if (crates.size >= maxCrates) return fail('max_crates_reached');

    if (!isPositiveSafeInt(qty)) return fail('invalid_quantity');

    let maxCapacity = defaultCrateCapacity;
    if (itemSpec.maxCapacity !== undefined && itemSpec.maxCapacity !== null) {
      if (!isPositiveSafeInt(itemSpec.maxCapacity)) return fail('invalid_capacity');
      if (itemSpec.maxCapacity > RESOURCE_SPLITTER_LIMITS.maxCrateCapacityCap) {
        return fail('exceeds_capacity_limit');
      }
      maxCapacity = itemSpec.maxCapacity;
    }

    if (qty > maxCapacity) return fail('exceeds_crate_capacity');
    if (!Number.isSafeInteger(totalPackedUnits + qty)) return fail('unit_overflow');

    if (typeof itemSpec.itemType !== 'string' || !isValidSafeKey(itemSpec.itemType)) {
      return fail('invalid_item_type');
    }

    let id;
    if (itemSpec.id === undefined || itemSpec.id === null || itemSpec.id === '') {
      crateSeq += 1;
      id = `crate_${crateSeq}`;
      while (crates.has(id)) {
        crateSeq += 1;
        id = `crate_${crateSeq}`;
      }
    } else {
      if (!isValidSafeKey(itemSpec.id)) return fail('invalid_id');
      id = itemSpec.id;
      if (crates.has(id)) return fail('duplicate_id');
    }

    let containerId = 'inventory';
    if (itemSpec.containerId !== undefined && itemSpec.containerId !== null && itemSpec.containerId !== '') {
      if (!isValidSafeKey(itemSpec.containerId)) return fail('invalid_container_id');
      containerId = itemSpec.containerId;
    }

    const attrResult = cloneAttributes(
      itemSpec.attributes,
      RESOURCE_SPLITTER_LIMITS.maxAttributes,
      RESOURCE_SPLITTER_LIMITS.maxAttributeValue,
    );
    if (!attrResult.ok) return fail(attrResult.reason);

    const name = sanitizeText(itemSpec.name ?? itemSpec.itemType, RESOURCE_SPLITTER_LIMITS.maxNameLength) || itemSpec.itemType;
    const template = sanitizeText(
      itemSpec.template ?? `object/tangible/item/${itemSpec.itemType}.iff`,
      160,
    );

    serialSeq += 1;
    const serial = typeof itemSpec.serial === 'string' && sanitizeText(itemSpec.serial, 48)
      ? sanitizeText(itemSpec.serial, 48)
      : formatSerial(SHIP_OBJECT_TAGS.FCYT, serialSeq);

    const rec = {
      id,
      itemType: itemSpec.itemType,
      name,
      template,
      containerId,
      serial,
      wireTag: SHIP_OBJECT_TAGS.FCYT,
      auctionStatus: IN_CRATE_RESULT,
      quantity: qty,
      maxCapacity,
      unpackedCount: 0,
      attributes: attrResult.attributes,
    };

    crates.set(id, rec);
    totalPackedUnits += qty;
    totalPacks += 1;
    lastError = null;
    recordHistory('pack_crate', `Packed ${qty}x ${name} into ${serial}`, { id, serial, quantity: qty });
    emit();

    return deepFreeze({ ok: true, crate: cloneCrateRecord(rec) });
  }

  function unpackCrate(crateId, qty) {
    if (!isValidSafeKey(crateId)) return fail('invalid_id');
    const crate = crates.get(crateId);
    if (!crate) return fail('crate_not_found');

    if (!isPositiveSafeInt(qty)) return fail('invalid_quantity');
    if (qty > crate.quantity) return fail('insufficient_crate_quantity');
    if (!Number.isSafeInteger(totalUnpackedUnits + qty)) return fail('unit_overflow');

    crate.quantity -= qty;
    crate.unpackedCount += qty;
    totalUnpackedUnits += qty;

    unpackSeq += 1;
    const unpacked = {
      seq: unpackSeq,
      crateId: crate.id,
      serial: crate.serial,
      itemType: crate.itemType,
      name: crate.name,
      quantity: qty,
      remainingInCrate: crate.quantity,
    };
    unpackedItems.push(unpacked);
    if (unpackedItems.length > maxUnpackedItems) {
      unpackedItems.splice(0, unpackedItems.length - maxUnpackedItems);
    }

    let removed = false;
    let crateSnap = null;
    if (crate.quantity === 0) {
      crates.delete(crateId);
      removed = true;
    } else {
      crateSnap = cloneCrateRecord(crate);
    }

    totalUnpacks += 1;
    lastError = null;
    recordHistory(
      'unpack_crate',
      `Unpacked ${qty}x ${crate.name} from ${crate.serial} (${unpacked.remainingInCrate} left)`,
      { crateId, serial: crate.serial, quantity: qty, remaining: unpacked.remainingInCrate, removed },
    );
    emit();

    return deepFreeze({
      ok: true,
      unpacked,
      crate: crateSnap,
      removed,
      remaining: unpacked.remainingInCrate,
    });
  }

  function setFilter(filter) {
    if (typeof filter === 'string') {
      filterQuery = sanitizeText(filter, RESOURCE_SPLITTER_LIMITS.maxFilterLength);
      lastError = null;
      emit();
      return buildSnapshot().filter;
    }
    if (!isPlainObject(filter)) return fail('invalid_filter');
    if (hasForbiddenOwnKey(filter)) return fail('forbidden_key');

    if (filter.query !== undefined) {
      filterQuery = filter.query === null ? '' : sanitizeText(filter.query, RESOURCE_SPLITTER_LIMITS.maxFilterLength);
    }
    if (filter.resourceType !== undefined) {
      if (filter.resourceType === null || filter.resourceType === '' || filter.resourceType === 'all') {
        filterResourceType = '';
      } else if (isValidSafeKey(filter.resourceType)) {
        filterResourceType = filter.resourceType;
      } else {
        return fail('invalid_resource_type');
      }
    }
    if (filter.itemType !== undefined) {
      if (filter.itemType === null || filter.itemType === '' || filter.itemType === 'all') {
        filterItemType = '';
      } else if (isValidSafeKey(filter.itemType)) {
        filterItemType = filter.itemType;
      } else {
        return fail('invalid_item_type');
      }
    }
    if (filter.tab !== undefined) {
      if (!RESOURCE_SPLITTER_TABS.includes(filter.tab)) {
        return fail('invalid_tab');
      }
      activeTab = filter.tab;
    }

    lastError = null;
    emit();
    return buildSnapshot().filter;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  function reset() {
    stacks.clear();
    crates.clear();
    unpackedItems.length = 0;
    history.length = 0;
    stackSeq = 0;
    crateSeq = 0;
    serialSeq = 0;
    unpackSeq = 0;
    opSeq = 0;
    activeTab = 'splitter';
    filterQuery = '';
    filterResourceType = '';
    filterItemType = '';
    lastError = null;
    totalAddedUnits = 0;
    totalPackedUnits = 0;
    totalUnpackedUnits = 0;
    totalSplits = 0;
    totalMerges = 0;
    totalPacks = 0;
    totalUnpacks = 0;
    rejectedOps = 0;
    emit();
    return buildSnapshot();
  }

  return Object.freeze({
    addResourceStack,
    splitStack,
    mergeStacks,
    packCrate,
    unpackCrate,
    setFilter,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

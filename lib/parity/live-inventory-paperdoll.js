// Live Inventory, Equipment Paperdoll & Container Tree runtime.
// Wires existing SWG parity wire codecs (ClientOpenContainerMessage,
// UpdateContainmentMessage, BaselinesMessage/DeltasMessage TANO & CREO,
// SceneCreate/Destroy, ObjControllerMessage) and InventoryActionBuilder into a
// reactive, cycle-safe, bounded, immutable state store.
//
// Pure, zero-host-path ESM (zero node:* imports, zero Buffer, zero DOM globals).

import { LoginError } from '../login.js';
import { parseParityMessage, parseParityObjectMessage, parseParityControllerPayload } from './index.js';
import {
  parseClientOpenContainerMessage,
  encodeClientOpenContainerMessage,
} from './trade-messages.js';
import {
  OBJECT_TAGS,
  ObjectDeltaAccumulator,
} from './object-baselines.js';
import {
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  CM_CODES,
} from './controller-messages.js';
import {
  InventoryActionBuilder,
  SAFE_KEY_RE,
  SAFE_SLOT_RE,
} from './ui-mediators.js';

export const PAPERDOLL_SLOTS = Object.freeze([
  'hat',
  'chest',
  'legs',
  'feet',
  'hands',
  'weapon',
  'backpack',
  'utility',
  'ring',
  'necklace',
  'wrist',
  'shirt',
  'pants',
  'robe',
  'cloak',
  'earring',
]);

export const INVENTORY_TABS = Object.freeze([
  'inventory',
  'equipment',
  'containers',
  'bank',
  'datapad',
]);

export const INVENTORY_LIMITS = Object.freeze({
  maxItems: 600,
  maxContainers: 256,
  maxOpenContainers: 64,
  maxTreeDepth: 16,
  maxVolume: 100_000,
  maxWeight: 100_000,
  maxQuantity: 1_000_000,
  maxNameLength: 128,
  maxFilterLength: 128,
  maxTemplateLength: 192,
  defaultInventoryCapacity: 80,
  defaultBackpackCapacity: 50,
  defaultBankCapacity: 100,
  defaultDatapadCapacity: 100,
  defaultMaxCarryWeight: 100,
});

const PAPERDOLL_SLOT_SET = new Set(PAPERDOLL_SLOTS);
const TAB_SET = new Set(INVENTORY_TABS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const NUMERIC_ID_RE = /^(?:0|[1-9]\d{0,18})$/;
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const ARRANGEMENT_TO_SLOT = Object.freeze({
  0: 'inventory',
  1: 'hat',
  2: 'chest',
  3: 'legs',
  4: 'feet',
  5: 'hands',
  6: 'weapon',
  7: 'backpack',
  8: 'utility',
  9: 'ring',
  10: 'necklace',
  11: 'wrist',
  12: 'shirt',
  13: 'pants',
  14: 'robe',
  15: 'cloak',
  16: 'earring',
});

const CONTAINER_TEMPLATE_HINT_RE =
  /(?:backpack|bag|crate|chest|satchel|box|container|pouch|pack|trunk|locker|footlocker|safe|bin|inventory|bank|datapad)/i;
const SPECIAL_BUILDER_SKIP_RE =
  /^object\/tangible\/(?:inventory|bank|datapad|hair|mission_bag|player_quest|crafting_station_internal)\//i;

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isSafeId(value) {
  return typeof value === 'string' && value.length > 0 && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function normalizeId(value) {
  if (typeof value === 'bigint') {
    const s = value.toString();
    return isSafeId(s) ? s : null;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    const s = String(value);
    return isSafeId(s) ? s : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return isSafeId(trimmed) ? trimmed : null;
  }
  return null;
}

function sanitizeText(input, maxLen = INVENTORY_LIMITS.maxNameLength) {
  if (typeof input !== 'string' && typeof input !== 'number' && typeof input !== 'bigint') {
    return '';
  }
  const raw = String(input);
  if (!raw) return '';
  const well = typeof raw.toWellFormed === 'function' ? raw.toWellFormed() : raw;
  const cleaned = well
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function safeNonNegInt(value, fallback = 0, max = INVENTORY_LIMITS.maxVolume) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < 0) return fallback;
  return n > max ? max : n;
}

function safeNonNegNumber(value, fallback = 0, max = INVENTORY_LIMITS.maxWeight) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < 0) return fallback;
  return value > max ? max : value;
}

function safeCap(value, fallback, min = 1, max = INVENTORY_LIMITS.maxItems) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  return n > max ? max : n;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function normalizeSlot(slot) {
  if (typeof slot !== 'string') return null;
  const s = slot.trim().toLowerCase();
  if (!s || FORBIDDEN_KEYS.has(s) || !SAFE_SLOT_RE.test(s)) return null;
  return PAPERDOLL_SLOT_SET.has(s) ? s : null;
}

function normalizeSlotsList(rawSlots, fallbackSlot = null) {
  const out = [];
  if (Array.isArray(rawSlots)) {
    for (let i = 0; i < rawSlots.length; i += 1) {
      if (!Object.hasOwn(rawSlots, i)) continue;
      const slot = normalizeSlot(rawSlots[i]);
      if (slot && !out.includes(slot)) out.push(slot);
    }
  }
  if (fallbackSlot && PAPERDOLL_SLOT_SET.has(fallbackSlot) && !out.includes(fallbackSlot)) {
    out.push(fallbackSlot);
  }
  return out;
}

function inferTypeFromTemplate(template) {
  if (!template) return 'misc';
  const t = template.toLowerCase();
  if (t.includes('/weapon/')) return 'weapon';
  if (t.includes('/armor/')) return 'armor';
  if (t.includes('/wearables/')) return 'clothing';
  if (t.includes('/container/') || CONTAINER_TEMPLATE_HINT_RE.test(t)) return 'container';
  if (t.includes('/resource/')) return 'resource';
  if (t.includes('/food/') || t.includes('/medicine/') || t.includes('/stim/')) return 'consumable';
  if (t.includes('/crafting_tool/') || t.includes('/tool/')) return 'tool';
  return 'misc';
}

function inferSlotsFromTemplate(template) {
  if (!template) return [];
  const t = template.toLowerCase();
  if (t.includes('/weapon/')) return ['weapon'];
  if (t.includes('backpack') || t.includes('satchel') || t.includes('bag')) return ['backpack'];
  if (t.includes('helmet') || t.includes('hat') || t.includes('cap')) return ['hat'];
  if (t.includes('chest') || t.includes('vest') || t.includes('jacket')) return ['chest'];
  if (t.includes('robe')) return ['robe'];
  if (t.includes('cloak') || t.includes('cape')) return ['cloak'];
  if (t.includes('shirt')) return ['shirt'];
  if (t.includes('pants') || t.includes('trousers')) return ['pants'];
  if (t.includes('legs') || t.includes('leggings') || t.includes('greaves')) return ['legs'];
  if (t.includes('boots') || t.includes('shoes') || t.includes('feet')) return ['feet'];
  if (t.includes('gloves') || t.includes('hands') || t.includes('gauntlet')) return ['hands'];
  if (t.includes('ring')) return ['ring'];
  if (t.includes('necklace') || t.includes('amulet') || t.includes('pendant')) return ['necklace'];
  if (t.includes('bracelet') || t.includes('wrist') || t.includes('bracer')) return ['wrist'];
  if (t.includes('earring')) return ['earring'];
  if (t.includes('belt') || t.includes('utility') || t.includes('bandolier')) return ['utility'];
  return [];
}

function inferNameFromTemplate(template, id) {
  if (!template) return `Item ${id}`;
  const clean = sanitizeText(template, INVENTORY_LIMITS.maxTemplateLength);
  const slash = clean.lastIndexOf('/');
  const leaf = slash >= 0 ? clean.slice(slash + 1) : clean;
  const noExt = leaf.replace(/\.iff$/i, '').replace(/^shared_/i, '').replace(/_/g, ' ').trim();
  return noExt ? sanitizeText(noExt, INVENTORY_LIMITS.maxNameLength) : `Item ${id}`;
}

function isValidBytes(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function makeMeter(used, max) {
  const safeUsed = safeNonNegNumber(used, 0, INVENTORY_LIMITS.maxVolume * 10);
  const safeMax = safeNonNegNumber(max, 0, INVENTORY_LIMITS.maxVolume * 10);
  const rawRatio = safeMax > 0 ? safeUsed / safeMax : 0;
  const ratio = clamp(rawRatio, 0, 1);
  return Object.freeze({
    used: Math.round(safeUsed * 100) / 100,
    max: Math.round(safeMax * 100) / 100,
    ratio,
    percent: Math.round(ratio * 1000) / 10,
    overfilled: safeMax > 0 && safeUsed > safeMax,
  });
}

function computeEncumbrance(carriedWeight, equippedWeight, maxWeight) {
  const safeCarried = safeNonNegNumber(carriedWeight, 0, INVENTORY_LIMITS.maxWeight * 10);
  const safeEquipped = safeNonNegNumber(equippedWeight, 0, INVENTORY_LIMITS.maxWeight * 10);
  const safeMax = safeNonNegNumber(maxWeight, INVENTORY_LIMITS.defaultMaxCarryWeight, INVENTORY_LIMITS.maxWeight * 10);
  const denom = safeMax > 0 ? safeMax : INVENTORY_LIMITS.defaultMaxCarryWeight;
  const rawRatio = safeCarried / denom;
  const ratio = clamp(rawRatio, 0, 1);

  let level = 'none';
  let speedPenalty = 0;
  if (rawRatio > 1) {
    level = 'overencumbered';
    speedPenalty = 0.5;
  } else if (rawRatio > 0.75) {
    level = 'heavy';
    speedPenalty = 0.25;
  } else if (rawRatio > 0.5) {
    level = 'light';
    speedPenalty = 0.1;
  }

  return Object.freeze({
    carriedWeight: Math.round(safeCarried * 100) / 100,
    equippedWeight: Math.round(safeEquipped * 100) / 100,
    maxWeight: Math.round(denom * 100) / 100,
    ratio,
    percent: Math.round(ratio * 1000) / 10,
    level,
    overencumbered: rawRatio > 1,
    speedPenalty,
  });
}

function extractBaselinesName(fields) {
  if (!fields || typeof fields !== 'object') return '';
  if (typeof fields.objectName === 'string' && fields.objectName.trim()) {
    return sanitizeText(fields.objectName, INVENTORY_LIMITS.maxNameLength);
  }
  const sid = fields.nameStringId;
  if (sid && typeof sid === 'object' && typeof sid.key === 'string' && sid.key.trim()) {
    return sanitizeText(sid.key.replace(/_/g, ' '), INVENTORY_LIMITS.maxNameLength);
  }
  return '';
}

function decodeObjControllerHeader(bytes) {
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const memberCount = view.getUint16(0, true);
  const opcodeVal = view.getUint32(2, true);
  if (memberCount !== 5 || opcodeVal !== OBJ_CONTROLLER_MESSAGE_OPCODE) return null;
  return {
    type: 'ObjControllerMessage',
    flags: view.getUint32(6, true),
    code: view.getInt32(10, true),
    target: String(view.getBigInt64(14, true)),
    value: view.getFloat32(22, true),
    payloadBytes: new Uint8Array(bytes.buffer, bytes.byteOffset + OBJ_CONTROLLER_HEADER_BYTES, bytes.byteLength - OBJ_CONTROLLER_HEADER_BYTES),
  };
}

function failResult(code, error) {
  return Object.freeze({ ok: false, code, error });
}

export function createInventoryPaperdollRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};

  const selfId = normalizeId(options.selfId ?? '1001') ?? '1001';
  const inventoryId = normalizeId(options.inventoryId ?? 'bag') ?? 'bag';
  const bankId = normalizeId(options.bankId ?? 'bank') ?? 'bank';
  const datapadId = normalizeId(options.datapadId ?? 'datapad') ?? 'datapad';

  const maxItems = safeCap(options.maxItems, INVENTORY_LIMITS.maxItems, 1, 4096);
  const maxContainers = safeCap(options.maxContainers, INVENTORY_LIMITS.maxContainers, 1, 1024);
  const maxOpenContainers = safeCap(options.maxOpenContainers, INVENTORY_LIMITS.maxOpenContainers, 1, 256);
  const maxTreeDepth = safeCap(options.maxTreeDepth, INVENTORY_LIMITS.maxTreeDepth, 1, 64);

  const inventoryCapacity = safeCap(
    options.inventoryCapacity,
    INVENTORY_LIMITS.defaultInventoryCapacity,
    1,
    INVENTORY_LIMITS.maxVolume,
  );
  const bankCapacity = safeCap(
    options.bankCapacity,
    INVENTORY_LIMITS.defaultBankCapacity,
    1,
    INVENTORY_LIMITS.maxVolume,
  );
  const datapadCapacity = safeCap(
    options.datapadCapacity,
    INVENTORY_LIMITS.defaultDatapadCapacity,
    1,
    INVENTORY_LIMITS.maxVolume,
  );
  const maxCarryWeight = safeNonNegNumber(
    options.maxCarryWeight,
    INVENTORY_LIMITS.defaultMaxCarryWeight,
    INVENTORY_LIMITS.maxWeight,
  ) || INVENTORY_LIMITS.defaultMaxCarryWeight;

  const rootIds = new Set([inventoryId, bankId, datapadId, 'worn']);

  const items = new Map();
  const openContainers = new Set();
  const subscribers = new Set();
  const accumulator = new ObjectDeltaAccumulator({ maxObjects: maxItems });
  const actionBuilder = new InventoryActionBuilder();

  let activeTab = TAB_SET.has(options.initialTab) ? options.initialTab : 'inventory';
  let selectedItemId = null;
  let cashBalance = 0;
  let bankBalance = 0;
  let cycleRejections = 0;
  let eventsApplied = 0;
  let lastEvent = null;
  let pendingAction = null;
  let filter = {
    query: '',
    type: '',
    containerId: '',
    equippedOnly: false,
  };

  function isRootId(id) {
    return rootIds.has(id);
  }

  function mapParentForBuilder(parentId) {
    if (parentId === 'worn') return 'worn';
    if (parentId === inventoryId || parentId === 'bag') return 'bag';
    if (parentId === bankId) return bankId;
    if (parentId === datapadId) return datapadId;
    return parentId;
  }

  function mapParentFromBuilder(parentKey) {
    if (parentKey === 'bag') return inventoryId;
    return parentKey;
  }

  function syncActionBuilder() {
    const rows = [];
    // Register bank and datapad as locked virtual containers when distinct from inventoryId.
    if (bankId !== inventoryId) {
      rows.push({
        key: bankId,
        parent: 'worn',
        slots: [],
        quantity: 1,
        container: true,
        locked: true,
      });
    }
    if (datapadId !== inventoryId && datapadId !== bankId) {
      rows.push({
        key: datapadId,
        parent: 'worn',
        slots: [],
        quantity: 1,
        container: true,
        locked: true,
      });
    }
    for (const item of items.values()) {
      if (item.template && SPECIAL_BUILDER_SKIP_RE.test(item.template)) continue;
      rows.push({
        key: item.id,
        parent: mapParentForBuilder(item.parentId),
        slots: item.slots,
        quantity: item.quantity,
        container: item.container,
        locked: item.locked,
      });
    }
    actionBuilder.updateSnapshot({ bag: true, items: rows });
  }

  function countContainers() {
    let total = 0;
    for (const item of items.values()) {
      if (item.container) total += 1;
    }
    return total;
  }

  function wouldCreateCycle(itemId, destContainerId) {
    if (itemId === destContainerId) return true;
    const seen = new Set();
    let cursor = destContainerId;
    while (cursor && !isRootId(cursor)) {
      if (cursor === itemId) return true;
      if (seen.has(cursor)) return true;
      seen.add(cursor);
      const node = items.get(cursor);
      if (!node) break;
      cursor = node.parentId;
    }
    return false;
  }

  function getDepth(itemId) {
    const seen = new Set();
    let depth = 0;
    let cursor = items.get(itemId)?.parentId ?? null;
    while (cursor && !isRootId(cursor) && depth < maxTreeDepth) {
      if (seen.has(cursor)) break;
      seen.add(cursor);
      depth += 1;
      cursor = items.get(cursor)?.parentId ?? null;
    }
    return depth;
  }

  function rootContainerOf(itemId) {
    const seen = new Set();
    let cursor = itemId;
    let depth = 0;
    while (cursor && depth <= maxTreeDepth) {
      if (isRootId(cursor)) return cursor;
      if (seen.has(cursor)) return null;
      seen.add(cursor);
      const node = items.get(cursor);
      if (!node) return null;
      cursor = node.parentId;
      depth += 1;
    }
    return null;
  }

  function upsertItem(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = normalizeId(raw.id);
    if (!id || isRootId(id)) return null;

    const existing = items.get(id);
    if (!existing && items.size >= maxItems) return null;

    const template = raw.template !== undefined
      ? sanitizeText(raw.template, INVENTORY_LIMITS.maxTemplateLength)
      : (existing?.template ?? '');

    const isContainer = raw.container !== undefined
      ? Boolean(raw.container)
      : (existing?.container ?? CONTAINER_TEMPLATE_HINT_RE.test(template));

    if (isContainer && (!existing || !existing.container) && countContainers() >= maxContainers) {
      return null;
    }

    const explicitSlot = raw.slot !== undefined
      ? (raw.slot === null ? null : normalizeSlot(raw.slot))
      : (existing?.slot ?? null);

    let parentId = existing?.parentId ?? inventoryId;
    if (raw.parentId !== undefined && raw.parentId !== null) {
      const candidate = normalizeId(raw.parentId);
      if (candidate) {
        if (wouldCreateCycle(id, candidate)) {
          cycleRejections += 1;
        } else {
          parentId = candidate;
        }
      }
    } else if (explicitSlot && PAPERDOLL_SLOT_SET.has(explicitSlot)) {
      parentId = 'worn';
    }

    const slot = parentId === 'worn' ? (explicitSlot ?? existing?.slot ?? null) : null;
    if (parentId === 'worn' && slot && PAPERDOLL_SLOT_SET.has(slot)) {
      for (const [otherId, other] of items) {
        if (otherId !== id && other.parentId === 'worn' && other.slot === slot) {
          other.parentId = inventoryId;
          other.slot = null;
        }
      }
    }
    const inferredSlots = template ? inferSlotsFromTemplate(template) : [];
    const slots = raw.slots !== undefined
      ? normalizeSlotsList(raw.slots, slot)
      : (existing?.slots?.length ? [...existing.slots] : normalizeSlotsList(inferredSlots, slot));

    const type = raw.type !== undefined
      ? sanitizeText(raw.type, 32).toLowerCase() || 'misc'
      : (existing?.type ?? (isContainer ? 'container' : inferTypeFromTemplate(template)));

    const name = raw.name !== undefined && sanitizeText(raw.name, INVENTORY_LIMITS.maxNameLength)
      ? sanitizeText(raw.name, INVENTORY_LIMITS.maxNameLength)
      : (existing?.name ?? inferNameFromTemplate(template, id));

    const volume = raw.volume !== undefined
      ? safeNonNegInt(raw.volume, existing?.volume ?? 1, INVENTORY_LIMITS.maxVolume)
      : (existing?.volume ?? 1);

    const weight = raw.weight !== undefined
      ? safeNonNegNumber(raw.weight, existing?.weight ?? volume, INVENTORY_LIMITS.maxWeight)
      : (existing?.weight ?? volume);

    const quantity = raw.quantity !== undefined
      ? safeNonNegInt(raw.quantity, existing?.quantity ?? 1, INVENTORY_LIMITS.maxQuantity)
      : (existing?.quantity ?? 1);

    const capacity = isContainer
      ? (raw.capacity !== undefined
        ? safeNonNegInt(raw.capacity, existing?.capacity ?? INVENTORY_LIMITS.defaultBackpackCapacity, INVENTORY_LIMITS.maxVolume)
        : (existing?.capacity ?? INVENTORY_LIMITS.defaultBackpackCapacity))
      : 0;

    const maxHitPoints = raw.maxHitPoints !== undefined
      ? safeNonNegInt(raw.maxHitPoints, existing?.maxHitPoints ?? 0, 1_000_000)
      : (existing?.maxHitPoints ?? 0);

    const damageTaken = raw.damageTaken !== undefined
      ? safeNonNegInt(raw.damageTaken, existing?.damageTaken ?? 0, 1_000_000)
      : (existing?.damageTaken ?? 0);

    const condition = raw.condition !== undefined
      ? safeNonNegInt(raw.condition, existing?.condition ?? 0, 1_000_000)
      : (existing?.condition ?? 0);

    const locked = raw.locked !== undefined ? Boolean(raw.locked) : (existing?.locked ?? false);
    const sourceTag = raw.sourceTag !== undefined
      ? sanitizeText(raw.sourceTag, 8)
      : (existing?.sourceTag ?? null);

    const entry = {
      id,
      name,
      template,
      type,
      parentId,
      slot,
      slots,
      container: isContainer,
      capacity,
      volume,
      weight,
      quantity,
      maxHitPoints,
      damageTaken,
      condition,
      locked,
      sourceTag,
    };

    items.set(id, entry);
    return entry;
  }

  function removeItem(id) {
    const key = normalizeId(id);
    if (!key || !items.has(key)) return false;
    const removed = items.get(key);
    const fallbackParent =
      removed.parentId &&
      removed.parentId !== key &&
      (isRootId(removed.parentId) || items.has(removed.parentId))
        ? removed.parentId
        : inventoryId;
    items.delete(key);
    openContainers.delete(key);
    if (selectedItemId === key) selectedItemId = null;
    // Re-parent direct children to the destroyed container's parent (fallback to inventoryId).
    for (const child of items.values()) {
      if (child.parentId === key) {
        child.parentId = fallbackParent;
        if (fallbackParent !== 'worn') {
          child.slot = null;
        }
      }
    }
    return true;
  }

  function buildChildrenIndex() {
    const childrenMap = new Map();
    for (const item of items.values()) {
      const parent = item.parentId;
      if (!childrenMap.has(parent)) childrenMap.set(parent, []);
      childrenMap.get(parent).push(item);
    }
    for (const list of childrenMap.values()) {
      list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
    }
    return childrenMap;
  }

  function computeSubtreeVolume(containerId, childrenMap, visited = new Set(), depth = 0) {
    if (visited.has(containerId) || depth > maxTreeDepth) return 0;
    visited.add(containerId);
    let total = 0;
    const children = childrenMap.get(containerId) ?? [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      total += child.volume;
      if (child.container) {
        total += computeSubtreeVolume(child.id, childrenMap, visited, depth + 1);
      }
    }
    visited.delete(containerId);
    return total;
  }

  function computeSubtreeWeight(rootId, childrenMap, visited = new Set(), depth = 0) {
    if (visited.has(rootId) || depth > maxTreeDepth) return 0;
    visited.add(rootId);
    let total = 0;
    const children = childrenMap.get(rootId) ?? [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      total += child.weight;
      if (child.container) {
        total += computeSubtreeWeight(child.id, childrenMap, visited, depth + 1);
      }
    }
    visited.delete(rootId);
    return total;
  }

  function projectItem(item) {
    return Object.freeze({
      id: item.id,
      name: item.name,
      template: item.template,
      type: item.type,
      parentId: item.parentId,
      rootContainerId: rootContainerOf(item.id),
      slot: item.slot,
      slots: Object.freeze([...item.slots]),
      container: item.container,
      capacity: item.capacity,
      volume: item.volume,
      weight: item.weight,
      quantity: item.quantity,
      maxHitPoints: item.maxHitPoints,
      damageTaken: item.damageTaken,
      condition: item.condition,
      locked: item.locked,
      open: item.container ? openContainers.has(item.id) : false,
      depth: getDepth(item.id),
      sourceTag: item.sourceTag,
    });
  }

  function matchesFilter(item) {
    if (filter.equippedOnly && item.parentId !== 'worn') return false;
    if (filter.type && item.type !== filter.type) return false;
    if (filter.containerId && item.parentId !== filter.containerId) return false;
    if (filter.query) {
      const q = filter.query.toLowerCase();
      const hay = `${item.name} ${item.id} ${item.template} ${item.type} ${item.slot ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function buildTreeNode(id, name, capacity, childrenMap, visited = new Set(), depth = 0) {
    const used = computeSubtreeVolume(id, childrenMap);
    const meter = makeMeter(used, capacity);
    const directChildren = childrenMap.get(id) ?? [];
    const childContainers = [];
    const childItems = [];

    if (!visited.has(id) && depth < maxTreeDepth) {
      visited.add(id);
      for (let i = 0; i < directChildren.length; i += 1) {
        const child = directChildren[i];
        if (child.container) {
          childContainers.push(
            buildTreeNode(child.id, child.name, child.capacity, childrenMap, visited, depth + 1),
          );
        } else {
          childItems.push(projectItem(child));
        }
      }
      visited.delete(id);
    }

    return Object.freeze({
      id,
      name,
      depth,
      open: openContainers.has(id) || isRootId(id),
      capacity: meter,
      itemCount: directChildren.length,
      containers: Object.freeze(childContainers),
      items: Object.freeze(childItems),
    });
  }

  function getSnapshot() {
    const childrenMap = buildChildrenIndex();

    const allProjected = [];
    const filteredProjected = [];
    const inventoryItems = [];
    const bankItems = [];
    const datapadItems = [];
    const containerSummaries = [];
    const equipmentMap = {};
    for (const slot of PAPERDOLL_SLOTS) equipmentMap[slot] = null;

    let equippedCount = 0;
    for (const item of items.values()) {
      const proj = projectItem(item);
      allProjected.push(proj);
      if (matchesFilter(item)) filteredProjected.push(proj);

      if (proj.rootContainerId === bankId) bankItems.push(proj);
      else if (proj.rootContainerId === datapadId) datapadItems.push(proj);
      else if (proj.rootContainerId === inventoryId) inventoryItems.push(proj);

      if (item.parentId === 'worn' && item.slot && PAPERDOLL_SLOT_SET.has(item.slot)) {
        equipmentMap[item.slot] = proj;
        equippedCount += 1;
      }

      if (item.container) {
        const used = computeSubtreeVolume(item.id, childrenMap);
        const meter = makeMeter(used, item.capacity);
        const directCount = (childrenMap.get(item.id) ?? []).length;
        containerSummaries.push(Object.freeze({
          id: item.id,
          name: item.name,
          parentId: item.parentId,
          depth: proj.depth,
          open: openContainers.has(item.id),
          itemCount: directCount,
          usedVolume: meter.used,
          capacity: meter.max,
          ratio: meter.ratio,
          percent: meter.percent,
          overfilled: meter.overfilled,
        }));
      }
    }

    const invUsed = computeSubtreeVolume(inventoryId, childrenMap);
    const bankUsed = computeSubtreeVolume(bankId, childrenMap);
    const datapadUsed = computeSubtreeVolume(datapadId, childrenMap);
    const invWeight = computeSubtreeWeight(inventoryId, childrenMap);
    const equippedWeight = computeSubtreeWeight('worn', childrenMap);

    const inventoryMeter = makeMeter(invUsed, inventoryCapacity);
    const bankMeter = makeMeter(bankUsed, bankCapacity);
    const datapadMeter = makeMeter(datapadUsed, datapadCapacity);
    const encumbrance = computeEncumbrance(invWeight + equippedWeight, equippedWeight, maxCarryWeight);

    const containerTree = Object.freeze([
      buildTreeNode(inventoryId, 'Inventory', inventoryCapacity, childrenMap),
      buildTreeNode(bankId, 'Bank', bankCapacity, childrenMap),
      buildTreeNode(datapadId, 'Datapad', datapadCapacity, childrenMap),
    ]);

    const selectedItem = selectedItemId && items.has(selectedItemId)
      ? projectItem(items.get(selectedItemId))
      : null;

    return Object.freeze({
      selfId,
      inventoryId,
      bankId,
      datapadId,
      tab: activeTab,
      cashBalance,
      bankBalance,
      items: Object.freeze(allProjected),
      filteredItems: Object.freeze(filteredProjected),
      inventoryItems: Object.freeze(inventoryItems),
      bankItems: Object.freeze(bankItems),
      datapadItems: Object.freeze(datapadItems),
      containers: Object.freeze(containerSummaries),
      openContainerIds: Object.freeze([...openContainers]),
      containerTree,
      equipment: Object.freeze(equipmentMap),
      equippedCount,
      selectedItemId,
      selectedItem,
      filter: Object.freeze({ ...filter }),
      capacity: Object.freeze({
        inventory: inventoryMeter,
        bank: bankMeter,
        datapad: datapadMeter,
      }),
      encumbrance,
      stats: Object.freeze({
        totalItems: items.size,
        totalContainers: containerSummaries.length,
        openContainers: openContainers.size,
        cycleRejections,
        eventsApplied,
        lastEvent,
      }),
      pendingAction,
    });
  }

  function notify() {
    const snap = getSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
    return snap;
  }

  function openContainerInternal(rawId) {
    const id = normalizeId(rawId);
    if (!id) return failResult('invalid_container_id', 'Invalid container ID.');
    if (!isRootId(id)) {
      const node = items.get(id);
      if (!node || !node.container) {
        // Still record open request from server if packet-driven; guard count.
        if (openContainers.size >= maxOpenContainers && !openContainers.has(id)) {
          return failResult('open_limit_reached', 'Maximum open containers reached.');
        }
      }
    }
    if (openContainers.size >= maxOpenContainers && !openContainers.has(id)) {
      return failResult('open_limit_reached', 'Maximum open containers reached.');
    }
    const alreadyOpen = openContainers.has(id);
    openContainers.add(id);

    let packet = null;
    if (NUMERIC_ID_RE.test(id) && id !== '0') {
      try {
        packet = encodeClientOpenContainerMessage(id, '');
      } catch {
        packet = null;
      }
    }
    return Object.freeze({ ok: true, containerId: id, alreadyOpen, packet });
  }

  function closeContainerInternal(rawId) {
    if (rawId === undefined || rawId === null) {
      const count = openContainers.size;
      openContainers.clear();
      return Object.freeze({ ok: true, closedAll: true, closedCount: count });
    }
    const id = normalizeId(rawId);
    if (!id) return failResult('invalid_container_id', 'Invalid container ID.');
    const wasOpen = openContainers.delete(id);
    return Object.freeze({ ok: true, containerId: id, wasOpen });
  }

  function applyMessageInternal(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      return { ok: false, changed: false, event: 'ignored' };
    }

    switch (msg.type) {
      case 'ClientOpenContainerMessage': {
        const res = openContainerInternal(msg.containerId);
        if (!res.ok) return { ok: false, changed: false, event: 'open_rejected', code: res.code };
        eventsApplied += 1;
        lastEvent = 'ClientOpenContainerMessage';
        return { ok: true, changed: true, event: 'ClientOpenContainerMessage', containerId: res.containerId };
      }

      case 'CloseContainerMessage': {
        const res = closeContainerInternal(msg.containerId);
        if (!res.ok) return { ok: false, changed: false, event: 'close_rejected', code: res.code };
        eventsApplied += 1;
        lastEvent = 'CloseContainerMessage';
        return { ok: true, changed: true, event: 'CloseContainerMessage' };
      }

      case 'UpdateContainmentMessage': {
        const netId = normalizeId(msg.networkId);
        const destId = normalizeId(msg.containerId);
        if (!netId || destId === null) {
          return { ok: false, changed: false, event: 'invalid_containment' };
        }
        if (destId === '0') {
          const removed = removeItem(netId);
          eventsApplied += 1;
          lastEvent = 'UpdateContainmentMessage';
          return { ok: true, changed: removed, event: 'UpdateContainmentMessage', removed };
        }
        if (wouldCreateCycle(netId, destId)) {
          cycleRejections += 1;
          eventsApplied += 1;
          lastEvent = 'UpdateContainmentMessage:cycle_rejected';
          return { ok: false, changed: false, event: 'cycle_rejected', code: 'circular_move' };
        }
        const arrangement = typeof msg.slotArrangement === 'number' && Number.isInteger(msg.slotArrangement)
          ? msg.slotArrangement
          : -1;
        const explicitSlot = normalizeSlot(msg.slot);
        const mappedSlot = explicitSlot ?? (destId === 'worn' ? normalizeSlot(ARRANGEMENT_TO_SLOT[arrangement]) : null);
        const existing = items.get(netId);
        const nextParent = mappedSlot ? 'worn' : destId;
        if (!isRootId(nextParent) && !items.has(nextParent)) {
          eventsApplied += 1;
          lastEvent = 'UpdateContainmentMessage:unknown_container';
          return { ok: false, changed: false, event: 'unknown_container', containerId: nextParent };
        }
        const nextSlot = nextParent === 'worn' ? (mappedSlot ?? existing?.slot ?? null) : null;

        upsertItem({
          id: netId,
          parentId: nextParent,
          slot: nextSlot,
        });
        eventsApplied += 1;
        lastEvent = 'UpdateContainmentMessage';
        return { ok: true, changed: true, event: 'UpdateContainmentMessage', networkId: netId, containerId: nextParent };
      }

      case 'SceneCreateObjectByName': {
        const netId = normalizeId(msg.networkId);
        if (!netId) return { ok: false, changed: false, event: 'invalid_create' };
        const template = sanitizeText(msg.templateName ?? '', INVENTORY_LIMITS.maxTemplateLength);
        const container = CONTAINER_TEMPLATE_HINT_RE.test(template);
        upsertItem({
          id: netId,
          template,
          container,
          type: container ? 'container' : inferTypeFromTemplate(template),
          slots: inferSlotsFromTemplate(template),
        });
        eventsApplied += 1;
        lastEvent = 'SceneCreateObjectByName';
        return { ok: true, changed: true, event: 'SceneCreateObjectByName', networkId: netId };
      }

      case 'SceneCreateObjectByCrc': {
        const netId = normalizeId(msg.networkId);
        if (!netId) return { ok: false, changed: false, event: 'invalid_create' };
        const crcHex = typeof msg.templateCrc === 'number' && Number.isFinite(msg.templateCrc)
          ? `crc:0x${(msg.templateCrc >>> 0).toString(16)}`
          : '';
        upsertItem({
          id: netId,
          name: items.get(netId)?.name ?? (crcHex ? `Object ${crcHex}` : `Object ${netId}`),
        });
        eventsApplied += 1;
        lastEvent = 'SceneCreateObjectByCrc';
        return { ok: true, changed: true, event: 'SceneCreateObjectByCrc', networkId: netId };
      }

      case 'SceneDestroyObject': {
        const removed = removeItem(msg.networkId);
        eventsApplied += 1;
        lastEvent = 'SceneDestroyObject';
        return { ok: true, changed: removed, event: 'SceneDestroyObject' };
      }

      case 'BaselinesMessage':
      case 'DeltasMessage': {
        if (msg.supported === false) {
          return { ok: false, changed: false, event: 'unsupported_object' };
        }
        const targetId = normalizeId(msg.target);
        if (!targetId) return { ok: false, changed: false, event: 'invalid_target' };
        accumulator.apply(msg);
        const accObj = accumulator.getObject(targetId);
        const fields = (accObj && accObj.fields && typeof accObj.fields === 'object')
          ? accObj.fields
          : (msg.fields && typeof msg.fields === 'object' ? msg.fields : {});

        const tag = msg.tagName ?? accObj?.tagName ?? null;
        if (tag === 'CREO' || msg.wireTag === OBJECT_TAGS.CREO) {
          if (typeof fields.cashBalance === 'number' && Number.isFinite(fields.cashBalance)) {
            cashBalance = safeNonNegInt(fields.cashBalance, cashBalance, 2_000_000_000);
          }
          if (typeof fields.bankBalance === 'number' && Number.isFinite(fields.bankBalance)) {
            bankBalance = safeNonNegInt(fields.bankBalance, bankBalance, 2_000_000_000);
          }
          const wearables = fields.wearableData?.values;
          if (Array.isArray(wearables)) {
            for (let i = 0; i < wearables.length; i += 1) {
              const entry = wearables[i];
              if (!entry || typeof entry !== 'object') continue;
              const wId = normalizeId(entry.networkId);
              if (!wId || wId === '0') continue;
              const appearance = sanitizeText(entry.appearanceString ?? '', INVENTORY_LIMITS.maxTemplateLength);
              const inferredSlots = inferSlotsFromTemplate(appearance);
              const slot = entry.isWeapon
                ? 'weapon'
                : (inferredSlots[0] ?? ARRANGEMENT_TO_SLOT[entry.arrangement] ?? 'utility');
              const normalizedSlot = normalizeSlot(slot) ?? 'utility';
              upsertItem({
                id: wId,
                template: appearance,
                parentId: 'worn',
                slot: normalizedSlot,
                slots: [normalizedSlot],
                sourceTag: 'CREO',
              });
            }
          }
          eventsApplied += 1;
          lastEvent = `${msg.type}:CREO`;
          return { ok: true, changed: true, event: lastEvent, target: targetId };
        }

        if (tag === 'TANO' || tag === 'WEAO' || msg.wireTag === OBJECT_TAGS.TANO || msg.wireTag === OBJECT_TAGS.WEAO) {
          const update = {
            id: targetId,
            sourceTag: tag ?? 'TANO',
          };
          const name = extractBaselinesName(fields);
          if (name) update.name = name;
          if (typeof fields.volume === 'number' && Number.isFinite(fields.volume)) {
            update.volume = safeNonNegInt(fields.volume, 1, INVENTORY_LIMITS.maxVolume);
          }
          if (typeof fields.count === 'number' && Number.isFinite(fields.count)) {
            update.quantity = safeNonNegInt(fields.count, 1, INVENTORY_LIMITS.maxQuantity);
          }
          if (typeof fields.condition === 'number' && Number.isFinite(fields.condition)) {
            update.condition = safeNonNegInt(fields.condition, 0, 1_000_000);
          }
          if (typeof fields.damageTaken === 'number' && Number.isFinite(fields.damageTaken)) {
            update.damageTaken = safeNonNegInt(fields.damageTaken, 0, 1_000_000);
          }
          if (typeof fields.maxHitPoints === 'number' && Number.isFinite(fields.maxHitPoints)) {
            update.maxHitPoints = safeNonNegInt(fields.maxHitPoints, 0, 1_000_000);
          }
          upsertItem(update);
          eventsApplied += 1;
          lastEvent = `${msg.type}:${tag ?? 'TANO'}`;
          return { ok: true, changed: true, event: lastEvent, target: targetId };
        }

        eventsApplied += 1;
        lastEvent = `${msg.type}:${tag ?? 'OTHER'}`;
        return { ok: true, changed: false, event: lastEvent, target: targetId };
      }

      case 'ObjControllerMessage': {
        const code = msg.code;
        if (code === CM_CODES.CM_uiInventoryClose) {
          const targetId = normalizeId(msg.target);
          if (targetId && targetId !== '0' && targetId !== selfId) {
            closeContainerInternal(targetId);
          } else {
            closeContainerInternal(null);
          }
          eventsApplied += 1;
          lastEvent = 'CM_uiInventoryClose';
          return { ok: true, changed: true, event: 'CM_uiInventoryClose' };
        }
        if (code === CM_CODES.CM_transferItem) {
          const payload = msg.payload;
          if (payload && typeof payload === 'object') {
            const itemId = normalizeId(payload.itemId ?? msg.target);
            const destId = normalizeId(payload.targetContainer ?? payload.containerId);
            if (itemId && destId && !wouldCreateCycle(itemId, destId)) {
              upsertItem({ id: itemId, parentId: destId, slot: null });
            }
          }
          eventsApplied += 1;
          lastEvent = 'CM_transferItem';
          return { ok: true, changed: true, event: 'CM_transferItem' };
        }
        if (code === CM_CODES.CM_aiUnEquipWeapons) {
          for (const item of items.values()) {
            if (item.parentId === 'worn' && item.slot === 'weapon') {
              item.parentId = inventoryId;
              item.slot = null;
            }
          }
          eventsApplied += 1;
          lastEvent = 'CM_aiUnEquipWeapons';
          return { ok: true, changed: true, event: 'CM_aiUnEquipWeapons' };
        }
        eventsApplied += 1;
        lastEvent = `ObjControllerMessage:${code}`;
        return { ok: true, changed: false, event: lastEvent };
      }

      default:
        return { ok: false, changed: false, event: 'ignored' };
    }
  }

  function applyPacket(bytes) {
    if (!isValidBytes(bytes) || bytes.byteLength < 6) {
      return Object.freeze({ ok: false, changed: false, event: 'invalid_packet' });
    }

    let decoded = null;
    try {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const cmd = view.getUint32(2, true);

      if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
        const ctrl = decodeObjControllerHeader(bytes);
        if (!ctrl) {
          return Object.freeze({ ok: false, changed: false, event: 'invalid_packet' });
        }
        let payload = null;
        try {
          payload = parseParityControllerPayload(ctrl.code, ctrl.payloadBytes) ?? null;
        } catch {
          payload = null;
        }
        decoded = {
          type: 'ObjControllerMessage',
          flags: ctrl.flags,
          code: ctrl.code,
          target: ctrl.target,
          value: ctrl.value,
          payload,
        };
      } else {
        decoded = parseParityObjectMessage(bytes);
        if (!decoded) {
          try {
            decoded = parseClientOpenContainerMessage(bytes);
          } catch (err) {
            if (!(err instanceof LoginError)) throw err;
            decoded = null;
          }
        }
        if (!decoded) {
          decoded = parseParityMessage(bytes);
        }
      }
    } catch {
      return Object.freeze({ ok: false, changed: false, event: 'malformed_packet' });
    }

    if (!decoded) {
      return Object.freeze({ ok: false, changed: false, event: 'unknown_opcode' });
    }

    const res = applyMessageInternal(decoded);
    if (res.changed) notify();
    return Object.freeze(res);
  }

  function applyMessage(msg) {
    const res = applyMessageInternal(msg);
    if (res.changed) notify();
    return Object.freeze(res);
  }

  function openContainer(id) {
    const res = openContainerInternal(id);
    if (res.ok) notify();
    return res;
  }

  function closeContainer(id) {
    const res = closeContainerInternal(id);
    if (res.ok) notify();
    return res;
  }

  function selectItem(id) {
    if (id === null || id === undefined || id === '') {
      selectedItemId = null;
      notify();
      return Object.freeze({ ok: true, selectedItemId: null });
    }
    const key = normalizeId(id);
    if (!key || !items.has(key)) {
      return failResult('unknown_item', 'Item not found in inventory.');
    }
    selectedItemId = key;
    notify();
    return Object.freeze({ ok: true, selectedItemId: key });
  }

  function setFilter(nextFilter) {
    if (typeof nextFilter === 'string') {
      filter = {
        ...filter,
        query: sanitizeText(nextFilter, INVENTORY_LIMITS.maxFilterLength),
      };
      notify();
      return Object.freeze({ ...filter });
    }
    if (!nextFilter || typeof nextFilter !== 'object' || Array.isArray(nextFilter)) {
      return Object.freeze({ ...filter });
    }
    const updated = { ...filter };
    if (Object.hasOwn(nextFilter, 'query')) {
      updated.query = nextFilter.query === null || nextFilter.query === undefined
        ? ''
        : sanitizeText(nextFilter.query, INVENTORY_LIMITS.maxFilterLength);
    }
    if (Object.hasOwn(nextFilter, 'type')) {
      const t = sanitizeText(nextFilter.type ?? '', 32).toLowerCase();
      updated.type = FORBIDDEN_KEYS.has(t) ? '' : t;
    }
    if (Object.hasOwn(nextFilter, 'containerId')) {
      updated.containerId = nextFilter.containerId ? (normalizeId(nextFilter.containerId) ?? '') : '';
    }
    if (Object.hasOwn(nextFilter, 'equippedOnly')) {
      updated.equippedOnly = Boolean(nextFilter.equippedOnly);
    }
    if (Object.hasOwn(nextFilter, 'tab')) {
      const nextTab = sanitizeText(nextFilter.tab ?? '', 32).toLowerCase();
      if (TAB_SET.has(nextTab)) activeTab = nextTab;
    }
    filter = updated;
    notify();
    return Object.freeze({ ...filter });
  }

  function buildMoveItem(itemId, destContainerId, slot) {
    const id = normalizeId(itemId);
    const dest = normalizeId(destContainerId);
    if (!id) return failResult('invalid_key', 'Item ID is invalid.');
    if (!dest) return failResult('invalid_container_key', 'Destination container ID is invalid.');
    if (slot !== undefined && slot !== null && slot !== '') {
      const cleanSlot = normalizeSlot(slot);
      if (!cleanSlot) return failResult('invalid_slot', 'Target slot is invalid.');
      if (dest === 'worn') {
        return buildEquipItem(id, cleanSlot);
      }
    }

    if (wouldCreateCycle(id, dest)) {
      cycleRejections += 1;
      return failResult('circular_move', 'Cannot move a container into itself or its descendant.');
    }

    syncActionBuilder();
    const builderDest = mapParentForBuilder(dest);
    const res = actionBuilder.buildMove(id, builderDest);
    if (!res.ok) return res;

    const command = {
      ...res.command,
      itemId: id,
      destContainerId: mapParentFromBuilder(res.command.targetContainerKey),
      slot: slot ? normalizeSlot(slot) : null,
    };
    const wrapped = Object.freeze({ ok: true, command: Object.freeze(command) });
    pendingAction = wrapped.command;
    notify();
    return wrapped;
  }

  function buildEquipItem(itemId, slot) {
    const id = normalizeId(itemId);
    if (!id) return failResult('invalid_key', 'Item ID is invalid.');
    let targetSlot = slot;
    if (targetSlot !== undefined && targetSlot !== null) {
      const clean = normalizeSlot(targetSlot);
      if (!clean) return failResult('invalid_slot', 'Equipment slot name is invalid.');
      targetSlot = clean;
    }

    syncActionBuilder();
    const res = actionBuilder.buildEquip(id, targetSlot);
    if (!res.ok) return res;

    const command = Object.freeze({
      ...res.command,
      itemId: id,
    });
    const wrapped = Object.freeze({ ok: true, command });
    pendingAction = command;
    notify();
    return wrapped;
  }

  function buildUnequipItem(itemId) {
    const id = normalizeId(itemId);
    if (!id) return failResult('invalid_key', 'Item ID is invalid.');

    syncActionBuilder();
    const res = actionBuilder.buildUnequip(id, 'bag');
    if (!res.ok) return res;

    const command = Object.freeze({
      ...res.command,
      itemId: id,
      destContainerId: inventoryId,
    });
    const wrapped = Object.freeze({ ok: true, command });
    pendingAction = command;
    notify();
    return wrapped;
  }

  function buildDropItem(itemId, dropOpts = {}) {
    const id = normalizeId(itemId);
    if (!id) return failResult('invalid_key', 'Item ID is invalid.');
    const confirmed = dropOpts && typeof dropOpts === 'object' && dropOpts.confirmed === false ? false : true;
    const quantity = dropOpts && typeof dropOpts === 'object' ? dropOpts.quantity : undefined;

    syncActionBuilder();
    const res = actionBuilder.buildDrop(id, { confirmed, quantity });
    if (!res.ok) return res;

    const command = Object.freeze({
      ...res.command,
      itemId: id,
    });
    const wrapped = Object.freeze({ ok: true, command });
    pendingAction = command;
    notify();
    return wrapped;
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
    items.clear();
    openContainers.clear();
    selectedItemId = null;
    cashBalance = 0;
    bankBalance = 0;
    cycleRejections = 0;
    eventsApplied = 0;
    lastEvent = null;
    pendingAction = null;
    activeTab = TAB_SET.has(options.initialTab) ? options.initialTab : 'inventory';
    filter = { query: '', type: '', containerId: '', equippedOnly: false };
    for (const id of accumulator.listObjectIds()) {
      accumulator.removeObject(id);
    }
    syncActionBuilder();
    notify();
  }

  // Seed optional initial items cleanly.
  if (Array.isArray(options.items)) {
    for (let i = 0; i < options.items.length; i += 1) {
      if (!Object.hasOwn(options.items, i)) continue;
      upsertItem(options.items[i]);
    }
  }
  if (Array.isArray(options.openContainers)) {
    for (let i = 0; i < options.openContainers.length; i += 1) {
      if (!Object.hasOwn(options.openContainers, i)) continue;
      openContainerInternal(options.openContainers[i]);
    }
  }
  if (typeof options.cashBalance === 'number' && Number.isFinite(options.cashBalance)) {
    cashBalance = safeNonNegInt(options.cashBalance, 0, 2_000_000_000);
  }
  if (typeof options.bankBalance === 'number' && Number.isFinite(options.bankBalance)) {
    bankBalance = safeNonNegInt(options.bankBalance, 0, 2_000_000_000);
  }
  syncActionBuilder();

  return Object.freeze({
    applyPacket,
    applyMessage,
    openContainer,
    closeContainer,
    selectItem,
    setFilter,
    buildMoveItem,
    buildEquipItem,
    buildUnequipItem,
    buildDropItem,
    getSnapshot,
    subscribe,
    reset,
  });
}

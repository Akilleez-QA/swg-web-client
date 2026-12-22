// Pure, bounded, security-hardened live Radial Context Menu & Object Actions runtime.
// Reuses existing SWG parity codecs and models:
//   - radial-examine-models.js (RADIAL_MENU_TYPES, RADIAL_MENU_TYPE_NAMES, RADIAL_MENU_FLAGS, RadialMenuTree, escapeHtml)
//   - controller-messages.js (CM_CODES, CM_FLAGS, OBJECT_MENU_FLAGS, OBJ_CONTROLLER_MESSAGE_OPCODE, encode/decodeObjectMenuRequest, encodeObjControllerMessage)
//   - controller-wave7.js (CM_objectMenuDirty)
//   - core-world-messages.js (encodeObjectMenuSelectMessage, parseObjectMenuSelectMessage)
//   - index.js (parseParityMessage, parseParityControllerPayload)
//
// Pure ESM runtime: browser/Node-safe, zero host paths, deterministic.

import { opcode, Reader } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
} from './index.js';
import {
  CM_CODES,
  CM_FLAGS,
  OBJECT_MENU_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  decodeObjectMenuRequest,
  encodeObjectMenuRequest,
  encodeObjControllerMessage,
} from './controller-messages.js';
import {
  CONTROLLER_WAVE7_CODES,
} from './controller-wave7.js';
import {
  encodeObjectMenuSelectMessage,
} from './core-world-messages.js';
import {
  RADIAL_MENU_FLAGS,
  RADIAL_MENU_TYPES,
  RADIAL_MENU_TYPE_NAMES,
  RadialMenuTree,
  escapeHtml,
} from './radial-examine-models.js';

export const RADIAL_CONTEXT_LIMITS = Object.freeze({
  DEFAULT_MAX_DEPTH: 4,
  MAX_DEPTH_CAP: 12,
  DEFAULT_MAX_ENTRIES: 64,
  MAX_ENTRIES_CAP: 255,
  DEFAULT_MAX_HISTORY: 32,
  MAX_HISTORY_CAP: 128,
  DEFAULT_VIEWPORT_WIDTH: 1280,
  DEFAULT_VIEWPORT_HEIGHT: 720,
  DEFAULT_EDGE_PADDING: 16,
  DEFAULT_MENU_RADIUS: 96,
  DEFAULT_MAX_RANGE: 6,
  MAX_LABEL_LENGTH: 128,
  OBJ_CONTROLLER_HEADER_BYTES: 26,
  MAX_SUBSCRIBERS: 64,
});

export const RADIAL_KEY_BINDINGS = Object.freeze({
  next: 'ArrowRight',
  prev: 'ArrowLeft',
  altNext: 'ArrowDown',
  altPrev: 'ArrowUp',
  enter: 'Enter',
  back: 'Backspace',
  close: 'Escape',
  home: 'Home',
  end: 'End',
});

const CM_OBJECT_MENU_REQUEST = CM_CODES.CM_objectMenuRequest; // 326
const CM_OBJECT_MENU_RESPONSE = CM_CODES.CM_objectMenuResponse; // 327
const CM_OBJECT_MENU_DIRTY = CONTROLLER_WAVE7_CODES.CM_objectMenuDirty; // 555
const OPCODE_OBJECT_MENU_SELECT = opcode('ObjectMenuSelectMessage::MESSAGE_TYPE');

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const NON_ZERO_DECIMAL_RE = /^-?\d{1,20}$/;
const ALL_ZERO_DECIMAL_RE = /^-?0+$/;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwnSafe(obj, key) {
  if (FORBIDDEN_KEYS.has(key)) return false;
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function hasForbiddenOwnKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (FORBIDDEN_KEYS.has(keys[i])) return true;
  }
  return false;
}

function asSafeOptions(opts) {
  if (!isPlainObject(opts)) return {};
  const clean = Object.create(null);
  const keys = Object.keys(opts);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key)) continue;
    clean[key] = opts[key];
  }
  return clean;
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  if (floored < min) return min;
  if (floored > max) return max;
  return floored;
}

function clampFinite(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function normalizeObjectId(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!NON_ZERO_DECIMAL_RE.test(trimmed) || ALL_ZERO_DECIMAL_RE.test(trimmed)) return null;
    return trimmed;
  }
  if (typeof value === 'bigint') {
    return value !== 0n ? value.toString() : null;
  }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value !== 0 ? String(value) : null;
  }
  return null;
}

function sanitizeLabel(value, maxLen = RADIAL_CONTEXT_LIMITS.MAX_LABEL_LENGTH) {
  if (typeof value !== 'string') return '';
  const well = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  return well
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeCategory(value) {
  if (typeof value !== 'string') return '';
  return sanitizeLabel(value, 64);
}

function isDetachedByteView(input) {
  if (!(input instanceof Uint8Array)) return true;
  try {
    return Boolean(input.buffer && input.buffer.detached);
  } catch {
    return true;
  }
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function resolveOrigin(rawSource, type, flags, defaultSource) {
  if (rawSource === 'server' || rawSource === 'client') return rawSource;
  if (type >= RADIAL_MENU_TYPES.CLIENT_MENU_LAST) return 'server';
  if ((flags & RADIAL_MENU_FLAGS.F_serverNotify) !== 0) return 'server';
  if (defaultSource === 'server') return 'server';
  return 'client';
}

function defaultLabelForType(type) {
  if (Object.hasOwn(RADIAL_MENU_TYPE_NAMES, type)) {
    const raw = RADIAL_MENU_TYPE_NAMES[type];
    return raw
      .replace(/^(?:ITEM|COMBAT|GROUP|CONVERSE|CRAFT|SERVER|MISSION|VEHICLE|SHIP|VOICE|TERMINAL|CREATURE|EXAMINE|TRADE)_/, '')
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return `Action ${type}`;
}

function roundAngle(deg) {
  return Math.round(deg * 100) / 100;
}

export function createRadialContextRuntime(opts = {}) {
  const options = asSafeOptions(opts);

  const requestorId = normalizeObjectId(options.selfId ?? options.requestorId) ?? '1';
  const maxDepth = clampInt(
    options.maxDepth,
    RADIAL_CONTEXT_LIMITS.DEFAULT_MAX_DEPTH,
    1,
    RADIAL_CONTEXT_LIMITS.MAX_DEPTH_CAP,
  );
  const maxEntries = clampInt(
    options.maxEntries,
    RADIAL_CONTEXT_LIMITS.DEFAULT_MAX_ENTRIES,
    1,
    RADIAL_CONTEXT_LIMITS.MAX_ENTRIES_CAP,
  );
  const maxHistory = clampInt(
    options.maxHistory,
    RADIAL_CONTEXT_LIMITS.DEFAULT_MAX_HISTORY,
    1,
    RADIAL_CONTEXT_LIMITS.MAX_HISTORY_CAP,
  );
  const viewportWidth = clampFinite(
    options.viewportWidth,
    RADIAL_CONTEXT_LIMITS.DEFAULT_VIEWPORT_WIDTH,
    64,
    16384,
  );
  const viewportHeight = clampFinite(
    options.viewportHeight,
    RADIAL_CONTEXT_LIMITS.DEFAULT_VIEWPORT_HEIGHT,
    64,
    16384,
  );
  const edgePadding = clampFinite(
    options.edgePadding,
    RADIAL_CONTEXT_LIMITS.DEFAULT_EDGE_PADDING,
    0,
    Math.min(viewportWidth, viewportHeight) / 4,
  );
  const menuRadius = clampFinite(
    options.menuRadius,
    RADIAL_CONTEXT_LIMITS.DEFAULT_MENU_RADIUS,
    0,
    Math.min(viewportWidth, viewportHeight) / 2,
  );
  const defaultMaxRange = clampFinite(
    options.maxRange,
    RADIAL_CONTEXT_LIMITS.DEFAULT_MAX_RANGE,
    0,
    1024,
  );
  const defaultTargetCategory = sanitizeCategory(options.targetCategory ?? '');
  const defaultOwned = Boolean(options.owned);
  const defaultRange = clampFinite(options.range, 0, 0, 10000);
  const closeOnTrigger = options.closeOnTrigger !== false;
  const initialSequence = clampInt(options.initialSequence, 0, 0, 255);

  const listeners = new Set();

  let open = false;
  let dirty = false;
  let objectId = null;
  let targetCategory = defaultTargetCategory;
  let owned = defaultOwned;
  let range = defaultRange;
  let sequence = initialSequence;
  let pendingSequence = null;
  let lastServerSequence = null;
  let anchor = buildAnchor(viewportWidth / 2, viewportHeight / 2);
  let nodeById = new Map();
  let childrenByParent = new Map();
  let orderedItems = [];
  let rejectedReasons = [];
  let itemsBySource = { server: 0, client: 0 };
  let stack = [{ menuId: 0, label: 'Root', depth: 0 }];
  let focusedIndex = -1;
  let lastTriggered = null;
  let lastSelection = null;
  let history = [];
  let lastEvent = 'init';
  let stats = {
    packetsApplied: 0,
    packetsRejected: 0,
    messagesApplied: 0,
    messagesRejected: 0,
    requestsBuilt: 0,
    selectsBuilt: 0,
    itemsTriggered: 0,
    dirtyCount: 0,
  };

  function buildAnchor(rawAnchorX, rawAnchorY) {
    const validX = typeof rawAnchorX === 'number' && Number.isFinite(rawAnchorX);
    const validY = typeof rawAnchorY === 'number' && Number.isFinite(rawAnchorY);
    const fallbackX = viewportWidth / 2;
    const fallbackY = viewportHeight / 2;
    const inputX = validX ? rawAnchorX : fallbackX;
    const inputY = validY ? rawAnchorY : fallbackY;

    const minX = Math.min(viewportWidth / 2, menuRadius + edgePadding);
    const maxX = Math.max(minX, viewportWidth - menuRadius - edgePadding);
    const minY = Math.min(viewportHeight / 2, menuRadius + edgePadding);
    const maxY = Math.max(minY, viewportHeight - menuRadius - edgePadding);

    const x = Math.max(minX, Math.min(maxX, inputX));
    const y = Math.max(minY, Math.min(maxY, inputY));
    const clamped = !validX || !validY || x !== inputX || y !== inputY;

    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      rawX: validX ? rawAnchorX : null,
      rawY: validY ? rawAnchorY : null,
      clamped,
      viewportWidth,
      viewportHeight,
      edgePadding,
      menuRadius,
    };
  }

  function resolveAnchor(inputAnchor) {
    if (inputAnchor === undefined || inputAnchor === null) {
      return buildAnchor(viewportWidth / 2, viewportHeight / 2);
    }
    if (!isPlainObject(inputAnchor)) {
      return buildAnchor(NaN, NaN);
    }
    const rawX = hasOwnSafe(inputAnchor, 'x') ? inputAnchor.x : NaN;
    const rawY = hasOwnSafe(inputAnchor, 'y') ? inputAnchor.y : NaN;
    return buildAnchor(rawX, rawY);
  }

  function nextSequence() {
    sequence = (sequence + 1) & 0xff;
    return sequence;
  }

  function pushHistory(record) {
    history.push(record);
    if (history.length > maxHistory) {
      history = history.slice(history.length - maxHistory);
    }
  }

  function resetTreeState() {
    nodeById = new Map();
    childrenByParent = new Map();
    orderedItems = [];
    rejectedReasons = [];
    itemsBySource = { server: 0, client: 0 };
    stack = [{ menuId: 0, label: 'Root', depth: 0 }];
    focusedIndex = -1;
  }

  function compileEntries(rawEntries, context = {}) {
    if (!Array.isArray(rawEntries)) {
      resetTreeState();
      rejectedReasons = ['entriesNotArray'];
      return { ok: false, count: 0, rejectedReasons: [...rejectedReasons] };
    }

    const defaultSource = context.defaultSource === 'server' ? 'server' : 'client';
    const ctxCategory = hasOwnSafe(context, 'targetCategory')
      ? sanitizeCategory(context.targetCategory)
      : targetCategory;
    const ctxOwned = hasOwnSafe(context, 'owned') ? Boolean(context.owned) : owned;
    const ctxRange = hasOwnSafe(context, 'range')
      ? clampFinite(context.range, defaultRange, 0, 10000)
      : range;

    targetCategory = ctxCategory;
    owned = ctxOwned;
    range = ctxRange;

    const localReasons = [];
    if (rawEntries.length > maxEntries) {
      localReasons.push('maxEntriesExceeded');
    }

    const limit = Math.min(rawEntries.length, maxEntries);
    const prepared = [];
    const originMetaById = new Map();

    for (let i = 0; i < limit; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(rawEntries, i)) {
        localReasons.push('sparseEntry');
        continue;
      }
      const raw = rawEntries[i];
      if (!isPlainObject(raw)) {
        localReasons.push('invalidEntry');
        continue;
      }
      if (hasForbiddenOwnKey(raw)) {
        localReasons.push('forbiddenKey');
        continue;
      }

      const id = hasOwnSafe(raw, 'id')
        ? raw.id
        : hasOwnSafe(raw, 'menuId')
          ? raw.menuId
          : raw.item;
      const parent = hasOwnSafe(raw, 'parent') ? raw.parent : 0;
      const type = hasOwnSafe(raw, 'menuItemType')
        ? raw.menuItemType
        : hasOwnSafe(raw, 'type')
          ? raw.type
          : RADIAL_MENU_TYPES.UNKNOWN;
      const rawFlags = hasOwnSafe(raw, 'flags')
        ? raw.flags
        : (raw.enabled === false ? 0 : OBJECT_MENU_FLAGS.F_enabled);

      if (!Number.isInteger(id) || id <= 0 || id > 255) {
        localReasons.push('invalidId');
        continue;
      }
      if (!Number.isInteger(parent) || parent < 0 || parent > 255) {
        localReasons.push('invalidParent');
        continue;
      }
      if (!Number.isInteger(type) || type < 0 || type > 65535) {
        localReasons.push('invalidType');
        continue;
      }
      if (typeof rawFlags !== 'number' || !Number.isInteger(rawFlags)) {
        localReasons.push('invalidFlags');
        continue;
      }

      let flags = rawFlags & 0xff;
      if (hasOwnSafe(raw, 'enabled') && raw.enabled === false) {
        flags &= ~OBJECT_MENU_FLAGS.F_enabled;
      }
      if (hasOwnSafe(raw, 'disabled') && raw.disabled === true) {
        flags &= ~OBJECT_MENU_FLAGS.F_enabled;
      }
      if (hasOwnSafe(raw, 'outOfRange') && raw.outOfRange === true) {
        flags |= OBJECT_MENU_FLAGS.F_outOfRange;
      }
      if (hasOwnSafe(raw, 'serverNotify') && raw.serverNotify === true) {
        flags |= OBJECT_MENU_FLAGS.F_serverNotify;
      }

      const rawLabel = hasOwnSafe(raw, 'label') ? sanitizeLabel(raw.label) : '';
      const label = rawLabel || defaultLabelForType(type);
      const rawSource = hasOwnSafe(raw, 'source')
        ? raw.source
        : hasOwnSafe(raw, 'origin')
          ? raw.origin
          : null;
      const origin = resolveOrigin(rawSource, type, flags, defaultSource);

      originMetaById.set(id, {
        origin,
        isServerType: type >= RADIAL_MENU_TYPES.CLIENT_MENU_LAST,
        explicitSource: rawSource === 'server' || rawSource === 'client' ? rawSource : null,
      });

      prepared.push({
        id,
        parent,
        menuItemType: type,
        flags,
        label,
      });
    }

    const tree = RadialMenuTree.build(prepared, {
      targetCategory: ctxCategory,
      range: ctxRange,
      owned: ctxOwned,
      maxDepth,
      maxEntries,
      maxRange: defaultMaxRange,
    });

    const combinedReasons = [...localReasons, ...tree.rejectedReasons];
    const flatNodes = tree.flatten();

    const nextNodeById = new Map();
    const nextChildrenByParent = new Map();
    const nextOrdered = [];
    let serverCount = 0;
    let clientCount = 0;

    for (let i = 0; i < flatNodes.length; i += 1) {
      const node = flatNodes[i];
      const meta = originMetaById.get(node.id) ?? {
        origin: defaultSource,
        isServerType: node.type >= RADIAL_MENU_TYPES.CLIENT_MENU_LAST,
      };
      const childList = tree.childrenOf(node.id);
      const hasChildren = childList.length > 0;
      const isEnabled = node.enabled && !node.blocked && !node.outOfRange;

      if (meta.origin === 'server') serverCount += 1;
      else clientCount += 1;

      const enriched = {
        id: node.id,
        menuId: node.id,
        parent: node.parent,
        type: node.type,
        typeName: node.typeName,
        flags: node.flags,
        origin: meta.origin,
        isServerType: meta.isServerType,
        serverNotify: node.notify,
        enabled: isEnabled,
        disabled: !isEnabled,
        flagEnabled: node.enabled,
        outOfRange: node.outOfRange,
        blocked: node.blocked,
        depth: node.depth,
        hasChildren,
        childCount: childList.length,
        label: node.label,
        labelSafe: node.labelSafe || escapeHtml(node.label),
        action: node.action,
        reason: isEnabled ? (hasChildren ? '' : node.reason) : (node.reason || 'Disabled'),
      };

      nextNodeById.set(enriched.id, enriched);
      nextOrdered.push(enriched);

      if (!nextChildrenByParent.has(enriched.parent)) {
        nextChildrenByParent.set(enriched.parent, []);
      }
      nextChildrenByParent.get(enriched.parent).push(enriched.id);
    }

    nodeById = nextNodeById;
    childrenByParent = nextChildrenByParent;
    orderedItems = nextOrdered;
    rejectedReasons = combinedReasons;
    itemsBySource = { server: serverCount, client: clientCount };

    // Keep navigation stack strictly valid after tree replacement.
    const activeTop = stack[stack.length - 1];
    if (!activeTop || activeTop.menuId === 0 || !nodeById.has(activeTop.menuId) || !childrenByParent.has(activeTop.menuId)) {
      stack = [{ menuId: 0, label: 'Root', depth: 0 }];
    } else {
      stack = buildAncestryStack(activeTop.menuId);
    }

    resetFocusForActiveRing();

    return {
      ok: true,
      count: orderedItems.length,
      rejectedReasons: [...rejectedReasons],
    };
  }

  function buildAncestryStack(targetMenuId) {
    const chain = [];
    const seen = new Set();
    let curId = targetMenuId;
    while (curId !== 0) {
      if (seen.has(curId)) break;
      const node = nodeById.get(curId);
      if (!node) break;
      seen.add(curId);
      chain.push({ menuId: node.id, label: node.label, depth: node.depth + 1 });
      curId = node.parent;
    }
    chain.reverse();
    return [{ menuId: 0, label: 'Root', depth: 0 }, ...chain];
  }

  function getActiveParentId() {
    return stack.length > 0 ? stack[stack.length - 1].menuId : 0;
  }

  function getActiveRingNodes() {
    const parentId = getActiveParentId();
    const ids = childrenByParent.get(parentId) ?? [];
    const out = [];
    for (let i = 0; i < ids.length; i += 1) {
      const node = nodeById.get(ids[i]);
      if (node) out.push(node);
    }
    return out;
  }

  function resetFocusForActiveRing() {
    const ring = getActiveRingNodes();
    if (ring.length === 0) {
      focusedIndex = -1;
      return;
    }
    const firstEnabled = ring.findIndex((item) => item.enabled);
    focusedIndex = firstEnabled >= 0 ? firstEnabled : 0;
  }

  function buildRingSnapshot() {
    const ring = getActiveRingNodes();
    const count = ring.length;
    const stepDeg = count > 0 ? 360 / count : 0;
    const ringAnglesDeg = [];
    const visibleItems = [];
    let firstEnabledIndex = -1;
    let lastEnabledIndex = -1;
    let enabledCount = 0;

    for (let i = 0; i < count; i += 1) {
      const node = ring[i];
      const angleDeg = roundAngle(stepDeg * i);
      const angleRad = Math.round(((angleDeg * Math.PI) / 180) * 10000) / 10000;
      ringAnglesDeg.push(angleDeg);
      if (node.enabled) {
        enabledCount += 1;
        if (firstEnabledIndex === -1) firstEnabledIndex = i;
        lastEnabledIndex = i;
      }
      visibleItems.push({
        ...node,
        index: i,
        angleDeg,
        angleRad,
      });
    }

    const safeFocused = count === 0
      ? -1
      : (focusedIndex >= 0 && focusedIndex < count ? focusedIndex : 0);

    return {
      visibleItems,
      navigation: {
        activeParentId: getActiveParentId(),
        activeDepth: Math.max(0, stack.length - 1),
        canGoBack: stack.length > 1,
        count,
        enabledCount,
        focusedIndex: safeFocused,
        focusedMenuId: safeFocused >= 0 ? visibleItems[safeFocused].menuId : null,
        nextIndex: count > 0 ? (safeFocused + 1) % count : -1,
        prevIndex: count > 0 ? (safeFocused - 1 + count) % count : -1,
        firstEnabledIndex,
        lastEnabledIndex,
        ringAnglesDeg,
        stepDeg: roundAngle(stepDeg),
        bindings: { ...RADIAL_KEY_BINDINGS },
      },
    };
  }

  function getSnapshot() {
    const { visibleItems, navigation } = buildRingSnapshot();
    const snap = {
      open,
      dirty,
      objectId,
      requestorId,
      targetCategory,
      owned,
      range,
      maxRange: defaultMaxRange,
      maxDepth,
      maxEntries,
      sequence,
      pendingSequence,
      lastServerSequence,
      anchor: { ...anchor },
      activeParentId: navigation.activeParentId,
      activeDepth: navigation.activeDepth,
      stack: stack.map((entry) => ({ ...entry })),
      items: orderedItems.map((item) => ({ ...item })),
      visibleItems,
      itemsBySource: { ...itemsBySource },
      rejectedReasons: [...rejectedReasons],
      navigation,
      lastTriggered: lastTriggered ? { ...lastTriggered } : null,
      lastSelection: lastSelection ? { ...lastSelection } : null,
      history: history.map((entry) => ({ ...entry })),
      stats: { ...stats },
      lastEvent,
    };
    return deepFreeze(snap);
  }

  function emit() {
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber failures so runtime invariants remain intact.
      }
    }
    return snap;
  }

  function openRadial(nextObjectId, nextAnchor, nextItems) {
    const normalizedId = normalizeObjectId(nextObjectId);
    if (!normalizedId) {
      return deepFreeze({
        ok: false,
        reason: 'invalidObjectId',
        snapshot: getSnapshot(),
      });
    }

    const sameObject = objectId === normalizedId;
    objectId = normalizedId;
    anchor = resolveAnchor(nextAnchor);
    dirty = false;

    let compileResult = { ok: true, count: orderedItems.length, rejectedReasons: [...rejectedReasons] };
    if (nextItems !== undefined) {
      compileResult = compileEntries(nextItems, { defaultSource: 'client' });
    } else if (!sameObject) {
      resetTreeState();
      compileResult = { ok: true, count: 0, rejectedReasons: [] };
    } else {
      stack = [{ menuId: 0, label: 'Root', depth: 0 }];
      resetFocusForActiveRing();
    }

    open = true;
    lastEvent = 'radial:open';
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      objectId,
      anchor: snapshot.anchor,
      count: compileResult.count,
      rejectedReasons: compileResult.rejectedReasons,
      snapshot,
    });
  }

  function closeRadial() {
    const wasOpen = open;
    open = false;
    stack = [{ menuId: 0, label: 'Root', depth: 0 }];
    focusedIndex = -1;
    lastEvent = 'radial:close';
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      closed: wasOpen,
      snapshot,
    });
  }

  function selectSubmenu(menuId) {
    if (!open) {
      return deepFreeze({
        ok: false,
        reason: 'closed',
        snapshot: getSnapshot(),
      });
    }

    if (menuId === 'back' || menuId === -1) {
      if (stack.length <= 1) {
        return deepFreeze({
          ok: false,
          reason: 'atRoot',
          snapshot: getSnapshot(),
        });
      }
      stack.pop();
      resetFocusForActiveRing();
      lastEvent = 'radial:back';
      const snapshot = emit();
      return deepFreeze({
        ok: true,
        activeParentId: getActiveParentId(),
        depth: snapshot.activeDepth,
        stack: snapshot.stack,
        snapshot,
      });
    }

    if (menuId === 0 || menuId === 'root') {
      stack = [{ menuId: 0, label: 'Root', depth: 0 }];
      resetFocusForActiveRing();
      lastEvent = 'radial:root';
      const snapshot = emit();
      return deepFreeze({
        ok: true,
        activeParentId: 0,
        depth: 0,
        stack: snapshot.stack,
        snapshot,
      });
    }

    if (!Number.isInteger(menuId) || menuId < 1 || menuId > 255) {
      return deepFreeze({
        ok: false,
        reason: 'invalidMenuId',
        snapshot: getSnapshot(),
      });
    }

    const node = nodeById.get(menuId);
    if (!node) {
      return deepFreeze({
        ok: false,
        reason: 'notFound',
        snapshot: getSnapshot(),
      });
    }
    if (!node.enabled) {
      return deepFreeze({
        ok: false,
        reason: node.reason || 'disabled',
        snapshot: getSnapshot(),
      });
    }
    if (!node.hasChildren) {
      return deepFreeze({
        ok: false,
        reason: 'noChildren',
        snapshot: getSnapshot(),
      });
    }
    if (node.depth + 1 > maxDepth) {
      return deepFreeze({
        ok: false,
        reason: 'maxDepthExceeded',
        snapshot: getSnapshot(),
      });
    }

    stack = buildAncestryStack(menuId);
    resetFocusForActiveRing();
    lastEvent = 'radial:submenu';
    const snapshot = emit();
    return deepFreeze({
      ok: true,
      activeParentId: menuId,
      depth: snapshot.activeDepth,
      stack: snapshot.stack,
      snapshot,
    });
  }

  function buildMenuRequest(targetObjectId, reqOpts = {}) {
    const normalizedId = normalizeObjectId(targetObjectId);
    if (!normalizedId) {
      return deepFreeze({
        ok: false,
        reason: 'invalidObjectId',
        packet: null,
      });
    }
    const cleanOpts = asSafeOptions(reqOpts);
    const reqId = normalizeObjectId(cleanOpts.requestorId) ?? requestorId;
    const seq = nextSequence();
    pendingSequence = seq;

    const rawEntries = Array.isArray(cleanOpts.entries) ? cleanOpts.entries : [];
    const safeEntries = [];
    const limit = Math.min(rawEntries.length, maxEntries);
    for (let i = 0; i < limit; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(rawEntries, i)) continue;
      const entry = rawEntries[i];
      if (!isPlainObject(entry) || hasForbiddenOwnKey(entry)) continue;
      const id = hasOwnSafe(entry, 'id') ? entry.id : entry.menuId;
      const parent = hasOwnSafe(entry, 'parent') ? entry.parent : 0;
      const menuItemType = hasOwnSafe(entry, 'menuItemType')
        ? entry.menuItemType
        : (hasOwnSafe(entry, 'type') ? entry.type : RADIAL_MENU_TYPES.UNKNOWN);
      const flags = hasOwnSafe(entry, 'flags') ? entry.flags : OBJECT_MENU_FLAGS.F_enabled;
      if (
        !Number.isInteger(id) || id <= 0 || id > 255 ||
        !Number.isInteger(parent) || parent < 0 || parent > 255 ||
        !Number.isInteger(menuItemType) || menuItemType < 0 || menuItemType > 65535 ||
        !Number.isInteger(flags)
      ) {
        continue;
      }
      safeEntries.push({
        id,
        parent,
        menuItemType,
        flags: flags & 0xff,
        label: hasOwnSafe(entry, 'label') ? sanitizeLabel(entry.label) : defaultLabelForType(menuItemType),
      });
    }

    const body = encodeObjectMenuRequest({
      targetId: normalizedId,
      requestorId: reqId,
      entries: safeEntries,
      sequence: seq,
    });
    const packet = encodeObjControllerMessage({
      flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_SERVER,
      code: CM_OBJECT_MENU_REQUEST,
      target: reqId,
      value: 0,
      rawPayload: body,
    });

    stats.requestsBuilt += 1;
    lastEvent = 'radial:request';
    emit();

    return Object.freeze({
      ok: true,
      code: CM_OBJECT_MENU_REQUEST,
      objectId: normalizedId,
      requestorId: reqId,
      sequence: seq,
      entries: Object.freeze(safeEntries.map((e) => Object.freeze({ ...e }))),
      packet,
    });
  }

  function buildMenuSelect(targetObjectId, menuId, selOpts = {}) {
    const normalizedId = normalizeObjectId(targetObjectId);
    if (!normalizedId) {
      return deepFreeze({
        ok: false,
        reason: 'invalidObjectId',
        packet: null,
      });
    }
    if (!Number.isInteger(menuId) || menuId < 1 || menuId > 0xffff) {
      return deepFreeze({
        ok: false,
        reason: 'invalidMenuId',
        packet: null,
      });
    }
    const cleanOpts = asSafeOptions(selOpts);
    const playerId = normalizeObjectId(cleanOpts.playerId ?? cleanOpts.requestorId) ?? requestorId;
    const node = normalizedId === objectId ? (nodeById.get(menuId) ?? null) : null;
    if (node && !node.enabled && !cleanOpts.allowDisabled) {
      return deepFreeze({
        ok: false,
        reason: node.reason || 'disabled',
        objectId: normalizedId,
        menuId,
        packet: null,
        node: { ...node },
      });
    }

    const packet = encodeObjectMenuSelectMessage({
      playerId,
      selectedItemId: menuId,
    });

    stats.selectsBuilt += 1;
    lastEvent = 'radial:build-select';
    emit();

    return Object.freeze({
      ok: true,
      type: 'ObjectMenuSelectMessage::MESSAGE_TYPE',
      objectId: normalizedId,
      playerId,
      menuId,
      selectedItemId: menuId,
      sequence,
      node: node ? Object.freeze({ ...node }) : null,
      packet,
    });
  }

  function triggerItem(menuId) {
    if (!open) {
      return deepFreeze({
        ok: false,
        reason: 'closed',
        snapshot: getSnapshot(),
      });
    }
    if (!Number.isInteger(menuId) || menuId < 1 || menuId > 255) {
      return deepFreeze({
        ok: false,
        reason: 'invalidMenuId',
        snapshot: getSnapshot(),
      });
    }
    const node = nodeById.get(menuId);
    if (!node) {
      return deepFreeze({
        ok: false,
        reason: 'notFound',
        snapshot: getSnapshot(),
      });
    }
    if (!node.enabled) {
      return deepFreeze({
        ok: false,
        reason: node.reason || 'disabled',
        node: { ...node },
        snapshot: getSnapshot(),
      });
    }
    if (node.hasChildren) {
      const sub = selectSubmenu(menuId);
      return deepFreeze({
        ok: sub.ok,
        kind: 'submenu',
        reason: sub.reason ?? '',
        objectId,
        menuId,
        node: { ...node },
        packet: null,
        snapshot: sub.snapshot,
      });
    }

    const seq = nextSequence();
    const shouldNotifyServer = node.serverNotify || node.origin === 'server';
    const packet = shouldNotifyServer
      ? encodeObjectMenuSelectMessage({
        playerId: requestorId,
        selectedItemId: menuId,
      })
      : null;

    if (packet) stats.selectsBuilt += 1;
    stats.itemsTriggered += 1;

    const record = {
      kind: 'trigger',
      objectId,
      playerId: requestorId,
      menuId: node.id,
      type: node.type,
      typeName: node.typeName,
      origin: node.origin,
      action: node.action,
      label: node.label,
      serverNotify: node.serverNotify,
      sequence: seq,
    };
    lastTriggered = record;
    lastSelection = {
      objectId,
      playerId: requestorId,
      menuId: node.id,
      typeName: node.typeName,
      sequence: seq,
      origin: node.origin,
    };
    pushHistory(record);

    const closed = closeOnTrigger;
    if (closed) {
      open = false;
      stack = [{ menuId: 0, label: 'Root', depth: 0 }];
      focusedIndex = -1;
    }

    lastEvent = 'radial:trigger';
    const snapshot = emit();
    return Object.freeze({
      ok: true,
      kind: 'action',
      objectId,
      menuId: node.id,
      type: node.type,
      typeName: node.typeName,
      origin: node.origin,
      action: node.action,
      label: node.label,
      sequence: seq,
      closed,
      node: Object.freeze({ ...node }),
      packet,
      snapshot,
    });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg) || hasForbiddenOwnKey(msg)) {
      stats.messagesRejected += 1;
      return deepFreeze({
        applied: false,
        reason: 'invalidMessage',
        snapshot: getSnapshot(),
      });
    }

    // Handle ObjControllerMessage envelope directly.
    if (hasOwnSafe(msg, 'code') && Number.isInteger(msg.code)) {
      const code = msg.code;
      if (code === CM_OBJECT_MENU_DIRTY) {
        dirty = true;
        stats.dirtyCount += 1;
        stats.messagesApplied += 1;
        lastEvent = 'radial:dirty';
        const snapshot = emit();
        return deepFreeze({
          applied: true,
          domain: 'radial',
          event: 'dirty',
          snapshot,
        });
      }
      if (code === CM_OBJECT_MENU_REQUEST || code === CM_OBJECT_MENU_RESPONSE) {
        const payload = isPlainObject(msg.payload) ? msg.payload : {};
        if (hasForbiddenOwnKey(payload)) {
          stats.messagesRejected += 1;
          return deepFreeze({
            applied: false,
            reason: 'forbiddenKey',
            snapshot: getSnapshot(),
          });
        }
        const rawTarget = hasOwnSafe(payload, 'targetId')
          ? payload.targetId
          : (hasOwnSafe(payload, 'objectId') ? payload.objectId : msg.target);
        const targetId = normalizeObjectId(rawTarget);
        if (!targetId) {
          stats.messagesRejected += 1;
          return deepFreeze({
            applied: false,
            reason: 'invalidObjectId',
            snapshot: getSnapshot(),
          });
        }
        const isServer = code === CM_OBJECT_MENU_RESPONSE;
        const seqVal = hasOwnSafe(payload, 'sequence') ? payload.sequence : null;
        if (Number.isInteger(seqVal) && seqVal >= 0 && seqVal <= 255) {
          if (isServer) lastServerSequence = seqVal;
          else pendingSequence = seqVal;
          sequence = seqVal;
        }
        objectId = targetId;
        if (hasOwnSafe(payload, 'anchor')) {
          anchor = resolveAnchor(payload.anchor);
        }
        const compileResult = compileEntries(hasOwnSafe(payload, 'entries') ? payload.entries : [], {
          defaultSource: isServer ? 'server' : 'client',
          ...(hasOwnSafe(payload, 'targetCategory') ? { targetCategory: payload.targetCategory } : {}),
          ...(hasOwnSafe(payload, 'owned') ? { owned: payload.owned } : {}),
          ...(hasOwnSafe(payload, 'range') ? { range: payload.range } : {}),
        });
        dirty = false;
        open = true;
        stats.messagesApplied += 1;
        lastEvent = isServer ? 'radial:response' : 'radial:request-menu';
        const snapshot = emit();
        return deepFreeze({
          applied: true,
          domain: 'radial',
          event: isServer ? 'response' : 'request',
          count: compileResult.count,
          rejectedReasons: compileResult.rejectedReasons,
          snapshot,
        });
      }
      stats.messagesRejected += 1;
      return deepFreeze({
        applied: false,
        reason: 'unsupportedControllerCode',
        snapshot: getSnapshot(),
      });
    }

    const type = hasOwnSafe(msg, 'type') ? msg.type : null;
    if (typeof type !== 'string') {
      stats.messagesRejected += 1;
      return deepFreeze({
        applied: false,
        reason: 'missingType',
        snapshot: getSnapshot(),
      });
    }

    switch (type) {
      case 'CM_objectMenuDirty':
      case 'ObjectMenuDirty': {
        dirty = true;
        stats.dirtyCount += 1;
        stats.messagesApplied += 1;
        lastEvent = 'radial:dirty';
        const snapshot = emit();
        return deepFreeze({
          applied: true,
          domain: 'radial',
          event: 'dirty',
          snapshot,
        });
      }

      case 'CM_objectMenuRequest':
      case 'ObjectMenuRequest':
      case 'ObjectMenuRequestData':
      case 'CM_objectMenuResponse':
      case 'ObjectMenuResponse': {
        const isServer = type === 'CM_objectMenuResponse' || type === 'ObjectMenuResponse';
        const rawTarget = hasOwnSafe(msg, 'targetId') ? msg.targetId : msg.objectId;
        const targetId = normalizeObjectId(rawTarget);
        if (!targetId) {
          stats.messagesRejected += 1;
          return deepFreeze({
            applied: false,
            reason: 'invalidObjectId',
            snapshot: getSnapshot(),
          });
        }
        const seqVal = hasOwnSafe(msg, 'sequence') ? msg.sequence : null;
        if (Number.isInteger(seqVal) && seqVal >= 0 && seqVal <= 255) {
          if (isServer) lastServerSequence = seqVal;
          else pendingSequence = seqVal;
          sequence = seqVal;
        }
        objectId = targetId;
        if (hasOwnSafe(msg, 'anchor')) {
          anchor = resolveAnchor(msg.anchor);
        }
        const compileResult = compileEntries(hasOwnSafe(msg, 'entries') ? msg.entries : [], {
          defaultSource: isServer ? 'server' : 'client',
          ...(hasOwnSafe(msg, 'targetCategory') ? { targetCategory: msg.targetCategory } : {}),
          ...(hasOwnSafe(msg, 'owned') ? { owned: msg.owned } : {}),
          ...(hasOwnSafe(msg, 'range') ? { range: msg.range } : {}),
        });
        dirty = false;
        open = true;
        stats.messagesApplied += 1;
        lastEvent = isServer ? 'radial:response' : 'radial:request-menu';
        const snapshot = emit();
        return deepFreeze({
          applied: true,
          domain: 'radial',
          event: isServer ? 'response' : 'request',
          count: compileResult.count,
          rejectedReasons: compileResult.rejectedReasons,
          snapshot,
        });
      }

      case 'ObjectMenuSelectMessage::MESSAGE_TYPE':
      case 'ObjectMenuSelectMessage': {
        const selectedItemId = hasOwnSafe(msg, 'selectedItemId') ? msg.selectedItemId : msg.menuId;
        if (!Number.isInteger(selectedItemId) || selectedItemId < 0 || selectedItemId > 0xffff) {
          stats.messagesRejected += 1;
          return deepFreeze({
            applied: false,
            reason: 'invalidMenuId',
            snapshot: getSnapshot(),
          });
        }
        const playerId = normalizeObjectId(msg.playerId) ?? requestorId;
        const matched = nodeById.get(selectedItemId) ?? null;
        const typeId = matched ? matched.type : selectedItemId;
        const typeName = Object.hasOwn(RADIAL_MENU_TYPE_NAMES, typeId)
          ? RADIAL_MENU_TYPE_NAMES[typeId]
          : null;
        const sel = {
          kind: 'select',
          objectId,
          playerId,
          menuId: selectedItemId,
          typeName,
          sequence,
          origin: matched ? matched.origin : 'server',
        };
        lastSelection = sel;
        pushHistory(sel);
        stats.messagesApplied += 1;
        lastEvent = 'radial:select';
        const snapshot = emit();
        return deepFreeze({
          applied: true,
          domain: 'radial',
          event: 'select',
          snapshot,
        });
      }

      default: {
        stats.messagesRejected += 1;
        return deepFreeze({
          applied: false,
          reason: 'unsupportedType',
          snapshot: getSnapshot(),
        });
      }
    }
  }

  function applyPacket(bytes) {
    if (isDetachedByteView(bytes) || bytes.byteLength < 6) {
      stats.packetsRejected += 1;
      return deepFreeze({
        applied: false,
        reason: 'invalidPacket',
        snapshot: getSnapshot(),
      });
    }

    let r;
    let members;
    let cmd;
    try {
      r = new Reader(bytes);
      members = r.u16();
      cmd = r.u32();
    } catch {
      stats.packetsRejected += 1;
      return deepFreeze({
        applied: false,
        reason: 'decodeError',
        snapshot: getSnapshot(),
      });
    }

    if (cmd === OBJ_CONTROLLER_MESSAGE_OPCODE) {
      if (members !== 5 || bytes.byteLength < RADIAL_CONTEXT_LIMITS.OBJ_CONTROLLER_HEADER_BYTES) {
        stats.packetsRejected += 1;
        return deepFreeze({
          applied: false,
          reason: 'invalidControllerEnvelope',
          snapshot: getSnapshot(),
        });
      }
      try {
        const flags = r.u32();
        const code = r.int();
        const target = r.id();
        const value = r.float();

        if (code === CM_OBJECT_MENU_REQUEST || code === CM_OBJECT_MENU_RESPONSE) {
          const dispatched = parseParityControllerPayload(code, r);
          const payload = dispatched && hasOwnSafe(dispatched, 'payload')
            ? dispatched.payload
            : decodeObjectMenuRequest(r);
          const res = applyMessage({
            type: 'ObjControllerMessage',
            flags,
            code,
            target,
            value,
            payload,
          });
          if (res && res.applied) {
            stats.packetsApplied += 1;
          } else {
            stats.packetsRejected += 1;
          }
          return res;
        }

        if (code === CM_OBJECT_MENU_DIRTY) {
          const dispatched = parseParityControllerPayload(code, r);
          if (!dispatched || r.pos !== r.packet.length) {
            stats.packetsRejected += 1;
            return deepFreeze({
              applied: false,
              reason: 'decodeError',
              snapshot: getSnapshot(),
            });
          }
          const res = applyMessage({
            type: 'ObjControllerMessage',
            flags,
            code,
            target,
            value,
            payload: dispatched,
          });
          if (res && res.applied) {
            stats.packetsApplied += 1;
          } else {
            stats.packetsRejected += 1;
          }
          return res;
        }

        stats.packetsRejected += 1;
        return deepFreeze({
          applied: false,
          reason: 'unsupportedControllerCode',
          snapshot: getSnapshot(),
        });
      } catch {
        stats.packetsRejected += 1;
        return deepFreeze({
          applied: false,
          reason: 'decodeError',
          snapshot: getSnapshot(),
        });
      }
    }

    if (cmd === OPCODE_OBJECT_MENU_SELECT) {
      try {
        const parsed = parseParityMessage(bytes);
        if (!parsed) {
          stats.packetsRejected += 1;
          return deepFreeze({
            applied: false,
            reason: 'decodeError',
            snapshot: getSnapshot(),
          });
        }
        const res = applyMessage(parsed);
        if (res && res.applied) {
          stats.packetsApplied += 1;
        } else {
          stats.packetsRejected += 1;
        }
        return res;
      } catch {
        stats.packetsRejected += 1;
        return deepFreeze({
          applied: false,
          reason: 'decodeError',
          snapshot: getSnapshot(),
        });
      }
    }

    stats.packetsRejected += 1;
    return deepFreeze({
      applied: false,
      reason: 'unsupportedOpcode',
      snapshot: getSnapshot(),
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      return () => {};
    }
    if (!listeners.has(fn) && listeners.size >= RADIAL_CONTEXT_LIMITS.MAX_SUBSCRIBERS) {
      return () => {};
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
    open = false;
    dirty = false;
    objectId = null;
    targetCategory = defaultTargetCategory;
    owned = defaultOwned;
    range = defaultRange;
    sequence = initialSequence;
    pendingSequence = null;
    lastServerSequence = null;
    anchor = buildAnchor(viewportWidth / 2, viewportHeight / 2);
    resetTreeState();
    lastTriggered = null;
    lastSelection = null;
    history = [];
    lastEvent = 'reset';
    stats = {
      packetsApplied: 0,
      packetsRejected: 0,
      messagesApplied: 0,
      messagesRejected: 0,
      requestsBuilt: 0,
      selectsBuilt: 0,
      itemsTriggered: 0,
      dirtyCount: 0,
    };
    return emit();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    openRadial,
    closeRadial,
    selectSubmenu,
    triggerItem,
    buildMenuRequest,
    buildMenuSelect,
    getSnapshot,
    subscribe,
    reset,
  });
}

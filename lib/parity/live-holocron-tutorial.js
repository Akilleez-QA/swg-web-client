// Live Holocron, Newbie Tutorial & Cutscene Director runtime.
// Wires existing lib/parity/ codecs and TutorialHolocronModel into a reactive,
// bounded, deeply frozen state machine.
//
// Pure ESM, zero DOM globals, zero Node-only APIs, deterministic.
import {
  TUTORIAL_HOLOCRON_MESSAGE_NAMES,
  TUTORIAL_HUD_ELEMENTS,
  TutorialHolocronModel,
  encodeNewbieTutorialRequest,
} from './tutorial-holocron-messages.js';
import { parsePlayCutSceneMessage } from './combat-messages.js';
import { parseParityMessage } from './index.js';
import { opcode } from '../login.js';

export { TUTORIAL_HUD_ELEMENTS };

export const HOLOCRON_TUTORIAL_MESSAGE_NAMES = Object.freeze([
  ...TUTORIAL_HOLOCRON_MESSAGE_NAMES,
  'PlayCutSceneMessage',
]);

export const DEFAULT_LIMITS = Object.freeze({
  maxHighlights: 64,
  maxHudElements: 64,
  maxToolbarSlots: 64,
  maxTutorialSteps: 64,
  maxHolocronHistory: 32,
  maxCutsceneQueue: 32,
  maxCutsceneHistory: 32,
  maxTransforms: 32,
  maxPathPoints: 256,
  maxAiNodes: 512,
  maxAiPaths: 128,
  maxStringLength: 256,
  maxSubscribers: 64,
});

const HANDLED_TYPES = new Set(HOLOCRON_TUTORIAL_MESSAGE_NAMES);
const OPCODE_PLAY_CUTSCENE = opcode('PlayCutSceneMessage');
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const DECIMAL_INT64_RE = /^-?\d{1,20}$/;
const MIN_INT64 = -(1n << 63n);
const MAX_INT64 = (1n << 63n) - 1n;
const MAX_TOOLBAR_SLOT = 255;

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isDenseArray(value) {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i += 1) {
    if (!Object.hasOwn(value, i)) return false;
  }
  return true;
}

function isForbiddenKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    FORBIDDEN_KEYS.has(value)
    || FORBIDDEN_KEYS.has(trimmed)
    || FORBIDDEN_KEYS.has(trimmed.toLowerCase())
  );
}

function sanitizeSafeString(input, maxLength, { allowEmpty = false } = {}) {
  if (typeof input !== 'string') return null;
  if (isForbiddenKey(input)) return null;
  const wellFormed = typeof input.toWellFormed === 'function' ? input.toWellFormed() : input;
  const cleaned = wellFormed.replace(CONTROL_AND_BIDI_RE, '').trim();
  if (isForbiddenKey(cleaned)) return null;
  if (!cleaned) return allowEmpty ? '' : null;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFiniteVector(v) {
  return Boolean(
    v && typeof v === 'object' && isFiniteNumber(v.x) && isFiniteNumber(v.y) && isFiniteNumber(v.z),
  );
}

function isFiniteQuaternion(q) {
  return Boolean(
    q
    && typeof q === 'object'
    && isFiniteNumber(q.x)
    && isFiniteNumber(q.y)
    && isFiniteNumber(q.z)
    && isFiniteNumber(q.w),
  );
}

function normalizeInt64String(value, fallback = null) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'bigint') {
    if (value < MIN_INT64 || value > MAX_INT64) return null;
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!DECIMAL_INT64_RE.test(trimmed)) return null;
    try {
      const parsed = BigInt(trimmed);
      if (parsed < MIN_INT64 || parsed > MAX_INT64) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }
  return null;
}

function isValidByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function peekOpcode(bytes) {
  if (bytes.byteLength < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(2, true);
}

function pushBounded(list, item, maxLen) {
  list.push(item);
  if (list.length > maxLen) {
    list.splice(0, list.length - maxLen);
  }
}

function setBoundedMap(map, key, value, maxSize) {
  map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    map.delete(map.keys().next().value);
  }
}

function toFrozenNullMap(entries, mapValue) {
  const out = Object.create(null);
  for (const [k, v] of entries) {
    if (isForbiddenKey(String(k))) continue;
    out[k] = mapValue(v, k);
  }
  return Object.freeze(out);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function buildLimits(opts) {
  const raw = isPlainObject(opts) ? opts : {};
  return Object.freeze({
    maxHighlights: clampInt(raw.maxHighlights, DEFAULT_LIMITS.maxHighlights, 1, 512),
    maxHudElements: clampInt(raw.maxHudElements, DEFAULT_LIMITS.maxHudElements, 1, 256),
    maxToolbarSlots: clampInt(raw.maxToolbarSlots, DEFAULT_LIMITS.maxToolbarSlots, 1, 256),
    maxTutorialSteps: clampInt(raw.maxTutorialSteps, DEFAULT_LIMITS.maxTutorialSteps, 1, 256),
    maxHolocronHistory: clampInt(raw.maxHolocronHistory, DEFAULT_LIMITS.maxHolocronHistory, 1, 128),
    maxCutsceneQueue: clampInt(raw.maxCutsceneQueue, DEFAULT_LIMITS.maxCutsceneQueue, 1, 128),
    maxCutsceneHistory: clampInt(raw.maxCutsceneHistory, DEFAULT_LIMITS.maxCutsceneHistory, 1, 128),
    maxTransforms: clampInt(raw.maxTransforms, DEFAULT_LIMITS.maxTransforms, 1, 128),
    maxPathPoints: clampInt(raw.maxPathPoints, DEFAULT_LIMITS.maxPathPoints, 1, 1024),
    maxAiNodes: clampInt(raw.maxAiNodes, DEFAULT_LIMITS.maxAiNodes, 1, 2048),
    maxAiPaths: clampInt(raw.maxAiPaths, DEFAULT_LIMITS.maxAiPaths, 1, 512),
    maxStringLength: clampInt(raw.maxStringLength, DEFAULT_LIMITS.maxStringLength, 16, 2048),
    maxSubscribers: clampInt(raw.maxSubscribers, DEFAULT_LIMITS.maxSubscribers, 1, 256),
  });
}

export function createHolocronTutorialRuntime(opts = {}) {
  const limits = buildLimits(opts);
  const listeners = new Set();

  let model = null;
  let seq = 0;
  let openCount = 0;
  let closeCount = 0;
  let holocronHistory = [];
  let tutorialSteps = [];
  let activeHighlights = new Map();
  let activeCutscene = null;
  let cutsceneQueue = [];
  let cutsceneHistory = [];
  let droppedCutscenes = 0;
  let skippedCutscenes = 0;
  let playedCutscenes = 0;
  let transformHistory = [];
  let stats = {
    appliedPackets: 0,
    appliedMessages: 0,
    rejectedPackets: 0,
    rejectedMessages: 0,
    unknownPackets: 0,
  };

  function initState() {
    model = new TutorialHolocronModel({
      maxHighlights: limits.maxHighlights,
      maxHudElements: limits.maxHudElements,
      maxToolbarSlots: limits.maxToolbarSlots,
      maxAiNodes: limits.maxAiNodes,
      maxAiPaths: limits.maxAiPaths,
    });
    seq = 0;
    openCount = 0;
    closeCount = 0;
    holocronHistory = [];
    tutorialSteps = [];
    activeHighlights = new Map();
    activeCutscene = null;
    cutsceneQueue = [];
    cutsceneHistory = [];
    droppedCutscenes = 0;
    skippedCutscenes = 0;
    playedCutscenes = 0;
    transformHistory = [];
    stats = {
      appliedPackets: 0,
      appliedMessages: 0,
      rejectedPackets: 0,
      rejectedMessages: 0,
      unknownPackets: 0,
    };
  }

  initState();

  function nextSeq() {
    seq += 1;
    return seq;
  }

  function recordStep(request, direction, status, stepSeq) {
    pushBounded(
      tutorialSteps,
      { seq: stepSeq, request, direction, status },
      limits.maxTutorialSteps,
    );
  }

  function recordTransform(entry) {
    pushBounded(transformHistory, entry, limits.maxTransforms);
  }

  function getSnapshot() {
    const raw = model.snapshot();

    const hudElements = toFrozenNullMap(
      Object.entries(raw.hudElements),
      (v) => Object.freeze({ enabled: Boolean(v.enabled), blinkTime: v.blinkTime }),
    );

    const highlightList = Array.from(activeHighlights.values(), (h) =>
      Object.freeze({
        element: h.element,
        widgetPath: h.widgetPath,
        active: true,
        time: h.time,
        remaining: h.remaining,
        source: h.source,
        seq: h.seq,
      }),
    );

    const highlightMap = toFrozenNullMap(
      highlightList.map((h) => [h.element, h]),
      (v) => v,
    );

    const toolbarSlots = toFrozenNullMap(
      Object.entries(raw.toolbarSlots),
      (v, slotKey) => Object.freeze({
        slot: Number(slotKey),
        commandName: v.commandName,
        object: v.object,
      }),
    );

    const aiNodes = toFrozenNullMap(
      Object.entries(raw.aiNodes),
      (v) => Object.freeze({
        nodeId: v.nodeId,
        location: Object.freeze({ ...v.location }),
        parent: v.parent,
        children: Object.freeze([...v.children]),
        siblings: Object.freeze([...v.siblings]),
        nodeType: v.nodeType,
        level: v.level,
      }),
    );

    const aiPaths = toFrozenNullMap(
      Object.entries(raw.aiPaths),
      (nodes) => Object.freeze(nodes.map((n) => Object.freeze({ ...n }))),
    );

    const debugTransform = raw.debugTransform
      ? Object.freeze({
          cellId: raw.debugTransform.cellId,
          transform: Object.freeze({
            orientation: Object.freeze({ ...raw.debugTransform.transform.orientation }),
            position: Object.freeze({ ...raw.debugTransform.transform.position }),
          }),
        })
      : null;

    const lastBuildoutSave = raw.lastBuildoutSave
      ? deepFreeze({
          scene: raw.lastBuildoutSave.scene,
          area: raw.lastBuildoutSave.area,
          serverRows: raw.lastBuildoutSave.serverRows.map((r) => ({
            ...r,
            position: { ...r.position },
            orientation: { ...r.orientation },
          })),
          clientRows: raw.lastBuildoutSave.clientRows.map((r) => ({
            ...r,
            position: { ...r.position },
            orientation: { ...r.orientation },
          })),
        })
      : null;

    return Object.freeze({
      holocron: Object.freeze({
        open: Boolean(raw.holocron.open),
        page: raw.holocron.page,
        openCount,
        closeCount,
        history: Object.freeze([...holocronHistory]),
      }),
      tutorialSteps: Object.freeze(tutorialSteps.map((s) => Object.freeze({ ...s }))),
      lastRequest: raw.lastRequest,
      hudElements,
      highlights: Object.freeze(highlightList),
      highlightMap,
      toolbarSlots,
      cutscenes: Object.freeze({
        active: activeCutscene ? Object.freeze({ ...activeCutscene }) : null,
        queue: Object.freeze(cutsceneQueue.map((c) => Object.freeze({ ...c }))),
        history: Object.freeze(cutsceneHistory.map((c) => Object.freeze({ ...c }))),
        droppedCount: droppedCutscenes,
        skippedCount: skippedCutscenes,
        playedCount: playedCutscenes,
      }),
      debugTransform,
      transformHistory: Object.freeze(
        transformHistory.map((t) =>
          Object.freeze({
            seq: t.seq,
            cellId: t.cellId,
            orientation: Object.freeze({ ...t.orientation }),
            position: Object.freeze({ ...t.position }),
          }),
        ),
      ),
      clientPath: Object.freeze(raw.clientPath.map((p) => Object.freeze({ ...p }))),
      aiNodes,
      aiPaths,
      lastBuildoutSave,
      stats: Object.freeze({
        appliedPackets: stats.appliedPackets,
        appliedMessages: stats.appliedMessages,
        rejectedPackets: stats.rejectedPackets,
        rejectedMessages: stats.rejectedMessages,
        unknownPackets: stats.unknownPackets,
        droppedCutscenes,
        skippedCutscenes,
        seq,
      }),
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors to keep runtime state consistent.
      }
    }
  }

  function rejectMessage(reason) {
    stats.rejectedMessages += 1;
    return Object.freeze({ applied: false, reason });
  }

  function applyCutSceneMessage(msg) {
    const rawName = msg.cutSceneName;
    if (typeof rawName !== 'string') return rejectMessage('invalid-cutscene');
    if (isForbiddenKey(rawName)) return rejectMessage('forbidden-key');
    const cutSceneName = sanitizeSafeString(rawName, limits.maxStringLength, { allowEmpty: true });
    if (cutSceneName === null) return rejectMessage('invalid-cutscene');

    const eventSeq = nextSeq();
    if (!cutSceneName) {
      if (activeCutscene) {
        pushBounded(
          cutsceneHistory,
          { cutSceneName: activeCutscene.cutSceneName, status: 'stopped', seq: eventSeq },
          limits.maxCutsceneHistory,
        );
        if (cutsceneQueue.length > 0) {
          const dequeued = cutsceneQueue.shift();
          activeCutscene = { cutSceneName: dequeued.cutSceneName, state: 'playing', seq: eventSeq };
          playedCutscenes += 1;
        } else {
          activeCutscene = null;
        }
      }
      stats.appliedMessages += 1;
      notify();
      return Object.freeze({ applied: true, type: 'PlayCutSceneMessage' });
    }

    if (!activeCutscene) {
      activeCutscene = { cutSceneName, state: 'playing', seq: eventSeq };
      playedCutscenes += 1;
    } else {
      if (cutsceneQueue.length >= limits.maxCutsceneQueue) {
        cutsceneQueue.shift();
        droppedCutscenes += 1;
      }
      cutsceneQueue.push({ cutSceneName, state: 'queued', seq: eventSeq });
    }
    stats.appliedMessages += 1;
    notify();
    return Object.freeze({ applied: true, type: 'PlayCutSceneMessage' });
  }

  function applyMessage(msg) {
    if (!isPlainObject(msg) || typeof msg.type !== 'string') {
      return rejectMessage('invalid-message');
    }
    if (!HANDLED_TYPES.has(msg.type)) {
      return rejectMessage('unsupported-type');
    }

    switch (msg.type) {
      case 'OpenHolocronToPageMessage': {
        const page = sanitizeSafeString(msg.page, limits.maxStringLength, { allowEmpty: false });
        if (page === null) return rejectMessage('invalid-page');
        const ok = model.apply({ type: 'OpenHolocronToPageMessage', page });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        openCount += 1;
        pushBounded(holocronHistory, page, limits.maxHolocronHistory);
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'CloseHolocronMessage': {
        const ok = model.apply({ type: 'CloseHolocronMessage' });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        closeCount += 1;
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'NewbieTutorialRequest': {
        const request = sanitizeSafeString(msg.request, limits.maxStringLength, { allowEmpty: false });
        if (request === null) return rejectMessage('invalid-request');
        const ok = model.apply({ type: 'NewbieTutorialRequest', request });
        if (!ok) return rejectMessage('model-rejected');
        const stepSeq = nextSeq();
        recordStep(request, 'inbound', 'received', stepSeq);
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'NewbieTutorialEnableHudElement': {
        const name = sanitizeSafeString(msg.name, limits.maxStringLength, { allowEmpty: false });
        if (name === null) return rejectMessage('invalid-hud-element');
        if (typeof msg.enable !== 'boolean') return rejectMessage('invalid-enable');
        if (!isFiniteNumber(msg.blinkTime) || msg.blinkTime < 0) {
          return rejectMessage('invalid-blink-time');
        }
        const ok = model.apply({
          type: 'NewbieTutorialEnableHudElement',
          name,
          enable: msg.enable,
          blinkTime: msg.blinkTime,
        });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'NewbieTutorialHighlightUIElement': {
        const widgetPath = sanitizeSafeString(msg.widgetPath, limits.maxStringLength, { allowEmpty: false });
        if (widgetPath === null) return rejectMessage('invalid-widget-path');
        if (!isFiniteNumber(msg.time) || msg.time < 0) {
          return rejectMessage('invalid-highlight-time');
        }
        const ok = model.apply({
          type: 'NewbieTutorialHighlightUIElement',
          widgetPath,
          time: msg.time,
        });
        if (!ok) return rejectMessage('model-rejected');
        const hlSeq = nextSeq();
        setBoundedMap(
          activeHighlights,
          widgetPath,
          {
            element: widgetPath,
            widgetPath,
            active: true,
            time: msg.time,
            remaining: msg.time,
            source: 'wire',
            seq: hlSeq,
          },
          limits.maxHighlights,
        );
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'NewbieTutorialSetToolbarElement': {
        if (!Number.isInteger(msg.slot) || msg.slot < 0 || msg.slot > MAX_TOOLBAR_SLOT) {
          return rejectMessage('invalid-toolbar-slot');
        }
        const commandName = sanitizeSafeString(msg.commandName, limits.maxStringLength, { allowEmpty: true });
        if (commandName === null) return rejectMessage('invalid-command-name');
        const object = normalizeInt64String(msg.object ?? '-1');
        if (object === null) return rejectMessage('invalid-object-id');
        const ok = model.apply({
          type: 'NewbieTutorialSetToolbarElement',
          slot: msg.slot,
          commandName,
          object,
        });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'CreateClientPathMessage': {
        if (!isDenseArray(msg.pointList) || !msg.pointList.every(isFiniteVector)) {
          return rejectMessage('invalid-client-path');
        }
        const capped = msg.pointList.slice(0, limits.maxPathPoints).map((p) => ({
          x: p.x,
          y: p.y,
          z: p.z,
        }));
        const ok = model.apply({ type: 'CreateClientPathMessage', pointList: capped });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'DestroyClientPathMessage': {
        const ok = model.apply({ type: 'DestroyClientPathMessage' });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'AINodeInfo::MESSAGE_TYPE': {
        if (
          !Number.isInteger(msg.nodeId)
          || !isFiniteVector(msg.location)
          || !Number.isInteger(msg.parent)
          || !isDenseArray(msg.children)
          || !msg.children.every(Number.isInteger)
          || !isDenseArray(msg.siblings)
          || !msg.siblings.every(Number.isInteger)
          || !Number.isInteger(msg.nodeType)
          || !Number.isInteger(msg.level)
        ) {
          return rejectMessage('invalid-ai-node');
        }
        const ok = model.apply({
          type: 'AINodeInfo::MESSAGE_TYPE',
          nodeId: msg.nodeId,
          location: { x: msg.location.x, y: msg.location.y, z: msg.location.z },
          parent: msg.parent,
          children: [...msg.children],
          siblings: [...msg.siblings],
          nodeType: msg.nodeType,
          level: msg.level,
        });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'AIPathInfo::MESSAGE_TYPE': {
        const objectId = normalizeInt64String(msg.objectId);
        if (
          objectId === null
          || !isDenseArray(msg.nodes)
          || !msg.nodes.every((n) => n && typeof n === 'object' && Number.isInteger(n.node) && Number.isInteger(n.state) && n.state >= 0 && n.state <= 255)
        ) {
          return rejectMessage('invalid-ai-path');
        }
        const ok = model.apply({
          type: 'AIPathInfo::MESSAGE_TYPE',
          objectId,
          nodes: msg.nodes.map((n) => ({ node: n.node, state: n.state })),
        });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'DebugTransformMessage': {
        const cellId = normalizeInt64String(msg.cellId);
        if (
          cellId === null
          || !msg.transform
          || typeof msg.transform !== 'object'
          || !isFiniteQuaternion(msg.transform.orientation)
          || !isFiniteVector(msg.transform.position)
        ) {
          return rejectMessage('invalid-debug-transform');
        }
        const orientation = {
          x: msg.transform.orientation.x,
          y: msg.transform.orientation.y,
          z: msg.transform.orientation.z,
          w: msg.transform.orientation.w,
        };
        const position = {
          x: msg.transform.position.x,
          y: msg.transform.position.y,
          z: msg.transform.position.z,
        };
        const ok = model.apply({
          type: 'DebugTransformMessage',
          cellId,
          transform: { orientation, position },
        });
        if (!ok) return rejectMessage('model-rejected');
        const trSeq = nextSeq();
        recordTransform({ seq: trSeq, cellId, orientation, position });
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'GodClientSaveBuildoutArea': {
        const scene = sanitizeSafeString(msg.scene, limits.maxStringLength, { allowEmpty: true });
        const area = sanitizeSafeString(msg.area, limits.maxStringLength, { allowEmpty: true });
        if (scene === null || area === null) return rejectMessage('invalid-buildout-name');
        if (!isDenseArray(msg.serverRows) || !isDenseArray(msg.clientRows)) {
          return rejectMessage('invalid-buildout-rows');
        }
        const ok = model.apply({
          type: 'GodClientSaveBuildoutArea',
          scene,
          area,
          serverRows: msg.serverRows,
          clientRows: msg.clientRows,
        });
        if (!ok) return rejectMessage('model-rejected');
        nextSeq();
        stats.appliedMessages += 1;
        notify();
        return Object.freeze({ applied: true, type: msg.type });
      }
      case 'PlayCutSceneMessage':
        return applyCutSceneMessage(msg);
      default:
        return rejectMessage('unsupported-type');
    }
  }

  function applyPacket(bytes) {
    if (!isValidByteView(bytes)) {
      stats.rejectedPackets += 1;
      return Object.freeze({ applied: false, reason: 'protocol' });
    }
    let parsed;
    try {
      const cmd = peekOpcode(bytes);
      if (cmd === null) {
        stats.rejectedPackets += 1;
        return Object.freeze({ applied: false, reason: 'protocol' });
      }
      parsed = cmd === OPCODE_PLAY_CUTSCENE
        ? parsePlayCutSceneMessage(bytes)
        : parseParityMessage(bytes);
    } catch {
      stats.rejectedPackets += 1;
      return Object.freeze({ applied: false, reason: 'protocol' });
    }

    if (!parsed) {
      stats.unknownPackets += 1;
      return Object.freeze({ applied: false, reason: 'unknown' });
    }

    if (!HANDLED_TYPES.has(parsed.type)) {
      stats.unknownPackets += 1;
      return Object.freeze({ applied: false, reason: 'unsupported-type', type: parsed.type });
    }

    const result = applyMessage(parsed);
    if (result.applied) {
      stats.appliedPackets += 1;
    } else {
      stats.rejectedPackets += 1;
    }
    return result;
  }

  function openPage(pageId) {
    const res = applyMessage({ type: 'OpenHolocronToPageMessage', page: pageId });
    if (!res.applied) return Object.freeze({ applied: false, page: null, reason: res.reason });
    const page = sanitizeSafeString(pageId, limits.maxStringLength, { allowEmpty: false });
    return Object.freeze({ applied: true, page });
  }

  function closeHolocron() {
    return applyMessage({ type: 'CloseHolocronMessage' });
  }

  function setHudEnabled(element, enabled, blinkTime = 0) {
    return applyMessage({
      type: 'NewbieTutorialEnableHudElement',
      name: element,
      enable: enabled,
      blinkTime,
    });
  }

  function highlightElement(element, active) {
    const safeName = sanitizeSafeString(element, limits.maxStringLength, { allowEmpty: false });
    if (safeName === null) {
      stats.rejectedMessages += 1;
      return Object.freeze({ applied: false, reason: 'invalid-widget-path' });
    }
    const isActive = Boolean(active);
    const hlSeq = nextSeq();
    if (isActive) {
      setBoundedMap(
        activeHighlights,
        safeName,
        {
          element: safeName,
          widgetPath: safeName,
          active: true,
          time: 0,
          remaining: 0,
          source: 'local',
          seq: hlSeq,
        },
        limits.maxHighlights,
      );
    } else {
      activeHighlights.delete(safeName);
    }
    stats.appliedMessages += 1;
    notify();
    return Object.freeze({ applied: true, element: safeName, active: isActive });
  }

  function setToolbarElement(slot, cmd, objectId = '-1') {
    return applyMessage({
      type: 'NewbieTutorialSetToolbarElement',
      slot,
      commandName: cmd,
      object: objectId,
    });
  }

  function skipCutscene() {
    if (!activeCutscene) {
      return Object.freeze({ skipped: false, reason: 'no-active-cutscene' });
    }
    const skipSeq = nextSeq();
    const skippedCutscene = Object.freeze({
      cutSceneName: activeCutscene.cutSceneName,
      status: 'skipped',
      seq: skipSeq,
    });
    pushBounded(cutsceneHistory, skippedCutscene, limits.maxCutsceneHistory);
    skippedCutscenes += 1;

    let nextCutscene = null;
    if (cutsceneQueue.length > 0) {
      const dequeued = cutsceneQueue.shift();
      activeCutscene = { cutSceneName: dequeued.cutSceneName, state: 'playing', seq: skipSeq };
      playedCutscenes += 1;
      nextCutscene = Object.freeze({ ...activeCutscene });
    } else {
      activeCutscene = null;
    }

    notify();
    return Object.freeze({
      skipped: true,
      skippedCutscene,
      nextCutscene,
    });
  }

  function buildTutorialRequest(id) {
    const request = sanitizeSafeString(id, limits.maxStringLength, { allowEmpty: false });
    if (request === null) {
      throw new TypeError('buildTutorialRequest requires a non-empty safe string id');
    }
    const encoded = encodeNewbieTutorialRequest({ request });
    const packet = Uint8Array.from(encoded);
    model.apply({ type: 'NewbieTutorialRequest', request });
    const stepSeq = nextSeq();
    recordStep(request, 'outbound', 'requested', stepSeq);
    notify();
    return packet;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (listeners.size >= limits.maxSubscribers && !listeners.has(fn)) {
      throw new RangeError('subscriber limit exceeded');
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
    initState();
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    openPage,
    closeHolocron,
    setHudEnabled,
    highlightElement,
    setToolbarElement,
    skipCutscene,
    buildTutorialRequest,
    getSnapshot,
    subscribe,
    reset,
  });
}

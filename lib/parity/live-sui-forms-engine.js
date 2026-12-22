// Live SUI Forms Engine & Dynamic Dialog runtime.
// Pure, zero-host-path ESM (browser/Node-safe, Uint8Array-only, no DOM globals).
// Reuses sui-page-model.js, core-world-messages.js, controller-wave{3,6,7}.js,
// and lib/parity/index.js dispatchers.

import { opcode, Reader, LoginError } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
} from './index.js';
import {
  SuiPageState,
  SUI_COMMAND_TYPES,
  isWithinRange,
  MAX_SANE_COORDINATE,
} from './sui-page-model.js';
import {
  encodeSuiEventNotification,
} from './core-world-messages.js';
import { CONTROLLER_WAVE3_CODES } from './controller-wave3.js';
import { CONTROLLER_WAVE6_CODES } from './controller-wave6.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';

export const SUI_FORM_KINDS = Object.freeze({
  MESSAGEBOX: 'messagebox',
  LISTBOX: 'listbox',
  INPUTBOX: 'inputbox',
  TRANSFERBOX: 'transferbox',
  COLORPICKER: 'colorpicker',
  CUSTOM: 'custom',
});

export const SUI_FORM_CM_CODES = Object.freeze({
  CM_formDataForEdit: CONTROLLER_WAVE7_CODES.CM_formDataForEdit, // 1000
  CM_createSaga: CONTROLLER_WAVE3_CODES.CM_createSaga, // 1244
  CM_openRatingWindow: CONTROLLER_WAVE6_CODES.CM_openRatingWindow, // 1245
  CM_ratingFinished: CONTROLLER_WAVE6_CODES.CM_ratingFinished, // 1246
});

export const SUI_ENGINE_LIMITS = Object.freeze({
  maxPages: 64,
  maxWidgets: 256,
  maxPropertiesPerWidget: 64,
  maxDataItemsPerSource: 512,
  maxDataSources: 128,
  maxSubscriptions: 64,
  maxCommandsPerPage: 1024,
  maxWarnings: 64,
  maxDraftProperties: 128,
  maxHistory: 32,
  maxStringLength: 2048,
  maxSubscribers: 64,
});

const MAX_LIMIT_CAPS = Object.freeze({
  maxPages: 256,
  maxWidgets: 512,
  maxPropertiesPerWidget: 256,
  maxDataItemsPerSource: 1024,
  maxDataSources: 256,
  maxSubscriptions: 128,
  maxCommandsPerPage: 2048,
  maxWarnings: 128,
  maxDraftProperties: 512,
  maxHistory: 128,
  maxStringLength: 8192,
});

const SUPPORTED_SUI_WIRE_TYPES = new Set([
  'SuiCreatePageMessage',
  'SuiUpdatePageMessage',
  'SuiForceClosePage',
  'SuiEventNotification',
]);

const SUPPORTED_CM_SET = new Set([
  SUI_FORM_CM_CODES.CM_formDataForEdit,
  SUI_FORM_CM_CODES.CM_createSaga,
  SUI_FORM_CM_CODES.CM_openRatingWindow,
  SUI_FORM_CM_CODES.CM_ratingFinished,
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const INT32_MIN = -0x80000000;
const INT32_MAX = 0x7fffffff;
const DEFAULT_SYNTHETIC_PAGE_BASE = 0x10000000;
const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

const KNOWN_PROPERTY_NAMES = new Set([
  'text',
  'localtext',
  'value',
  'selectedrow',
  'selectedindex',
  'currentinput',
  'inputtext',
  'maxinputlength',
  'color',
  'selectedcolor',
  'slidervalue',
  'inputfrom',
  'inputto',
  'txtinputfrom',
  'txtinputto',
  'checked',
  'enabled',
  'visible',
  'tooltip',
  'maximum',
  'minimum',
  'range',
  'ratio',
  'location',
  'size',
]);

function asOptions(input) {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {};
}

function clampPositiveInt(value, fallback, max) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError('limit must be a positive integer');
  }
  return Math.min(value, max);
}

function isInt32(value) {
  return Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX;
}

function isForbiddenKey(key) {
  if (typeof key !== 'string') return true;
  const trimmed = key.trim();
  return FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(trimmed) || FORBIDDEN_KEYS.has(trimmed.toLowerCase());
}

function isSafeWidgetPath(path) {
  if (typeof path !== 'string') return false;
  const trimmed = path.trim();
  if (!trimmed || trimmed.length > 256) return false;
  const parts = trimmed.split(/[.:\s]+/);
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] && isForbiddenKey(parts[i])) return false;
  }
  return true;
}

function sanitizeText(value, maxLen = SUI_ENGINE_LIMITS.maxStringLength) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('Value must be a finite number');
    return String(value);
  }
  if (typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (typeof value !== 'string') {
    throw new TypeError('Value must be a string, finite number, boolean, or bigint');
  }
  const well = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = well.replace(CONTROL_CHAR_RE, '');
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeOptionalString(value, maxLen = SUI_ENGINE_LIMITS.maxStringLength) {
  if (typeof value !== 'string') return '';
  const well = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  const cleaned = well.replace(CONTROL_CHAR_RE, '');
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function isValidByteView(bytes) {
  if (!(bytes instanceof Uint8Array)) return false;
  try {
    return !bytes.buffer?.detached;
  } catch {
    return false;
  }
}

function isValidCoord(v) {
  return (
    v &&
    typeof v === 'object' &&
    Number.isFinite(v.x) &&
    Number.isFinite(v.y) &&
    Number.isFinite(v.z)
  );
}

function isLocationSet(loc) {
  return (
    isValidCoord(loc) &&
    loc.x < MAX_SANE_COORDINATE &&
    loc.y < MAX_SANE_COORDINATE &&
    loc.z < MAX_SANE_COORDINATE
  );
}

function distance3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i]);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]]);
  }
  return Object.freeze(value);
}

function getWidgetProp(widget, propNameLower) {
  if (!widget || !Array.isArray(widget.properties)) return undefined;
  for (let i = 0; i < widget.properties.length; i += 1) {
    const entry = widget.properties[i];
    if (entry && entry.name === propNameLower) return entry.value;
  }
  return undefined;
}

function parseFiniteNumberOr(raw, fallback) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (typeof raw !== 'string' || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseWidgetPathAndProp(rawPath, page) {
  const sepIdx = rawPath.indexOf('::');
  if (sepIdx > 0) {
    const path = rawPath.slice(0, sepIdx).trim();
    const prop = rawPath.slice(sepIdx + 2).trim();
    if (!isSafeWidgetPath(path) || isForbiddenKey(prop) || !prop) {
      throw new TypeError('Invalid widget path or property name');
    }
    return { widgetPath: path, propName: prop };
  }
  const dotIdx = rawPath.lastIndexOf('.');
  if (dotIdx > 0) {
    const base = rawPath.slice(0, dotIdx);
    const tail = rawPath.slice(dotIdx + 1);
    const tailLower = tail.toLowerCase();
    if (KNOWN_PROPERTY_NAMES.has(tailLower)) {
      const snap = page.snapshot();
      const baseExists = snap.widgets.some((w) => w.path === base);
      const fullExists = snap.widgets.some((w) => w.path === rawPath);
      if (baseExists || !fullExists) {
        return { widgetPath: base, propName: tail };
      }
    }
  }
  return { widgetPath: rawPath, propName: 'Text' };
}

function splitNamePropFallback(key) {
  const sepIdx = key.indexOf('::');
  if (sepIdx > 0) {
    return {
      widgetName: key.slice(0, sepIdx),
      propName: key.slice(sepIdx + 2),
    };
  }
  return { widgetName: key, propName: null };
}

function resolveButtonKind(textOrPath) {
  const s = String(textOrPath || '').toLowerCase();
  if (s.includes('cancel') || s.includes('close') || s.includes('abort') || s.includes('btnno') || s === 'no') {
    return 'cancel';
  }
  if (s.includes('ok') || s.includes('accept') || s.includes('submit') || s.includes('btnyes') || s === 'yes' || s.includes('finish') || s.includes('save')) {
    return 'ok';
  }
  return 'custom';
}

export function classifySuiPageKind(pageName, widgets = []) {
  const name = typeof pageName === 'string' ? pageName.toLowerCase() : '';
  if (name.includes('messagebox') || name.includes('msgbox')) return SUI_FORM_KINDS.MESSAGEBOX;
  if (name.includes('listbox')) return SUI_FORM_KINDS.LISTBOX;
  if (name.includes('inputbox') || name.includes('textbox')) return SUI_FORM_KINDS.INPUTBOX;
  if (name.includes('transfer')) return SUI_FORM_KINDS.TRANSFERBOX;
  if (name.includes('colorpicker') || name.includes('color_picker') || name.includes('palette')) {
    return SUI_FORM_KINDS.COLORPICKER;
  }

  if (Array.isArray(widgets)) {
    let hasList = false;
    let hasInput = false;
    let hasTransfer = false;
    let hasColor = false;
    for (let i = 0; i < widgets.length; i += 1) {
      const w = widgets[i];
      const p = String(w?.path || '').toLowerCase();
      const t = String(w?.type || '').toLowerCase();
      if (p.includes('transaction.txtinput') || p.includes('transfer') || t.includes('slider')) {
        hasTransfer = true;
      }
      if (p.includes('colorpicker') || p.includes('colpicker') || t.includes('color')) {
        hasColor = true;
      }
      if (p.includes('list.lstlist') || t.includes('listbox') || (Array.isArray(w?.dataItems) && w.dataItems.length > 0)) {
        hasList = true;
      }
      if (p.includes('txtinput') || t.includes('textbox')) {
        hasInput = true;
      }
    }
    if (hasTransfer) return SUI_FORM_KINDS.TRANSFERBOX;
    if (hasColor) return SUI_FORM_KINDS.COLORPICKER;
    if (hasList) return SUI_FORM_KINDS.LISTBOX;
    if (hasInput) return SUI_FORM_KINDS.INPUTBOX;
  }

  return SUI_FORM_KINDS.CUSTOM;
}

function parseObjControllerEnvelope(bytes) {
  if (bytes.byteLength < 6) {
    return null;
  }
  const r = new Reader(bytes);
  const members = r.u16();
  const cmd = r.u32();
  if (members !== 5 || cmd !== OPCODE_OBJ_CONTROLLER) {
    return null;
  }
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
    throw new LoginError('protocol');
  }
  const flags = r.u32();
  const code = r.int();
  const target = r.id();
  const value = r.float();
  if (!SUPPORTED_CM_SET.has(code)) {
    return {
      type: 'ObjControllerMessage',
      flags,
      code,
      target,
      value,
      supported: false,
      payload: null,
    };
  }
  const payload = parseParityControllerPayload(code, r);
  if (r.pos !== bytes.byteLength) {
    throw new LoginError('protocol');
  }
  return {
    type: 'ObjControllerMessage',
    flags,
    code,
    target,
    value,
    supported: true,
    payload: payload ?? null,
  };
}

function extractPageView(entry, selectedPageId) {
  const raw = entry.page.snapshot();
  const kind = entry.kindOverride ?? classifySuiPageKind(raw.pageName, raw.widgets);

  let prompt = '';
  const listItems = [];
  const inputFields = [];
  const transferControls = [];
  let colorPicker = null;
  const buttons = [];
  const seenButtons = new Set();

  for (let i = 0; i < raw.widgets.length; i += 1) {
    const w = raw.widgets[i];
    const pLower = w.path.toLowerCase();
    const tLower = String(w.type || '').toLowerCase();
    const textVal = getWidgetProp(w, 'text') ?? getWidgetProp(w, 'localtext') ?? '';

    if (!prompt && (pLower.includes('lblprompt') || pLower.includes('prompt.lbl') || pLower.endsWith('.prompt'))) {
      prompt = sanitizeOptionalString(textVal);
    }

    if (Array.isArray(w.dataItems) && w.dataItems.length > 0) {
      for (let j = 0; j < w.dataItems.length; j += 1) {
        const item = w.dataItems[j];
        listItems.push({
          sourcePath: w.path,
          index: j,
          name: sanitizeOptionalString(item.name, 128),
          value: sanitizeOptionalString(item.value, 512),
        });
      }
    }

    const isTransferPath = pLower.includes('transaction.txtinput') || pLower.includes('transfer') || tLower.includes('slider');
    const isColorPath = pLower.includes('colorpicker') || pLower.includes('colpicker') || tLower.includes('color');
    const isInputPath = !isTransferPath && !isColorPath && (
      pLower.includes('txtinput') ||
      pLower.includes('txtdata') ||
      pLower.includes('txtrating') ||
      tLower.includes('textbox') ||
      tLower.includes('textarea')
    );
    const isButtonPath = tLower.includes('button') || pLower.endsWith('.btnok') || pLower.endsWith('.btncancel') ||
      pLower.endsWith('.btnyes') || pLower.endsWith('.btnno') || pLower === 'btnok' || pLower === 'btncancel';

    if (isTransferPath) {
      const min = parseFiniteNumberOr(getWidgetProp(w, 'minimum'), 0);
      const max = Math.max(min + 1, parseFiniteNumberOr(getWidgetProp(w, 'maximum'), 100));
      const valRaw = getWidgetProp(w, 'value') ?? getWidgetProp(w, 'slidervalue') ?? textVal;
      const value = Math.min(max, Math.max(min, parseFiniteNumberOr(valRaw, min)));
      const ratio = parseFiniteNumberOr(getWidgetProp(w, 'ratio'), 1);
      transferControls.push({
        path: w.path,
        label: sanitizeOptionalString(w.name || w.path, 128),
        value,
        min,
        max,
        ratio,
      });
    } else if (isColorPath) {
      const val = sanitizeOptionalString(getWidgetProp(w, 'selectedcolor') ?? getWidgetProp(w, 'color') ?? textVal, 64);
      const max = Math.max(1, parseFiniteNumberOr(getWidgetProp(w, 'maximum'), 255));
      colorPicker = {
        path: w.path,
        label: sanitizeOptionalString(w.name || 'Color', 64),
        value: val || '0',
        max,
      };
    } else if (isInputPath) {
      const maxLen = Math.max(1, Math.min(4096, Math.trunc(parseFiniteNumberOr(getWidgetProp(w, 'maxinputlength'), 512))));
      const draftVal = entry.draftProperties.get(w.path);
      inputFields.push({
        path: w.path,
        label: sanitizeOptionalString(w.name || w.path, 128),
        value: draftVal !== undefined ? draftVal : sanitizeOptionalString(textVal),
        maxLength: maxLen,
        multiline: tLower.includes('textarea') || pLower.includes('txtdata'),
      });
    }

    if (isButtonPath && !seenButtons.has(w.path)) {
      seenButtons.add(w.path);
      const btnKind = resolveButtonKind(w.path);
      const label = sanitizeOptionalString(textVal, 64) || (btnKind === 'ok' ? 'OK' : btnKind === 'cancel' ? 'Cancel' : w.name || 'Action');
      const sub = raw.subscriptions.find((s) => s.targetWidget.toLowerCase() === pLower);
      buttons.push({
        path: w.path,
        label,
        kind: btnKind,
        eventIndex: sub ? sub.eventSubscriptionIndex : null,
      });
    }
  }

  // Ensure subscriptions referencing button callbacks appear as buttons too.
  for (let i = 0; i < raw.subscriptions.length; i += 1) {
    const sub = raw.subscriptions[i];
    if (seenButtons.has(sub.targetWidget)) continue;
    const targetLower = sub.targetWidget.toLowerCase();
    if (targetLower === 'this' || targetLower.includes('lstlist')) continue;
    seenButtons.add(sub.targetWidget);
    const btnKind = resolveButtonKind(`${sub.targetWidget} ${sub.callback}`);
    buttons.push({
      path: sub.targetWidget,
      label: btnKind === 'ok' ? 'OK' : btnKind === 'cancel' ? 'Cancel' : sanitizeOptionalString(sub.callback || sub.targetWidget, 64),
      kind: btnKind,
      eventIndex: sub.eventSubscriptionIndex,
    });
  }

  // Ensure standard OK/Cancel buttons exist for UI interaction even on minimal pages.
  if (!buttons.some((b) => b.kind === 'ok')) {
    buttons.push({
      path: 'btnOk',
      label: 'OK',
      kind: 'ok',
      eventIndex: raw.subscriptions.length > 0 ? 0 : null,
    });
  }
  if (!buttons.some((b) => b.kind === 'cancel')) {
    buttons.push({
      path: 'btnCancel',
      label: 'Cancel',
      kind: 'cancel',
      eventIndex: raw.subscriptions.length > 1 ? 1 : 0,
    });
  }

  return {
    pageId: raw.pageId,
    pageName: raw.pageName,
    kind,
    sourceType: entry.sourceType,
    title: sanitizeOptionalString(raw.title ?? '', 256) || raw.pageName,
    prompt,
    autosave: raw.autosave,
    sound: raw.sound,
    associatedObjectId: raw.associatedObjectId,
    associatedLocation: {
      x: raw.associatedLocation.x,
      y: raw.associatedLocation.y,
      z: raw.associatedLocation.z,
    },
    maxRangeFromObject: raw.maxRangeFromObject,
    createdAtMs: raw.createdAtMs,
    updatedAtMs: raw.updatedAtMs,
    widgets: raw.widgets,
    listItems,
    inputFields,
    transferControls,
    colorPicker,
    buttons,
    draftProperties: Array.from(entry.draftProperties.entries(), ([path, value]) => ({ path, value })),
    subscriptions: raw.subscriptions,
    warnings: raw.warnings,
    rangeStatus: {
      checked: entry.rangeStatus.checked,
      inRange: entry.rangeStatus.inRange,
      outOfRange: entry.rangeStatus.outOfRange,
      distance: entry.rangeStatus.distance,
      maxRange: entry.rangeStatus.maxRange,
      reason: entry.rangeStatus.reason,
    },
    isSelected: raw.pageId === selectedPageId,
  };
}

export function createSuiFormsEngineRuntime(opts = {}) {
  const options = asOptions(opts);
  const limits = {
    maxPages: clampPositiveInt(options.maxPages, SUI_ENGINE_LIMITS.maxPages, MAX_LIMIT_CAPS.maxPages),
    maxWidgets: clampPositiveInt(options.maxWidgets, SUI_ENGINE_LIMITS.maxWidgets, MAX_LIMIT_CAPS.maxWidgets),
    maxPropertiesPerWidget: clampPositiveInt(options.maxPropertiesPerWidget, SUI_ENGINE_LIMITS.maxPropertiesPerWidget, MAX_LIMIT_CAPS.maxPropertiesPerWidget),
    maxDataItemsPerSource: clampPositiveInt(options.maxDataItemsPerSource, SUI_ENGINE_LIMITS.maxDataItemsPerSource, MAX_LIMIT_CAPS.maxDataItemsPerSource),
    maxDataSources: clampPositiveInt(options.maxDataSources, SUI_ENGINE_LIMITS.maxDataSources, MAX_LIMIT_CAPS.maxDataSources),
    maxSubscriptions: clampPositiveInt(options.maxSubscriptions, SUI_ENGINE_LIMITS.maxSubscriptions, MAX_LIMIT_CAPS.maxSubscriptions),
    maxCommandsPerPage: clampPositiveInt(options.maxCommandsPerPage, SUI_ENGINE_LIMITS.maxCommandsPerPage, MAX_LIMIT_CAPS.maxCommandsPerPage),
    maxWarnings: clampPositiveInt(options.maxWarnings, SUI_ENGINE_LIMITS.maxWarnings, MAX_LIMIT_CAPS.maxWarnings),
    maxDraftProperties: clampPositiveInt(options.maxDraftProperties, SUI_ENGINE_LIMITS.maxDraftProperties, MAX_LIMIT_CAPS.maxDraftProperties),
    maxHistory: clampPositiveInt(options.maxHistory, SUI_ENGINE_LIMITS.maxHistory, MAX_LIMIT_CAPS.maxHistory),
    maxStringLength: clampPositiveInt(options.maxStringLength, SUI_ENGINE_LIMITS.maxStringLength, MAX_LIMIT_CAPS.maxStringLength),
  };
  const closeOnSubmit = options.closeOnSubmit === true;
  const clock = typeof options.clock === 'function' ? options.clock : () => 0;
  const syntheticBase = isInt32(options.syntheticPageIdBase) && options.syntheticPageIdBase > 0
    ? options.syntheticPageIdBase
    : DEFAULT_SYNTHETIC_PAGE_BASE;

  let pages = new Map(); // pageId -> entry
  let selectedPageId = null;
  let lastPlayerPos = isValidCoord(options.playerPosition)
    ? { x: options.playerPosition.x, y: options.playerPosition.y, z: options.playerPosition.z }
    : null;
  let lastSubmit = null;
  let lastRating = null;
  let lastSaga = null;
  let lastFormEdit = null;
  let history = [];
  let packetCount = 0;
  let messageCount = 0;
  let syntheticSeq = 0;
  let updatedAtMs = 0;
  const listeners = new Set();

  function readNow() {
    const t = clock();
    return typeof t === 'number' && Number.isFinite(t) ? t : 0;
  }

  function pushHistory(record) {
    history.push(record);
    while (history.length > limits.maxHistory) {
      history.shift();
    }
  }

  function allocSyntheticPageId() {
    let candidate = syntheticBase + syntheticSeq;
    syntheticSeq += 1;
    if (!isInt32(candidate) || candidate <= 0) {
      syntheticSeq = 1;
      candidate = syntheticBase;
    }
    while (pages.has(candidate)) {
      candidate += 1;
      if (!isInt32(candidate) || candidate <= 0) candidate = syntheticBase;
    }
    return candidate;
  }

  function computeRangeStatus(page, playerPos, rangeOpts = {}) {
    const snap = page.snapshot();
    const maxRange = typeof snap.maxRangeFromObject === 'number' && Number.isFinite(snap.maxRangeFromObject)
      ? snap.maxRangeFromObject
      : 0;
    if (maxRange <= 0) {
      return {
        checked: true,
        inRange: true,
        outOfRange: false,
        distance: isValidCoord(playerPos) && isLocationSet(snap.associatedLocation)
          ? Math.round(distance3(playerPos, snap.associatedLocation) * 1000) / 1000
          : null,
        maxRange,
        reason: null,
      };
    }
    if (!isValidCoord(playerPos)) {
      return {
        checked: true,
        inRange: false,
        outOfRange: true,
        distance: null,
        maxRange,
        reason: 'invalid_position',
      };
    }
    const inRange = isWithinRange(playerPos, page, rangeOpts);
    let distance = null;
    let reason = null;
    if (rangeOpts.objectPosition === null && snap.associatedObjectId && snap.associatedObjectId !== '0') {
      reason = 'object_lost';
    } else if (isValidCoord(rangeOpts.objectPosition)) {
      const radius = Number.isFinite(rangeOpts.appearanceRadius) && rangeOpts.appearanceRadius > 0
        ? rangeOpts.appearanceRadius
        : 0;
      distance = Math.max(0, Math.round((distance3(playerPos, rangeOpts.objectPosition) - radius) * 1000) / 1000);
      if (!inRange) reason = 'out_of_range';
    } else if (isLocationSet(snap.associatedLocation)) {
      distance = Math.round(distance3(playerPos, snap.associatedLocation) * 1000) / 1000;
      if (!inRange) reason = 'out_of_range';
    } else if (!inRange) {
      reason = 'out_of_range';
    }
    return {
      checked: true,
      inRange,
      outOfRange: !inRange,
      distance,
      maxRange,
      reason,
    };
  }

  function upsertPage(pageData, sourceType = 'sui', kindOverride = null) {
    const nowMs = readNow();
    const page = new SuiPageState(pageData, { limits, nowMs });
    const entry = {
      page,
      sourceType,
      kindOverride,
      draftProperties: new Map(),
      rangeStatus: lastPlayerPos
        ? computeRangeStatus(page, lastPlayerPos)
        : {
          checked: false,
          inRange: true,
          outOfRange: false,
          distance: null,
          maxRange: page.maxRangeFromObject,
          reason: null,
        },
    };
    if (pages.has(pageData.pageId)) {
      pages.delete(pageData.pageId);
    }
    pages.set(pageData.pageId, entry);
    while (pages.size > limits.maxPages) {
      const oldestId = pages.keys().next().value;
      pages.delete(oldestId);
      if (selectedPageId === oldestId) {
        selectedPageId = null;
      }
    }
    selectedPageId = pageData.pageId;
    updatedAtMs = nowMs;
    return entry;
  }

  function buildSnapshot() {
    const pageOrder = Array.from(pages.keys());
    const pageViews = [];
    let outOfRangeCount = 0;
    for (let i = 0; i < pageOrder.length; i += 1) {
      const entry = pages.get(pageOrder[i]);
      if (!entry) continue;
      const view = extractPageView(entry, selectedPageId);
      if (view.rangeStatus.outOfRange) outOfRangeCount += 1;
      pageViews.push(view);
    }
    const selectedPage = pageViews.find((p) => p.pageId === selectedPageId) ?? null;
    return deepFreeze({
      pages: pageViews,
      pageOrder,
      pageCount: pageViews.length,
      selectedPageId,
      selectedPage,
      outOfRangeCount,
      lastSubmit: lastSubmit ? { ...lastSubmit, subscribedProperties: [...lastSubmit.subscribedProperties] } : null,
      lastRating: lastRating ? { ...lastRating } : null,
      lastSaga: lastSaga ? { ...lastSaga } : null,
      lastFormEdit: lastFormEdit ? { ...lastFormEdit } : null,
      history: history.map((item) => ({ ...item })),
      packetCount,
      messageCount,
      updatedAtMs,
    });
  }

  function notify() {
    if (listeners.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...listeners]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime remains stable.
      }
    }
  }

  function removePageInternal(pageId, reason) {
    const existed = pages.delete(pageId);
    if (!existed) return false;
    if (selectedPageId === pageId) {
      const remaining = Array.from(pages.keys());
      selectedPageId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
    }
    const nowMs = readNow();
    updatedAtMs = nowMs;
    pushHistory({ kind: 'close', pageId, reason, atMs: nowMs });
    return true;
  }

  function handleFormDataForEdit(payload) {
    const id = typeof payload.id === 'string' ? sanitizeOptionalString(payload.id, 32) : '0';
    const text = sanitizeOptionalString(payload.text, limits.maxStringLength);
    const pageId = allocSyntheticPageId();
    const commands = [
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['bg.caption.lblTitle', 'Text'], parametersWide: [`Form Edit (${id})`] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['form', 'TextArea', 'txtData'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['form.txtData', 'Text'], parametersWide: [text] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['', 'Button', 'btnOk'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['btnOk', 'Text'], parametersWide: ['Save'] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['', 'Button', 'btnCancel'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['btnCancel', 'Text'], parametersWide: ['Cancel'] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnOk', '1', 'onFormEditOk', 'form.txtData', 'Text'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnCancel', '1', 'onFormEditCancel'], parametersWide: [] },
    ];
    upsertPage({
      pageId,
      pageName: 'Script.formEdit',
      commands,
      associatedObjectId: id,
      associatedLocation: { x: 0, y: 0, z: 0 },
      maxRangeFromObject: 0,
    }, 'CM_formDataForEdit', SUI_FORM_KINDS.CUSTOM);
    const nowMs = readNow();
    lastFormEdit = { id, text, pageId, atMs: nowMs };
    pushHistory({ kind: 'CM_formDataForEdit', pageId, id, atMs: nowMs });
    return { applied: true, type: 'CM_formDataForEdit', code: SUI_FORM_CM_CODES.CM_formDataForEdit, pageId };
  }

  function handleCreateSaga(payload) {
    const questName = sanitizeOptionalString(payload.questName, 256);
    const questDescription = sanitizeOptionalString(payload.questDescription, limits.maxStringLength);
    const rewards = sanitizeOptionalString(payload.rewards, 512);
    const recipe = payload.recipe === true;
    const recipeOID = typeof payload.recipeOID === 'string' ? sanitizeOptionalString(payload.recipeOID, 32) : '0';
    const shareAmount = isInt32(payload.shareAmount) ? payload.shareAmount : 0;
    const tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
    const pageId = allocSyntheticPageId();
    const commands = [
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['bg.caption.lblTitle', 'Text'], parametersWide: [questName || 'Create Saga'] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['Prompt.lblPrompt', 'Text'], parametersWide: [questDescription] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['List', 'ListBox', 'lstTasks'], parametersWide: [] },
    ];
    const maxTasks = Math.min(tasks.length, limits.maxDataItemsPerSource);
    for (let i = 0; i < maxTasks; i += 1) {
      const t = tasks[i];
      if (!t || typeof t !== 'object') continue;
      const taskType = Number.isInteger(t.taskType) ? t.taskType : 0;
      const params = Array.isArray(t.parameters)
        ? t.parameters.map((p) => sanitizeOptionalString(p, 128)).join(', ')
        : '';
      commands.push({
        type: SUI_COMMAND_TYPES.SCT_addDataItem,
        parametersNarrow: ['List.lstTasks', String(i)],
        parametersWide: [`Task #${taskType}${params ? `: ${params}` : ''}`],
      });
    }
    commands.push(
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['Saga', 'TextBox', 'txtInputRewards'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['Saga.txtInputRewards', 'Text'], parametersWide: [rewards] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['this', 'recipe'], parametersWide: [recipe ? 'true' : 'false'] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['this', 'recipeOID'], parametersWide: [recipeOID] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['this', 'shareAmount'], parametersWide: [String(shareAmount)] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnOk', '1', 'onCreateSagaOk', 'Saga.txtInputRewards', 'Text'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnCancel', '1', 'onCreateSagaCancel'], parametersWide: [] },
    );
    upsertPage({
      pageId,
      pageName: 'Script.sagaEditor',
      commands,
      associatedObjectId: recipeOID,
      associatedLocation: { x: 0, y: 0, z: 0 },
      maxRangeFromObject: 0,
    }, 'CM_createSaga', SUI_FORM_KINDS.CUSTOM);
    const nowMs = readNow();
    lastSaga = { questName, questDescription, taskCount: maxTasks, rewards, recipe, recipeOID, shareAmount, pageId };
    pushHistory({ kind: 'CM_createSaga', pageId, questName, taskCount: maxTasks, atMs: nowMs });
    return { applied: true, type: 'CM_createSaga', code: SUI_FORM_CM_CODES.CM_createSaga, pageId };
  }

  function handleOpenRatingWindow(payload) {
    const title = sanitizeOptionalString(payload.title, 256) || 'Rate Experience';
    const description = sanitizeOptionalString(payload.description, limits.maxStringLength);
    const pageId = allocSyntheticPageId();
    const commands = [
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['bg.caption.lblTitle', 'Text'], parametersWide: [title] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['Prompt.lblPrompt', 'Text'], parametersWide: [description] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['transaction', 'Slider', 'txtInputRating'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['transaction.txtInputRating', 'Minimum'], parametersWide: ['1'] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['transaction.txtInputRating', 'Maximum'], parametersWide: ['5'] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['transaction.txtInputRating', 'Value'], parametersWide: ['5'] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnOk', '1', 'onRatingOk', 'transaction.txtInputRating', 'Value'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnCancel', '1', 'onRatingCancel'], parametersWide: [] },
    ];
    upsertPage({
      pageId,
      pageName: 'Script.ratingWindow',
      commands,
      associatedObjectId: '0',
      associatedLocation: { x: 0, y: 0, z: 0 },
      maxRangeFromObject: 0,
    }, 'CM_openRatingWindow', SUI_FORM_KINDS.CUSTOM);
    const nowMs = readNow();
    pushHistory({ kind: 'CM_openRatingWindow', pageId, title, atMs: nowMs });
    return { applied: true, type: 'CM_openRatingWindow', code: SUI_FORM_CM_CODES.CM_openRatingWindow, pageId };
  }

  function handleRatingFinished(payload) {
    const rawValue = payload.value;
    if (typeof rawValue !== 'number' || !Number.isFinite(rawValue) || !Number.isInteger(rawValue)) {
      return { applied: false, reason: 'invalid_rating' };
    }
    const nowMs = readNow();
    let closedPageId = null;
    for (const [id, entry] of pages.entries()) {
      if (entry.sourceType === 'CM_openRatingWindow') {
        closedPageId = id;
      }
    }
    if (closedPageId !== null) {
      removePageInternal(closedPageId, 'rating_finished');
    }
    lastRating = { value: rawValue, pageId: closedPageId, atMs: nowMs };
    updatedAtMs = nowMs;
    pushHistory({ kind: 'CM_ratingFinished', value: rawValue, pageId: closedPageId, atMs: nowMs });
    return { applied: true, type: 'CM_ratingFinished', code: SUI_FORM_CM_CODES.CM_ratingFinished, value: rawValue, closedPageId };
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      return { applied: false, reason: 'invalid_message' };
    }
    if (isForbiddenKey(msg.type)) {
      return { applied: false, reason: 'forbidden_key' };
    }

    let result = { applied: false, ignored: true, type: msg.type };
    switch (msg.type) {
      case 'SuiCreatePageMessage': {
        const data = msg.pageData;
        if (!data || !isInt32(data.pageId) || typeof data.pageName !== 'string') {
          return { applied: false, reason: 'invalid_page_data' };
        }
        upsertPage(data, 'sui', null);
        const nowMs = readNow();
        pushHistory({ kind: 'create', pageId: data.pageId, pageName: data.pageName, atMs: nowMs });
        result = { applied: true, type: msg.type, pageId: data.pageId };
        break;
      }

      case 'SuiUpdatePageMessage': {
        const data = msg.pageData;
        if (!data || !isInt32(data.pageId)) {
          return { applied: false, reason: 'invalid_page_data' };
        }
        const entry = pages.get(data.pageId);
        if (!entry) {
          return { applied: false, missing: true, type: msg.type, pageId: data.pageId };
        }
        const nowMs = readNow();
        entry.page.applyPageData(data, { isInitialize: false, nowMs });
        if (lastPlayerPos) {
          entry.rangeStatus = computeRangeStatus(entry.page, lastPlayerPos);
        }
        updatedAtMs = nowMs;
        pushHistory({ kind: 'update', pageId: data.pageId, atMs: nowMs });
        result = { applied: true, type: msg.type, pageId: data.pageId };
        break;
      }

      case 'SuiForceClosePage': {
        if (!isInt32(msg.clientPageId)) {
          return { applied: false, reason: 'invalid_page_id' };
        }
        const closed = removePageInternal(msg.clientPageId, 'force_close');
        result = { applied: true, type: msg.type, pageId: msg.clientPageId, closed };
        break;
      }

      case 'SuiEventNotification': {
        if (!isInt32(msg.pageId)) {
          return { applied: false, reason: 'invalid_page_id' };
        }
        const nowMs = readNow();
        updatedAtMs = nowMs;
        pushHistory({
          kind: 'event_notification',
          pageId: msg.pageId,
          subscribedEventIndex: Number.isInteger(msg.subscribedEventIndex) ? msg.subscribedEventIndex : 0,
          atMs: nowMs,
        });
        result = { applied: true, type: msg.type, pageId: msg.pageId };
        break;
      }

      case 'ObjControllerMessage': {
        if (!msg.payload || typeof msg.payload !== 'object') {
          return { applied: false, ignored: true, code: msg.code ?? null };
        }
        const code = msg.code ?? msg.payload.code;
        if (code === SUI_FORM_CM_CODES.CM_formDataForEdit) {
          result = handleFormDataForEdit(msg.payload);
        } else if (code === SUI_FORM_CM_CODES.CM_createSaga) {
          result = handleCreateSaga(msg.payload);
        } else if (code === SUI_FORM_CM_CODES.CM_openRatingWindow) {
          result = handleOpenRatingWindow(msg.payload);
        } else if (code === SUI_FORM_CM_CODES.CM_ratingFinished) {
          result = handleRatingFinished(msg.payload);
        } else {
          return { applied: false, ignored: true, code: code ?? null };
        }
        break;
      }

      case 'CM_formDataForEdit':
        result = handleFormDataForEdit(msg);
        break;

      case 'CM_createSaga':
        result = handleCreateSaga(msg);
        break;

      case 'CM_openRatingWindow':
        result = handleOpenRatingWindow(msg);
        break;

      case 'CM_ratingFinished':
        result = handleRatingFinished(msg);
        break;

      default:
        return result;
    }

    if (result.applied) {
      messageCount += 1;
      notify();
    }
    return result;
  }

  function applyPacket(bytes) {
    if (!isValidByteView(bytes) || bytes.byteLength < 6) {
      throw new LoginError('protocol');
    }
    const env = parseObjControllerEnvelope(bytes);
    if (env !== null) {
      if (!env.supported) {
        return { applied: false, ignored: true, code: env.code };
      }
      const res = applyMessage(env);
      if (res && res.applied) {
        packetCount += 1;
      }
      return res;
    }
    const parsed = parseParityMessage(bytes);
    if (!parsed || !SUPPORTED_SUI_WIRE_TYPES.has(parsed.type)) {
      return { applied: false, ignored: true, type: parsed?.type ?? null };
    }
    const res = applyMessage(parsed);
    if (res && res.applied) {
      packetCount += 1;
    }
    return res;
  }

  function selectPage(pageId) {
    if (!isInt32(pageId) || !pages.has(pageId)) return false;
    if (selectedPageId === pageId) return true;
    selectedPageId = pageId;
    updatedAtMs = readNow();
    notify();
    return true;
  }

  function setProperty(pageId, widgetPath, value) {
    if (!isInt32(pageId) || !pages.has(pageId)) {
      throw new RangeError(`Unknown SUI pageId: ${String(pageId)}`);
    }
    if (!isSafeWidgetPath(widgetPath)) {
      throw new TypeError('Invalid or forbidden widget path');
    }
    const strVal = sanitizeText(value, limits.maxStringLength);
    const entry = pages.get(pageId);
    const { widgetPath: targetPath, propName } = parseWidgetPathAndProp(widgetPath.trim(), entry.page);
    if (!isSafeWidgetPath(targetPath) || isForbiddenKey(propName)) {
      throw new TypeError('Invalid or forbidden widget property');
    }

    if (!entry.draftProperties.has(targetPath) && entry.draftProperties.size >= limits.maxDraftProperties) {
      const oldestKey = entry.draftProperties.keys().next().value;
      entry.draftProperties.delete(oldestKey);
    }
    entry.draftProperties.set(targetPath, strVal);

    const nowMs = readNow();
    entry.page.applyPageData({
      commands: [{
        type: SUI_COMMAND_TYPES.SCT_setProperty,
        parametersNarrow: [targetPath, propName],
        parametersWide: [strVal],
      }],
    }, { isInitialize: false, nowMs });

    updatedAtMs = nowMs;
    notify();
    return true;
  }

  function resolveOverrides(props) {
    const map = new Map();
    if (props === undefined || props === null) return map;
    if (typeof props !== 'object' || Array.isArray(props)) {
      throw new TypeError('props override must be a plain object');
    }
    const keys = Object.keys(props);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (!Object.hasOwn(props, k)) continue;
      if (isForbiddenKey(k) || !isSafeWidgetPath(k)) {
        throw new TypeError(`Forbidden property override key: ${k}`);
      }
      const val = sanitizeText(props[k], limits.maxStringLength);
      map.set(k, val);
    }
    return map;
  }

  function buildSubmit(pageId, button = 'ok', props = undefined) {
    if (!isInt32(pageId) || !pages.has(pageId)) {
      throw new RangeError(`Unknown SUI pageId: ${String(pageId)}`);
    }
    if (typeof button === 'string' && isForbiddenKey(button)) {
      throw new TypeError('Forbidden button identifier');
    }
    const entry = pages.get(pageId);
    const snap = entry.page.snapshot();
    const overrides = resolveOverrides(props);

    let eventIndex = 0;
    if (typeof button === 'number') {
      if (!Number.isInteger(button) || button < 0 || button >= limits.maxSubscriptions) {
        throw new RangeError(`Invalid button event index: ${String(button)}`);
      }
      eventIndex = button;
    } else if (typeof button === 'string') {
      const targetLower = button.trim().toLowerCase();
      const matched = snap.subscriptions.find((s) =>
        s.targetWidget.toLowerCase() === targetLower ||
        s.callback.toLowerCase() === targetLower,
      );
      if (matched) {
        eventIndex = matched.eventSubscriptionIndex;
      } else {
        const kind = resolveButtonKind(targetLower);
        if (kind === 'cancel') {
          const cancelSub = snap.subscriptions.find((s) => resolveButtonKind(`${s.targetWidget} ${s.callback}`) === 'cancel');
          eventIndex = cancelSub ? cancelSub.eventSubscriptionIndex : (snap.subscriptions.length > 1 ? 1 : 0);
        } else {
          const okSub = snap.subscriptions.find((s) => resolveButtonKind(`${s.targetWidget} ${s.callback}`) === 'ok');
          eventIndex = okSub ? okSub.eventSubscriptionIndex : 0;
        }
      }
    }

    let subscribedProperties = [];
    if (eventIndex >= 0 && eventIndex < snap.subscriptions.length) {
      const response = entry.page.buildEventResponse(eventIndex, (widgetName, propName) => {
        const pairKey = `${widgetName}::${propName}`;
        const dotKey = `${widgetName}.${propName}`;
        if (overrides.has(pairKey)) return overrides.get(pairKey);
        if (overrides.has(dotKey)) return overrides.get(dotKey);
        if (overrides.has(widgetName)) return overrides.get(widgetName);
        if (entry.draftProperties.has(widgetName)) return entry.draftProperties.get(widgetName);
        const stored = entry.page.getProperty(widgetName, propName);
        return stored !== undefined ? stored : undefined;
      });
      subscribedProperties = response.subscribedProperties;
    } else if (overrides.size > 0) {
      subscribedProperties = Array.from(overrides.values());
    } else if (entry.draftProperties.size > 0) {
      subscribedProperties = Array.from(entry.draftProperties.values());
    } else if (typeof button === 'string' && button.trim().length > 0) {
      subscribedProperties = [sanitizeText(button.trim(), 128)];
    }

    // Apply overrides cleanly if any matched draft keys
    for (const [k, v] of overrides.entries()) {
      const { widgetName } = splitNamePropFallback(k);
      if (entry.draftProperties.size < limits.maxDraftProperties || entry.draftProperties.has(widgetName)) {
        entry.draftProperties.set(widgetName, v);
      }
    }

    const packet = encodeSuiEventNotification({
      pageId,
      subscribedEventIndex: eventIndex,
      subscribedProperties,
      baselineCommandCount: subscribedProperties.length,
    });

    const nowMs = readNow();
    lastSubmit = {
      pageId,
      subscribedEventIndex: eventIndex,
      button: typeof button === 'number' ? String(button) : sanitizeOptionalString(button, 64),
      subscribedProperties: [...subscribedProperties],
      byteLength: packet.byteLength,
      atMs: nowMs,
    };
    updatedAtMs = nowMs;
    pushHistory({
      kind: 'submit',
      pageId,
      subscribedEventIndex: eventIndex,
      button: lastSubmit.button,
      atMs: nowMs,
    });

    if (closeOnSubmit) {
      removePageInternal(pageId, 'submitted');
    }
    notify();
    return packet;
  }

  function buildCancel(pageId) {
    return buildSubmit(pageId, 'cancel');
  }

  function checkRange(pageId, playerPos, rangeOpts = {}) {
    if (!isInt32(pageId) || !pages.has(pageId)) {
      return Object.freeze({
        pageId,
        checked: false,
        inRange: false,
        outOfRange: true,
        distance: null,
        maxRange: 0,
        reason: 'missing_page',
      });
    }
    const safeOpts = asOptions(rangeOpts);
    if (isValidCoord(playerPos)) {
      lastPlayerPos = { x: playerPos.x, y: playerPos.y, z: playerPos.z };
    }
    const entry = pages.get(pageId);
    const status = computeRangeStatus(entry.page, playerPos, safeOpts);
    entry.rangeStatus = status;
    updatedAtMs = readNow();
    notify();
    return Object.freeze({
      pageId,
      checked: status.checked,
      inRange: status.inRange,
      outOfRange: status.outOfRange,
      distance: status.distance,
      maxRange: status.maxRange,
      reason: status.reason,
    });
  }

  function closePage(pageId) {
    if (!isInt32(pageId)) return false;
    const closed = removePageInternal(pageId, 'client_close');
    if (closed) notify();
    return closed;
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('Subscriber must be a function');
    }
    if (!listeners.has(fn) && listeners.size >= SUI_ENGINE_LIMITS.maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${SUI_ENGINE_LIMITS.maxSubscribers})`);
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
    pages = new Map();
    selectedPageId = null;
    lastPlayerPos = isValidCoord(options.playerPosition)
      ? { x: options.playerPosition.x, y: options.playerPosition.y, z: options.playerPosition.z }
      : null;
    lastSubmit = null;
    lastRating = null;
    lastSaga = null;
    lastFormEdit = null;
    history = [];
    packetCount = 0;
    messageCount = 0;
    syntheticSeq = 0;
    updatedAtMs = readNow();
    notify();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    selectPage,
    setProperty,
    buildSubmit,
    buildCancel,
    checkRange,
    closePage,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

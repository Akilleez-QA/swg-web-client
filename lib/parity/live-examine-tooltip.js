// Live SWG Examine Window & Tooltip runtime wired to lib/parity/* codecs and models.
// Zero hardcoded host paths, zero credentials, zero Math.random, zero DOM globals.
// Reuses:
//   - lib/login.js (opcode, Reader, LoginError)
//   - lib/parity/index.js (parseParityMessage, parseParityControllerPayload, parseParityObjectMessage)
//   - lib/parity/radial-examine-models.js (ExamineAttributeModel, parseNumericStat, RADIAL_MENU_TYPES)
//   - lib/parity/core-world-messages.js (encodeObjectMenuSelectMessage)
//   - lib/parity/controller-wave6.js (CONTROLLER_WAVE6_CODES: CM_setAttribute, CM_setMaxAttribute)
//   - lib/parity/controller-wave7.js (CONTROLLER_WAVE7_CODES: CM_attributesDirty)
//   - lib/parity/object-baselines.js (OBJECT_TAGS)
//   - lib/parity/object-baselines-ship.js (SHIP_OBJECT_TAGS)

import { opcode, Reader, LoginError } from '../login.js';
import {
  parseParityMessage,
  parseParityControllerPayload,
  parseParityObjectMessage,
} from './index.js';
import {
  ExamineAttributeModel,
  parseNumericStat,
  RADIAL_MENU_TYPES,
} from './radial-examine-models.js';
import { encodeObjectMenuSelectMessage } from './core-world-messages.js';
import { CONTROLLER_WAVE6_CODES } from './controller-wave6.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import { ATTRIBUTES } from './combat-state-rules.js';
import { OBJECT_TAGS } from './object-baselines.js';
import { SHIP_OBJECT_TAGS } from './object-baselines-ship.js';

const OPCODE_OBJ_CONTROLLER = opcode('ObjControllerMessage');
const OPCODE_BASELINES = opcode('BaselinesMessage');
const OPCODE_DELTAS = opcode('DeltasMessage');
const OPCODE_OBJECT_MENU_SELECT = opcode('ObjectMenuSelectMessage::MESSAGE_TYPE');
const OBJ_CONTROLLER_HEADER_BYTES = 26;

export const MAX_PINNED_WINDOWS = 6;
export const DEFAULT_VIEWPORT = Object.freeze({ width: 1280, height: 720 });
export const DEFAULT_TOOLTIP_SIZE = Object.freeze({ width: 280, height: 140 });
const TOOLTIP_MARGIN = 8;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/g;
const SWG_COLOR_TAG_RE = /\\#(?:\.|[0-9a-fA-F]{6}|[a-zA-Z][a-zA-Z0-9_]{0,23})/g;
const STRING_ID_RE = /^@([a-z0-9_./-]{1,64}):([a-z0-9_./-]{1,96})$/i;
const NUMERIC_ID_RE = /^-?[1-9]\d{0,18}$/;
const RANGE_RE = /^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/;

const KNOWN_ATTR_LABELS = new Map([
  ['volume', 'Volume'],
  ['complexity', 'Complexity'],
  ['condition', 'Condition'],
  ['object_name', 'Name'],
  ['crafter', 'Crafted By'],
  ['crafted_by', 'Crafted By'],
  ['serial_number', 'Serial Number'],
  ['cat_wpn_damage.wpn_damage_type', 'Damage Type'],
  ['cat_wpn_damage.wpn_damage_min', 'Min Damage'],
  ['cat_wpn_damage.wpn_damage_max', 'Max Damage'],
  ['cat_wpn_damage.wpn_attack_speed', 'Attack Speed'],
  ['cat_wpn_damage.wpn_range_min', 'Min Range'],
  ['cat_wpn_damage.wpn_range_max', 'Max Range'],
  ['cat_wpn_damage.wpn_damage_radius', 'Damage Radius'],
  ['cat_wpn_damage.wpn_elem_type', 'Elemental Type'],
  ['cat_wpn_damage.wpn_elem_value', 'Elemental Damage'],
  ['cat_wpn_damage.wpn_dps', 'DPS'],
  ['cat_wpn_attack_cost.wpn_attack_cost_health', 'Health Cost'],
  ['cat_wpn_attack_cost.wpn_attack_cost_action', 'Action Cost'],
  ['cat_wpn_other.wpn_accuracy', 'Accuracy'],
  ['wpn_damage_min', 'Min Damage'],
  ['wpn_damage_max', 'Max Damage'],
  ['wpn_attack_speed', 'Attack Speed'],
  ['wpn_range_min', 'Min Range'],
  ['wpn_range_max', 'Max Range'],
  ['wpn_accuracy', 'Accuracy'],
  ['attack_speed', 'Attack Speed'],
  ['min_damage', 'Min Damage'],
  ['max_damage', 'Max Damage'],
  ['min_range', 'Min Range'],
  ['max_range', 'Max Range'],
  ['damage_type', 'Damage Type'],
  ['elemental_type', 'Elemental Type'],
  ['elemental_value', 'Elemental Damage'],
  ['armor_rating', 'Armor Rating'],
  ['armor_eff_kinetic', 'Kinetic Protection'],
  ['armor_eff_energy', 'Energy Protection'],
  ['armor_eff_blast', 'Blast Protection'],
  ['armor_eff_heat', 'Heat Protection'],
  ['armor_eff_cold', 'Cold Protection'],
  ['armor_eff_electric', 'Electricity Protection'],
  ['armor_eff_acid', 'Acid Protection'],
  ['armor_eff_stun', 'Stun Protection'],
  ['armor_eff_lightsaber', 'Lightsaber Protection'],
  ['cat_armor_standard_protection.armor_eff_kinetic', 'Kinetic Protection'],
  ['cat_armor_standard_protection.armor_eff_energy', 'Energy Protection'],
  ['cat_armor_special_protection.armor_eff_blast', 'Blast Protection'],
  ['cat_armor_special_protection.armor_eff_heat', 'Heat Protection'],
  ['cat_armor_special_protection.armor_eff_cold', 'Cold Protection'],
  ['cat_armor_special_protection.armor_eff_electric', 'Electricity Protection'],
  ['cat_armor_special_protection.armor_eff_acid', 'Acid Protection'],
  ['cat_armor_special_protection.armor_eff_stun', 'Stun Protection'],
  ['cat_armor_special_protection.armor_eff_lightsaber', 'Lightsaber Protection'],
  ['max_hit_points', 'Max Hit Points'],
  ['level', 'Level'],
  ['mass', 'Mass'],
  ['max_mass', 'Max Mass'],
  ['chassis_hp', 'Chassis HP'],
  ['quantity', 'Quantity'],
  ['resource_name', 'Resource'],
  ['template_name', 'Template'],
  ['location', 'Location'],
  ['guild', 'Guild'],
  ['faction', 'Faction'],
]);

// Attributes where lower numeric values are strictly better.
const LOWER_IS_BETTER_KEYS = new Set([
  'attack_speed',
  'wpn_attack_speed',
  'cat_wpn_damage.wpn_attack_speed',
  'health_cost',
  'action_cost',
  'cat_wpn_attack_cost.wpn_attack_cost_health',
  'cat_wpn_attack_cost.wpn_attack_cost_action',
  'mass',
  'complexity',
  'volume',
  'decay',
]);

const DAMAGE_TYPE_NAMES = new Map([
  [1, 'Kinetic'],
  [2, 'Energy'],
  [4, 'Blast'],
  [8, 'Stun'],
  [16, 'Restraint'],
  [32, 'Heat'],
  [64, 'Cold'],
  [128, 'Acid'],
  [256, 'Electricity'],
]);

// Attributes.def wire layout (6 attributes: 0=health, 1=constitution, 2=action, 3=stamina, 4=mind, 5=willpower)
const WIRE_ATTRIBUTE_NAMES = Object.freeze([
  'health',
  'constitution',
  'action',
  'stamina',
  'mind',
  'willpower',
]);

// NGE active vital pools exposed in default examine output.
const NGE_VITAL_POOL_INDICES = Object.freeze([
  ATTRIBUTES.Health,
  ATTRIBUTES.Action,
]);
const NGE_VITAL_POOL_INDEX_SET = new Set(NGE_VITAL_POOL_INDICES);

// Legacy Pre-CU keys omitted from default display rows when zero or absent.
const LEGACY_PRECU_ATTR_KEYS = new Set([
  'wpn_wound_chance',
  'cat_wpn_damage.wpn_wound_chance',
  'wpn_attack_cost_mind',
  'cat_wpn_attack_cost.wpn_attack_cost_mind',
  'mind_cost',
  'armor_encumbrance',
  'armor_health_encumbrance',
  'armor_action_encumbrance',
  'armor_mind_encumbrance',
  'cat_armor_encumbrance.armor_health_encumbrance',
  'cat_armor_encumbrance.armor_action_encumbrance',
  'cat_armor_encumbrance.armor_mind_encumbrance',
]);

function isHiddenLegacyAttr(key, value) {
  const lower = String(key ?? '').toLowerCase();
  const dot = lower.lastIndexOf('.');
  const tail = dot >= 0 ? lower.slice(dot + 1) : lower;
  if (!LEGACY_PRECU_ATTR_KEYS.has(lower) && !LEGACY_PRECU_ATTR_KEYS.has(tail)) return false;
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return true;
  const num = Number(trimmed.replace(/%$/, ''));
  return Number.isFinite(num) && num === 0;
}

function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function asOptions(opts) {
  return opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
}

function clampInt(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(Math.floor(value), max));
}

function clampPositiveNumber(value, fallback, min = 1, max = 16384) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(value, max));
}

function roundDelta(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatSignedNumber(value, suffix = '') {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  if (value === 0) return `0${suffix}`;
  const sign = value > 0 ? '+' : '';
  return `${sign}${value}${suffix}`;
}

function normalizeObjectId(value) {
  if (typeof value === 'bigint') {
    return value > 0n && value <= 9223372036854775807n ? value.toString() : null;
  }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return NUMERIC_ID_RE.test(trimmed) && !trimmed.startsWith('-') ? trimmed : null;
  }
  return null;
}

function formatDamageType(value) {
  if (!Number.isInteger(value) || value <= 0) return null;
  const matched = [];
  for (const [bit, label] of DAMAGE_TYPE_NAMES) {
    if (value & bit) matched.push(label);
  }
  return matched.length > 0 ? matched.join(', ') : String(value);
}

// Safely strip SWG inline color escape tags (e.g. \#ff8800, \#pcontrast1, \#.)
// and ASCII control characters. Never parses or renders HTML; markup stays plain text.
export function stripSwgColorTags(raw, maxLen = 512) {
  if (typeof raw !== 'string') return '';
  const safeMax = clampInt(maxLen, 512, 1, 4096);
  const prebounded = raw.length > safeMax * 4 ? raw.slice(0, safeMax * 4) : raw;
  let stripped = false;
  const withoutTags = prebounded.toWellFormed().replace(SWG_COLOR_TAG_RE, () => {
    stripped = true;
    return '';
  });
  let cleaned = withoutTags.replace(CONTROL_CHAR_RE, '');
  if (stripped) {
    cleaned = cleaned.replace(/[ \t]{2,}/g, ' ').trim();
  }
  return cleaned.slice(0, safeMax);
}

function humanizeToken(token) {
  const cleaned = stripSwgColorTags(token, 128).trim();
  if (!cleaned) return '';
  const dotIdx = cleaned.lastIndexOf('.');
  const tail = dotIdx >= 0 && dotIdx < cleaned.length - 1 ? cleaned.slice(dotIdx + 1) : cleaned;
  const spaced = tail.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!spaced) return '';
  return spaced
    .split(' ')
    .map((word) => (word.length > 0 ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

// Format SWG @table:key string IDs, StringId objects, or raw attribute keys into display labels.
export function formatStringIdLabel(raw, maxLen = 128) {
  const safeMax = clampInt(maxLen, 128, 1, 256);
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const key = typeof raw.name === 'string' && raw.name
      ? raw.name
      : (typeof raw.key === 'string' ? raw.key : '');
    const table = typeof raw.table === 'string' ? raw.table : '';
    if (!key && !table) return '';
    if (key) {
      const loweredKey = stripSwgColorTags(key, safeMax).toLowerCase();
      if (isSafeKey(loweredKey) && KNOWN_ATTR_LABELS.has(loweredKey)) {
        return KNOWN_ATTR_LABELS.get(loweredKey).slice(0, safeMax);
      }
      return humanizeToken(key).slice(0, safeMax);
    }
    return humanizeToken(table).slice(0, safeMax);
  }

  if (typeof raw !== 'string') return '';
  const cleaned = stripSwgColorTags(raw, safeMax).trim();
  if (!cleaned || !isSafeKey(cleaned)) return '';

  const match = STRING_ID_RE.exec(cleaned);
  if (match) {
    const key = match[2];
    const lowerKey = key.toLowerCase();
    if (isSafeKey(lowerKey) && KNOWN_ATTR_LABELS.has(lowerKey)) {
      return KNOWN_ATTR_LABELS.get(lowerKey).slice(0, safeMax);
    }
    return humanizeToken(key).slice(0, safeMax);
  }

  const lower = cleaned.toLowerCase();
  if (KNOWN_ATTR_LABELS.has(lower)) {
    return KNOWN_ATTR_LABELS.get(lower).slice(0, safeMax);
  }
  return humanizeToken(cleaned).slice(0, safeMax);
}

function parseStatExtended(rawValue) {
  const cleaned = stripSwgColorTags(String(rawValue ?? ''), 128).trim();
  if (!cleaned) return null;
  const base = parseNumericStat(cleaned);
  if (base) return base;
  const rangeMatch = RANGE_RE.exec(cleaned);
  if (rangeMatch) {
    const min = Number(rangeMatch[1]);
    const max = Number(rangeMatch[2]);
    if (Number.isFinite(min) && Number.isFinite(max)) {
      return { kind: 'range', min, max, value: (min + max) / 2 };
    }
  }
  return null;
}

function isLowerBetter(key) {
  const lower = key.toLowerCase();
  if (LOWER_IS_BETTER_KEYS.has(lower)) return true;
  const dot = lower.lastIndexOf('.');
  if (dot >= 0 && LOWER_IS_BETTER_KEYS.has(lower.slice(dot + 1))) return true;
  return false;
}

function computeStatDiff(key, baseValue, targetValue) {
  const bStat = parseStatExtended(baseValue);
  const tStat = parseStatExtended(targetValue);
  if (!bStat || !tStat || bStat.kind !== tStat.kind) {
    return {
      kind: 'text',
      delta: null,
      maxDelta: null,
      formattedDelta: '',
      direction: 'none',
      polarity: 'neutral',
    };
  }

  let delta = null;
  let maxDelta = null;
  let formattedDelta = '';

  if (tStat.kind === 'number') {
    delta = roundDelta(tStat.value - bStat.value);
    formattedDelta = delta === null ? '' : formatSignedNumber(delta);
  } else if (tStat.kind === 'percent') {
    delta = roundDelta(tStat.value - bStat.value);
    formattedDelta = delta === null ? '' : formatSignedNumber(delta, '%');
  } else if (tStat.kind === 'ratio') {
    delta = roundDelta(tStat.current - bStat.current);
    maxDelta = roundDelta(tStat.max - bStat.max);
    if (delta !== null && maxDelta !== null) {
      formattedDelta = maxDelta !== 0
        ? `${formatSignedNumber(delta)} / ${formatSignedNumber(maxDelta)}`
        : formatSignedNumber(delta);
    }
  } else if (tStat.kind === 'range') {
    delta = roundDelta(tStat.min - bStat.min);
    maxDelta = roundDelta(tStat.max - bStat.max);
    if (delta !== null && maxDelta !== null) {
      formattedDelta = `${formatSignedNumber(delta)} / ${formatSignedNumber(maxDelta)}`;
    }
  }

  const effectiveDelta = (tStat.kind === 'range' && delta === 0 && maxDelta !== 0)
    ? maxDelta
    : (tStat.kind === 'ratio' && delta === 0 && maxDelta !== 0 ? maxDelta : delta);

  if (effectiveDelta === null || !Number.isFinite(effectiveDelta)) {
    return {
      kind: tStat.kind,
      delta: null,
      maxDelta: null,
      formattedDelta: '',
      direction: 'none',
      polarity: 'neutral',
    };
  }

  let direction = 'equal';
  let polarity = 'neutral';
  if (effectiveDelta > 0) {
    direction = 'up';
    polarity = isLowerBetter(key) ? 'worse' : 'better';
  } else if (effectiveDelta < 0) {
    direction = 'down';
    polarity = isLowerBetter(key) ? 'better' : 'worse';
  }

  return {
    kind: tStat.kind,
    delta,
    maxDelta,
    formattedDelta,
    direction,
    polarity,
  };
}

// Compare attribute rows (target minus base: positive delta means target > base).
export function compareAttributeRows(baseRows, targetRows) {
  const baseList = Array.isArray(baseRows) ? baseRows : [];
  const targetList = Array.isArray(targetRows) ? targetRows : [];

  const baseMap = new Map();
  for (let i = 0; i < baseList.length; i += 1) {
    if (!Object.hasOwn(baseList, i)) continue;
    const row = baseList[i];
    if (!row || typeof row !== 'object' || !isSafeKey(row.key)) continue;
    baseMap.set(row.key, row);
  }

  const targetMap = new Map();
  for (let i = 0; i < targetList.length; i += 1) {
    if (!Object.hasOwn(targetList, i)) continue;
    const row = targetList[i];
    if (!row || typeof row !== 'object' || !isSafeKey(row.key)) continue;
    targetMap.set(row.key, row);
  }

  const seenKeys = [];
  for (const key of targetMap.keys()) seenKeys.push(key);
  for (const key of baseMap.keys()) {
    if (!targetMap.has(key)) seenKeys.push(key);
  }

  const entries = [];
  const byKey = Object.create(null);
  let better = 0;
  let worse = 0;
  let equal = 0;
  let onlyBase = 0;
  let onlyTarget = 0;

  for (const key of seenKeys) {
    const bRow = baseMap.get(key) ?? null;
    const tRow = targetMap.get(key) ?? null;
    let entry;

    if (bRow && tRow) {
      const diff = computeStatDiff(key, bRow.value, tRow.value);
      if (diff.polarity === 'better') better += 1;
      else if (diff.polarity === 'worse') worse += 1;
      else if (diff.direction === 'equal') equal += 1;
      entry = Object.freeze({
        key,
        label: formatStringIdLabel(key),
        baseValue: bRow.value,
        targetValue: tRow.value,
        kind: diff.kind,
        delta: diff.delta,
        maxDelta: diff.maxDelta,
        formattedDelta: diff.formattedDelta,
        direction: diff.direction,
        polarity: diff.polarity,
        status: 'both',
      });
    } else if (tRow) {
      onlyTarget += 1;
      entry = Object.freeze({
        key,
        label: formatStringIdLabel(key),
        baseValue: null,
        targetValue: tRow.value,
        kind: 'text',
        delta: null,
        maxDelta: null,
        formattedDelta: '',
        direction: 'none',
        polarity: 'neutral',
        status: 'only-target',
      });
    } else {
      onlyBase += 1;
      entry = Object.freeze({
        key,
        label: formatStringIdLabel(key),
        baseValue: bRow.value,
        targetValue: null,
        kind: 'text',
        delta: null,
        maxDelta: null,
        formattedDelta: '',
        direction: 'none',
        polarity: 'neutral',
        status: 'only-base',
      });
    }

    entries.push(entry);
    if (isSafeKey(key)) {
      byKey[key] = entry;
    }
  }

  return Object.freeze({
    entries: Object.freeze(entries),
    byKey: Object.freeze(byKey),
    counts: Object.freeze({
      total: entries.length,
      better,
      worse,
      equal,
      onlyBase,
      onlyTarget,
    }),
  });
}

// Clamp hover tooltip anchor within finite viewport bounds.
export function clampTooltipAnchor(anchor, viewport = DEFAULT_VIEWPORT, tooltipSize = DEFAULT_TOOLTIP_SIZE) {
  const vp = asOptions(viewport);
  const sz = asOptions(tooltipSize);
  const vpW = clampPositiveNumber(vp.width, DEFAULT_VIEWPORT.width, 64, 16384);
  const vpH = clampPositiveNumber(vp.height, DEFAULT_VIEWPORT.height, 64, 16384);
  const tipW = clampPositiveNumber(sz.width, DEFAULT_TOOLTIP_SIZE.width, 32, vpW);
  const tipH = clampPositiveNumber(sz.height, DEFAULT_TOOLTIP_SIZE.height, 24, vpH);

  const raw = asOptions(anchor);
  const rawX = raw.x;
  const rawY = raw.y;
  const validX = typeof rawX === 'number' && Number.isFinite(rawX);
  const validY = typeof rawY === 'number' && Number.isFinite(rawY);

  const minX = TOOLTIP_MARGIN;
  const minY = TOOLTIP_MARGIN;
  const maxX = Math.max(minX, vpW - tipW - TOOLTIP_MARGIN);
  const maxY = Math.max(minY, vpH - tipH - TOOLTIP_MARGIN);

  const x = validX ? Math.max(minX, Math.min(rawX, maxX)) : minX;
  const y = validY ? Math.max(minY, Math.min(rawY, maxY)) : minY;
  const clamped = !validX || !validY || x !== rawX || y !== rawY;

  return Object.freeze({
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    width: tipW,
    height: tipH,
    clamped,
  });
}

function normalizeInputRows(attrs, maxRows) {
  const rows = [];
  if (!attrs) return rows;

  if (Array.isArray(attrs)) {
    const limit = Math.min(attrs.length, maxRows);
    for (let i = 0; i < limit; i += 1) {
      if (!Object.hasOwn(attrs, i)) continue;
      const item = attrs[i];
      let rawKey = '';
      let rawVal = '';
      if (Array.isArray(item) && item.length === 2 && Object.hasOwn(item, 0) && Object.hasOwn(item, 1)) {
        rawKey = item[0];
        rawVal = item[1];
      } else if (item && typeof item === 'object' && Object.hasOwn(item, 'name') && Object.hasOwn(item, 'value')) {
        rawKey = item.name;
        rawVal = item.value;
      } else if (item && typeof item === 'object' && Object.hasOwn(item, 'key') && Object.hasOwn(item, 'value')) {
        rawKey = item.key;
        rawVal = item.value;
      } else {
        continue;
      }
      const key = stripSwgColorTags(String(rawKey ?? ''), 96).trim();
      if (!isSafeKey(key)) continue;
      const value = stripSwgColorTags(String(rawVal ?? ''), 512);
      if (isHiddenLegacyAttr(key, value)) continue;
      rows.push([key, value]);
    }
    return rows;
  }

  if (typeof attrs === 'object') {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length && rows.length < maxRows; i += 1) {
      const k = keys[i];
      if (!isSafeKey(k)) continue;
      const val = attrs[k];
      if (val === undefined || val === null) continue;
      const key = stripSwgColorTags(k, 96).trim();
      if (!isSafeKey(key)) continue;
      const value = stripSwgColorTags(String(val), 512);
      if (isHiddenLegacyAttr(key, value)) continue;
      rows.push([key, value]);
    }
  }
  return rows;
}

function parseObjControllerEnvelope(bytes) {
  if (bytes.byteLength < OBJ_CONTROLLER_HEADER_BYTES) {
    throw new LoginError('protocol');
  }
  const r = new Reader(bytes);
  const members = r.u16();
  const cmd = r.u32();
  if (members !== 5 || cmd !== OPCODE_OBJ_CONTROLLER) return null;
  const flags = r.u32();
  const code = r.int();
  const target = r.id();
  const value = r.float();
  const rawParsed = parseParityControllerPayload(code, r);
  const payload = rawParsed && typeof rawParsed === 'object' && Object.hasOwn(rawParsed, 'payload')
    ? rawParsed.payload
    : (rawParsed ?? null);
  return {
    type: 'ObjControllerMessage',
    flags,
    code,
    target,
    value,
    payload,
  };
}

function extractVectorValues(field) {
  if (Array.isArray(field)) return field;
  if (field && typeof field === 'object' && field.kind === 'vector' && Array.isArray(field.values)) {
    return field.values;
  }
  return null;
}

function extractBaselineMetaAndRows(msg) {
  let fields = msg && typeof msg.fields === 'object' && msg.fields ? msg.fields : null;
  if (!fields && Array.isArray(msg?.updates)) {
    fields = Object.create(null);
    for (const u of msg.updates) {
      if (u && typeof u === 'object' && isSafeKey(u.name)) {
        fields[u.name] = u.value;
      }
    }
  }
  if (!fields) fields = {};
  const tag = typeof msg.wireTag === 'string'
    ? msg.wireTag
    : (typeof msg.tag === 'string' ? msg.tag : '');
  const meta = {};
  const rows = [];

  if (typeof fields.objectName === 'string' && fields.objectName.trim()) {
    meta.title = stripSwgColorTags(fields.objectName, 128);
    meta.rawTitle = fields.objectName;
  } else if (fields.nameStringId && typeof fields.nameStringId === 'object') {
    const label = formatStringIdLabel(fields.nameStringId, 128);
    if (label) {
      meta.title = label;
      meta.rawTitle = `@${fields.nameStringId.table ?? ''}:${fields.nameStringId.name ?? fields.nameStringId.key ?? ''}`;
    }
  }

  if (Number.isFinite(fields.complexity)) rows.push(['complexity', String(roundDelta(fields.complexity))]);
  if (Number.isInteger(fields.volume)) rows.push(['volume', String(fields.volume)]);
  if (Number.isInteger(fields.maxHitPoints) && fields.maxHitPoints > 0) {
    rows.push(['max_hit_points', String(fields.maxHitPoints)]);
  }
  if (Number.isInteger(fields.condition)) rows.push(['condition', String(fields.condition)]);

  if (tag === OBJECT_TAGS.WEAO) {
    meta.category = 'weapon';
    if (Number.isFinite(fields.attackSpeed)) rows.push(['wpn_attack_speed', String(roundDelta(fields.attackSpeed))]);
    if (Number.isInteger(fields.accuracy)) rows.push(['wpn_accuracy', String(fields.accuracy)]);
    if (Number.isFinite(fields.minRange)) rows.push(['wpn_range_min', String(roundDelta(fields.minRange))]);
    if (Number.isFinite(fields.maxRange)) rows.push(['wpn_range_max', String(roundDelta(fields.maxRange))]);
    if (Number.isInteger(fields.damageType)) {
      const dt = formatDamageType(fields.damageType);
      if (dt) rows.push(['cat_wpn_damage.wpn_damage_type', dt]);
    }
    if (Number.isInteger(fields.elementalType) && fields.elementalType > 0) {
      const et = formatDamageType(fields.elementalType);
      if (et) rows.push(['elemental_type', et]);
    }
    if (Number.isInteger(fields.elementalValue) && fields.elementalValue > 0) {
      rows.push(['elemental_value', String(fields.elementalValue)]);
    }
  } else if (tag === OBJECT_TAGS.TANO) {
    meta.category = 'tangible';
  } else if (tag === OBJECT_TAGS.CREO) {
    meta.category = 'creature';
    if (Number.isInteger(fields.level)) rows.push(['level', String(fields.level)]);
    const curAttrs = extractVectorValues(fields.attributes);
    const maxAttrs = extractVectorValues(fields.maxAttributes);
    if (curAttrs || maxAttrs) {
      for (const i of NGE_VITAL_POOL_INDICES) {
        const name = WIRE_ATTRIBUTE_NAMES[i];
        const cur = curAttrs && Number.isFinite(curAttrs[i]) ? curAttrs[i] : null;
        const max = maxAttrs && Number.isFinite(maxAttrs[i]) ? maxAttrs[i] : null;
        if (cur !== null && max !== null && max > 0) {
          rows.push([name, `${cur}/${max}`]);
        } else if (max !== null && max > 0) {
          rows.push([`max_${name}`, String(max)]);
        } else if (cur !== null) {
          rows.push([name, String(cur)]);
        }
      }
    }
  } else if (tag === SHIP_OBJECT_TAGS.RCNO) {
    meta.category = 'resource';
    if (Number.isInteger(fields.quantity)) rows.push(['quantity', String(fields.quantity)]);
    if (typeof fields.resourceName === 'string' && fields.resourceName.trim()) {
      rows.push(['resource_name', stripSwgColorTags(fields.resourceName, 96)]);
    }
  } else if (tag === SHIP_OBJECT_TAGS.SHIP) {
    meta.category = 'ship';
    if (Number.isFinite(fields.currentChassisHitPoints) && Number.isFinite(fields.maximumChassisHitPoints)) {
      rows.push([
        'chassis_hp',
        `${roundDelta(fields.currentChassisHitPoints)}/${roundDelta(fields.maximumChassisHitPoints)}`,
      ]);
    }
    if (Number.isFinite(fields.shipActualMass)) {
      rows.push(['mass', String(roundDelta(fields.shipActualMass))]);
    }
    if (Number.isFinite(fields.maximumMass)) {
      rows.push(['max_mass', String(roundDelta(fields.maximumMass))]);
    }
  }

  return { meta, rows };
}

function defaultMeta(id) {
  return {
    id,
    title: `Object ${id}`,
    rawTitle: '',
    category: '',
    templateName: '',
    staticItemName: '',
    description: '',
    dirty: false,
    pendingRequest: false,
    requestCount: 0,
    revision: 0,
    lifetime: 1,
    source: 'open',
    hasServerAttrs: false,
  };
}

function inferCategoryFromRows(rows, templateName = '', currentCategory = '') {
  if (currentCategory) return currentCategory;
  const tpl = templateName.toLowerCase();
  if (tpl.includes('/weapon/') || tpl.includes('weapon')) return 'weapon';
  if (tpl.includes('/armor/') || tpl.includes('armor')) return 'armor';
  if (tpl.includes('/component/') || tpl.includes('component')) return 'component';
  for (const row of rows) {
    const k = row.key.toLowerCase();
    if (k.startsWith('cat_wpn_') || k.startsWith('wpn_')) return 'weapon';
    if (k.startsWith('cat_armor_') || k.startsWith('armor_')) return 'armor';
    if (k === 'chassis_hp') return 'ship';
  }
  return '';
}

function freezeRow(row) {
  const safeVal = stripSwgColorTags(row.value, 512);
  const label = formatStringIdLabel(row.key);
  const numeric = row.numeric
    ? Object.freeze({ ...row.numeric })
    : null;
  return Object.freeze({
    key: row.key,
    label,
    group: row.group,
    name: row.name,
    value: safeVal,
    numeric,
  });
}

export function createExamineTooltipRuntime(opts = {}) {
  const options = asOptions(opts);
  const selfId = normalizeObjectId(options.selfId) ?? '1';
  const maxPinned = clampInt(options.maxPinned, MAX_PINNED_WINDOWS, 1, 16);
  const maxCachedObjects = clampInt(options.maxCachedObjects, 128, 1, 1024);
  const maxRows = clampInt(options.maxRows, 128, 1, 512);
  const maxTooltipLines = clampInt(options.maxTooltipLines, 6, 1, 16);
  const viewport = Object.freeze({
    width: clampPositiveNumber(options.viewport?.width, DEFAULT_VIEWPORT.width, 64, 16384),
    height: clampPositiveNumber(options.viewport?.height, DEFAULT_VIEWPORT.height, 64, 16384),
  });
  const tooltipSize = Object.freeze({
    width: clampPositiveNumber(options.tooltipSize?.width, DEFAULT_TOOLTIP_SIZE.width, 32, viewport.width),
    height: clampPositiveNumber(options.tooltipSize?.height, DEFAULT_TOOLTIP_SIZE.height, 24, viewport.height),
  });

  let model = new ExamineAttributeModel({ maxObjects: maxCachedObjects, maxRows });
  const metadata = new Map();
  let activeWindowId = null;
  let pinnedIds = [];
  let compareTargetId = null;
  let tooltipState = null;
  let lastEvent = 'init';
  let sequence = 0;
  let stats = { packets: 0, messages: 0, errors: 0, requests: 0 };
  const listeners = new Set();

  function ensureMeta(id) {
    let entry = metadata.get(id);
    if (!entry) {
      entry = defaultMeta(id);
      if (metadata.size >= maxCachedObjects) {
        const oldestKey = metadata.keys().next().value;
        if (oldestKey && !pinnedIds.includes(oldestKey) && oldestKey !== activeWindowId && oldestKey !== compareTargetId) {
          metadata.delete(oldestKey);
        }
      }
      metadata.set(id, entry);
    }
    return entry;
  }

  function updateMeta(id, patch) {
    const entry = ensureMeta(id);
    if (typeof patch.title === 'string' && patch.title.trim()) {
      entry.title = stripSwgColorTags(patch.title, 128);
    }
    if (typeof patch.rawTitle === 'string') {
      entry.rawTitle = patch.rawTitle.slice(0, 192);
    }
    if (typeof patch.category === 'string' && patch.category.trim()) {
      entry.category = stripSwgColorTags(patch.category, 64);
    }
    if (typeof patch.templateName === 'string' && patch.templateName.trim()) {
      entry.templateName = stripSwgColorTags(patch.templateName, 192);
    }
    if (typeof patch.staticItemName === 'string') {
      entry.staticItemName = stripSwgColorTags(patch.staticItemName, 128);
    }
    if (typeof patch.description === 'string') {
      entry.description = stripSwgColorTags(patch.description, 512);
    }
    if (typeof patch.dirty === 'boolean') entry.dirty = patch.dirty;
    if (typeof patch.pendingRequest === 'boolean') entry.pendingRequest = patch.pendingRequest;
    if (typeof patch.source === 'string') entry.source = patch.source;
    if (typeof patch.hasServerAttrs === 'boolean') entry.hasServerAttrs = patch.hasServerAttrs;
    if (Number.isInteger(patch.revision) && patch.revision >= 0) entry.revision = patch.revision;
    if (typeof patch.lifetime === 'number' && Number.isFinite(patch.lifetime)) entry.lifetime = patch.lifetime;
    return entry;
  }

  function getRowsForObject(id) {
    const cached = model.get(id);
    return cached ? cached.rows : [];
  }

  function buildWindowSnapshot(id, compareBaseRows) {
    const meta = metadata.get(id) ?? defaultMeta(id);
    const cached = model.get(id);
    const rawRows = cached ? cached.rows : [];
    const frozenRows = Object.freeze(rawRows.map(freezeRow));
    const groupsObj = Object.create(null);
    for (const row of frozenRows) {
      const groupKey = isSafeKey(row.group) ? row.group : 'general';
      if (!Object.hasOwn(groupsObj, groupKey)) groupsObj[groupKey] = [];
      groupsObj[groupKey].push(row);
    }
    for (const k of Object.keys(groupsObj)) {
      groupsObj[k] = Object.freeze(groupsObj[k]);
    }
    const category = inferCategoryFromRows(frozenRows, meta.templateName, meta.category);
    const isCompareTarget = compareTargetId === id;
    const compare = compareBaseRows && !isCompareTarget
      ? compareAttributeRows(compareBaseRows, frozenRows)
      : null;

    return Object.freeze({
      id,
      title: meta.title || (meta.staticItemName ? formatStringIdLabel(meta.staticItemName) : `Object ${id}`),
      rawTitle: meta.rawTitle,
      category,
      templateName: meta.templateName,
      staticItemName: meta.staticItemName,
      description: meta.description,
      pinned: pinnedIds.includes(id),
      active: activeWindowId === id,
      isCompareTarget,
      dirty: meta.dirty,
      pendingRequest: meta.pendingRequest,
      requestCount: meta.requestCount,
      revision: cached ? cached.revision : meta.revision,
      lifetime: cached ? cached.lifetime : meta.lifetime,
      source: meta.source,
      rows: frozenRows,
      groups: Object.freeze(groupsObj),
      compare,
    });
  }

  function getOpenWindowIds() {
    const ids = [...pinnedIds];
    if (activeWindowId && !ids.includes(activeWindowId)) {
      ids.push(activeWindowId);
    }
    return ids;
  }

  function getSnapshot() {
    const openIds = getOpenWindowIds();
    const compareBaseRows = compareTargetId ? getRowsForObject(compareTargetId) : null;
    const windows = Object.freeze(openIds.map((id) => buildWindowSnapshot(id, compareBaseRows)));

    let topCompare = null;
    if (compareTargetId && compareBaseRows) {
      const targetWin = windows.find((w) => w.id === activeWindowId && w.id !== compareTargetId)
        ?? windows.find((w) => w.id !== compareTargetId)
        ?? null;
      if (targetWin && targetWin.compare) {
        topCompare = Object.freeze({
          baseId: compareTargetId,
          targetId: targetWin.id,
          entries: targetWin.compare.entries,
          byKey: targetWin.compare.byKey,
          counts: targetWin.compare.counts,
        });
      }
    }

    let tooltip = null;
    if (tooltipState) {
      const meta = metadata.get(tooltipState.objectId) ?? defaultMeta(tooltipState.objectId);
      const rawRows = getRowsForObject(tooltipState.objectId);
      const frozenRows = rawRows.map(freezeRow);
      const compareForTip = compareBaseRows && tooltipState.objectId !== compareTargetId
        ? compareAttributeRows(compareBaseRows, frozenRows)
        : null;
      const lines = Object.freeze(
        frozenRows.slice(0, maxTooltipLines).map((row) => {
          const diffEntry = compareForTip ? compareForTip.byKey[row.key] ?? null : null;
          return Object.freeze({
            key: row.key,
            label: row.label,
            value: row.value,
            formattedDelta: diffEntry ? diffEntry.formattedDelta : '',
            direction: diffEntry ? diffEntry.direction : 'none',
            polarity: diffEntry ? diffEntry.polarity : 'neutral',
          });
        }),
      );
      tooltip = Object.freeze({
        visible: true,
        objectId: tooltipState.objectId,
        title: meta.title || `Object ${tooltipState.objectId}`,
        category: inferCategoryFromRows(frozenRows, meta.templateName, meta.category),
        lines,
        anchor: tooltipState.anchor,
        compareTargetId: compareForTip ? compareTargetId : null,
        compareCounts: compareForTip ? compareForTip.counts : null,
      });
    }

    return Object.freeze({
      activeWindowId,
      pinnedIds: Object.freeze([...pinnedIds]),
      maxPinned,
      compareTargetId,
      windows,
      tooltip,
      compare: topCompare,
      stats: Object.freeze({
        packets: stats.packets,
        messages: stats.messages,
        errors: stats.errors,
        requests: stats.requests,
        cachedObjects: model.size,
        windowCount: windows.length,
        pinnedCount: pinnedIds.length,
      }),
      lastEvent,
      sequence,
    });
  }

  function emit(eventName) {
    lastEvent = eventName;
    sequence += 1;
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    for (const fn of listeners) {
      fn(snap);
    }
  }

  function mergeBaselineRows(id, incomingRows) {
    if (incomingRows.length === 0) return false;
    const existing = model.get(id);
    const mergedMap = new Map();
    if (existing) {
      for (const r of existing.rows) mergedMap.set(r.key, r.value);
    }
    const meta = ensureMeta(id);
    for (const [k, v] of incomingRows) {
      // Do not overwrite richer AttributeListMessage rows with coarser baseline defaults.
      if (!meta.hasServerAttrs || !mergedMap.has(k)) {
        mergedMap.set(k, v);
      }
    }
    const nextRows = [...mergedMap.entries()];
    const nextRevision = existing ? existing.revision + 1 : 0;
    const res = model.update({
      objectId: id,
      lifetime: existing ? existing.lifetime : meta.lifetime,
      revision: nextRevision,
      rows: nextRows,
    });
    return res.ok;
  }

  function applyMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
      return Object.freeze({ applied: false, event: 'ignored', reason: 'invalidMessage' });
    }
    stats.messages += 1;

    switch (msg.type) {
      case 'OpenExamineWindow': {
        const id = normalizeObjectId(msg.objectId ?? msg.networkId);
        if (!id) {
          stats.errors += 1;
          return Object.freeze({ applied: false, event: 'examine:invalidId', reason: 'invalidObjectId' });
        }
        ensureMeta(id);
        activeWindowId = id;
        emit('examine:open');
        return Object.freeze({ applied: true, event: 'examine:open', objectId: id });
      }

      case 'AttributeListMessage': {
        const id = normalizeObjectId(msg.networkId ?? msg.objectId);
        if (!id) {
          stats.errors += 1;
          return Object.freeze({ applied: false, event: 'examine:invalidId', reason: 'invalidObjectId' });
        }
        const rows = normalizeInputRows(msg.data, maxRows);
        const lifetime = typeof msg.lifetime === 'number' && Number.isFinite(msg.lifetime) ? msg.lifetime : 1;
        const revision = Number.isInteger(msg.revision) && msg.revision >= 0 ? msg.revision : 0;
        const res = model.update({ objectId: id, lifetime, revision, rows });
        if (!res.ok) {
          stats.errors += 1;
          return Object.freeze({ applied: false, event: `examine:${res.reason}`, reason: res.reason });
        }
        const staticName = typeof msg.staticItemName === 'string'
          ? stripSwgColorTags(msg.staticItemName, 128)
          : '';
        const meta = ensureMeta(id);
        updateMeta(id, {
          staticItemName: staticName,
          title: meta.title === `Object ${id}` && staticName ? formatStringIdLabel(staticName) : undefined,
          dirty: false,
          pendingRequest: false,
          hasServerAttrs: true,
          source: 'AttributeListMessage',
          revision: res.revision,
          lifetime: res.lifetime,
        });
        activeWindowId = id;
        emit('examine:attributes');
        return Object.freeze({ applied: true, event: 'examine:attributes', objectId: id, rowCount: res.rowCount });
      }

      case 'GetAuctionDetailsResponse': {
        const details = msg.details && typeof msg.details === 'object' ? msg.details : null;
        const id = details ? normalizeObjectId(details.itemId) : null;
        if (!id) {
          stats.errors += 1;
          return Object.freeze({ applied: false, event: 'auction:invalidId', reason: 'invalidObjectId' });
        }
        const rows = normalizeInputRows(details.propertyList, maxRows);
        const existing = model.get(id);
        const nextRevision = existing ? existing.revision + 1 : 0;
        const res = model.update({ objectId: id, lifetime: existing?.lifetime ?? 1, revision: nextRevision, rows });
        if (!res.ok) {
          stats.errors += 1;
          return Object.freeze({ applied: false, event: `auction:${res.reason}`, reason: res.reason });
        }
        const tpl = typeof details.templateName === 'string' ? stripSwgColorTags(details.templateName, 192) : '';
        const desc = typeof details.userDescription === 'string' ? stripSwgColorTags(details.userDescription, 512) : '';
        const meta = ensureMeta(id);
        const titleFromTpl = tpl ? formatStringIdLabel(tpl.split('/').pop()?.replace(/\.iff$/i, '') ?? '') : '';
        updateMeta(id, {
          title: meta.title === `Object ${id}` && titleFromTpl ? titleFromTpl : undefined,
          templateName: tpl,
          description: desc,
          dirty: false,
          pendingRequest: false,
          hasServerAttrs: true,
          source: 'GetAuctionDetailsResponse',
          revision: res.revision,
        });
        activeWindowId = id;
        emit('examine:auctionDetails');
        return Object.freeze({ applied: true, event: 'examine:auctionDetails', objectId: id, rowCount: res.rowCount });
      }

      case 'CharacterSheetResponseMessage': {
        const id = normalizeObjectId(msg.objectId ?? msg.networkId ?? selfId);
        if (!id || !metadata.has(id)) {
          return Object.freeze({ applied: false, event: 'character:ignored', reason: 'notFound' });
        }
        const rows = [];
        if (typeof msg.bindLocation === 'string' && msg.bindLocation.trim()) {
          rows.push(['location', stripSwgColorTags(msg.bindLocation, 128)]);
        }
        if (typeof msg.guildName === 'string' && msg.guildName.trim()) {
          rows.push(['guild', stripSwgColorTags(msg.guildName, 96)]);
        }
        mergeBaselineRows(id, rows);
        emit('examine:characterSheet');
        return Object.freeze({ applied: true, event: 'examine:characterSheet', objectId: id });
      }

      case 'CharacterNameChanged': {
        const id = normalizeObjectId(msg.networkId ?? msg.objectId);
        if (!id || !metadata.has(id)) {
          return Object.freeze({ applied: false, event: 'character:ignored', reason: 'notFound' });
        }
        if (typeof msg.newName === 'string' && msg.newName.trim()) {
          updateMeta(id, { title: msg.newName, rawTitle: msg.newName });
          emit('examine:nameChanged');
          return Object.freeze({ applied: true, event: 'examine:nameChanged', objectId: id });
        }
        return Object.freeze({ applied: false, event: 'character:ignored', reason: 'emptyName' });
      }

      case 'ObjControllerMessage': {
        const id = normalizeObjectId(msg.target);
        if (msg.code === CONTROLLER_WAVE7_CODES.CM_attributesDirty) {
          if (!id || (!metadata.has(id) && !model.get(id))) {
            return Object.freeze({ applied: false, event: 'examine:dirtyIgnored', reason: 'notFound' });
          }
          updateMeta(id, { dirty: true });
          emit('examine:dirty');
          return Object.freeze({ applied: true, event: 'examine:dirty', objectId: id });
        }
        if (
          msg.code === CONTROLLER_WAVE6_CODES.CM_setAttribute
          || msg.code === CONTROLLER_WAVE6_CODES.CM_setMaxAttribute
        ) {
          if (!id) {
            return Object.freeze({ applied: false, event: 'examine:attrIgnored', reason: 'invalidObjectId' });
          }
          const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : null;
          if (!payload || !Number.isInteger(payload.attribute) || !Number.isFinite(payload.value)) {
            return Object.freeze({ applied: false, event: 'examine:attrIgnored', reason: 'invalidPayload' });
          }
          if (!NGE_VITAL_POOL_INDEX_SET.has(payload.attribute)) {
            return Object.freeze({ applied: false, event: 'examine:attrIgnored', reason: 'nonVitalAttribute' });
          }
          const poolName = WIRE_ATTRIBUTE_NAMES[payload.attribute];
          const key = msg.code === CONTROLLER_WAVE6_CODES.CM_setMaxAttribute ? `max_${poolName}` : poolName;
          const existing = model.get(id);
          const merged = new Map((existing ? existing.rows : []).map((r) => [r.key, r.value]));
          merged.set(key, String(Math.round(payload.value)));
          const nextRevision = existing ? existing.revision + 1 : 0;
          model.update({ objectId: id, lifetime: existing?.lifetime ?? 1, revision: nextRevision, rows: [...merged.entries()] });
          ensureMeta(id);
          emit('examine:attributeDelta');
          return Object.freeze({ applied: true, event: 'examine:attributeDelta', objectId: id, key });
        }
        return Object.freeze({ applied: false, event: 'ignored', reason: 'unhandledControllerCode' });
      }

      case 'BaselinesMessage':
      case 'DeltasMessage': {
        const id = normalizeObjectId(msg.target ?? msg.objectId ?? msg.networkId);
        if (!id) {
          return Object.freeze({ applied: false, event: 'baseline:ignored', reason: 'invalidObjectId' });
        }
        const { meta, rows } = extractBaselineMetaAndRows(msg);
        if (Object.keys(meta).length === 0 && rows.length === 0) {
          return Object.freeze({ applied: false, event: 'baseline:ignored', reason: 'emptyBaseline' });
        }
        updateMeta(id, { ...meta, source: meta.source ?? msg.type });
        mergeBaselineRows(id, rows);
        emit('examine:baseline');
        return Object.freeze({ applied: true, event: 'examine:baseline', objectId: id, rowCount: rows.length });
      }

      default:
        return Object.freeze({ applied: false, event: 'ignored', reason: 'unsupportedMessage' });
    }
  }

  function applyPacket(bytes) {
    if (!(bytes instanceof Uint8Array)) {
      stats.errors += 1;
      throw new LoginError('protocol');
    }
    if (bytes.buffer?.detached) {
      stats.errors += 1;
      throw new LoginError('protocol');
    }
    if (bytes.byteLength < 6) {
      stats.errors += 1;
      throw new LoginError('protocol');
    }
    stats.packets += 1;

    const r = new Reader(bytes);
    r.u16();
    const cmd = r.u32();

    let decoded = null;
    try {
      if (cmd === OPCODE_BASELINES || cmd === OPCODE_DELTAS) {
        decoded = parseParityObjectMessage(bytes);
      } else if (cmd === OPCODE_OBJ_CONTROLLER) {
        decoded = parseObjControllerEnvelope(bytes);
      } else {
        decoded = parseParityMessage(bytes);
      }
    } catch (err) {
      stats.errors += 1;
      throw err;
    }

    if (!decoded) {
      return Object.freeze({ applied: false, event: 'ignored', reason: 'unknownOpcode' });
    }
    return applyMessage(decoded);
  }

  function openExamine(objectId, attrs) {
    const id = normalizeObjectId(objectId);
    if (!id) {
      stats.errors += 1;
      return Object.freeze({ ok: false, reason: 'invalidObjectId' });
    }

    const metaPatch = {};
    let rowInput = null;
    if (Array.isArray(attrs)) {
      rowInput = attrs;
    } else if (attrs && typeof attrs === 'object') {
      const hasMetaEnvelope = Object.hasOwn(attrs, 'rows')
        || Object.hasOwn(attrs, 'title')
        || Object.hasOwn(attrs, 'category')
        || Object.hasOwn(attrs, 'description')
        || Object.hasOwn(attrs, 'staticItemName')
        || Object.hasOwn(attrs, 'templateName');
      if (hasMetaEnvelope) {
        if (typeof attrs.title === 'string') {
          metaPatch.title = attrs.title;
          metaPatch.rawTitle = attrs.title;
        }
        if (typeof attrs.category === 'string') metaPatch.category = attrs.category;
        if (typeof attrs.description === 'string') metaPatch.description = attrs.description;
        if (typeof attrs.staticItemName === 'string') metaPatch.staticItemName = attrs.staticItemName;
        if (typeof attrs.templateName === 'string') metaPatch.templateName = attrs.templateName;
        if (Number.isInteger(attrs.revision) && attrs.revision >= 0) metaPatch.revision = attrs.revision;
        if (typeof attrs.lifetime === 'number' && Number.isFinite(attrs.lifetime)) metaPatch.lifetime = attrs.lifetime;
        if (attrs.rows !== undefined) rowInput = attrs.rows;
      } else {
        rowInput = attrs;
      }
    }

    if (rowInput !== null) {
      const rows = normalizeInputRows(rowInput, maxRows);
      const existing = model.get(id);
      const nextRevision = metaPatch.revision !== undefined
        ? metaPatch.revision
        : (existing ? existing.revision + 1 : 0);
      const nextLifetime = metaPatch.lifetime !== undefined
        ? metaPatch.lifetime
        : (existing ? existing.lifetime : 1);
      const res = model.update({ objectId: id, lifetime: nextLifetime, revision: nextRevision, rows });
      if (!res.ok) {
        stats.errors += 1;
        return Object.freeze({ ok: false, reason: res.reason });
      }
      metaPatch.revision = res.revision;
      metaPatch.lifetime = res.lifetime;
      metaPatch.dirty = false;
      metaPatch.hasServerAttrs = true;
      metaPatch.source = 'openExamine';
    }

    updateMeta(id, metaPatch);
    activeWindowId = id;
    emit('examine:open');
    return Object.freeze({ ok: true, objectId: id });
  }

  function pinWindow(objectId) {
    const id = normalizeObjectId(objectId);
    if (!id) return Object.freeze({ ok: false, reason: 'invalidObjectId' });
    if (!metadata.has(id) && !model.get(id)) {
      return Object.freeze({ ok: false, reason: 'notFound' });
    }
    if (pinnedIds.includes(id)) {
      return Object.freeze({ ok: true, objectId: id, alreadyPinned: true, pinnedCount: pinnedIds.length });
    }
    if (pinnedIds.length >= maxPinned) {
      return Object.freeze({ ok: false, reason: 'maxPinnedReached', maxPinned });
    }
    pinnedIds.push(id);
    emit('window:pin');
    return Object.freeze({ ok: true, objectId: id, pinnedCount: pinnedIds.length });
  }

  function unpinWindow(objectId) {
    const id = normalizeObjectId(objectId);
    if (!id) return Object.freeze({ ok: false, reason: 'invalidObjectId' });
    const idx = pinnedIds.indexOf(id);
    if (idx < 0) return Object.freeze({ ok: false, reason: 'notPinned' });
    pinnedIds.splice(idx, 1);
    if (!activeWindowId) activeWindowId = id;
    emit('window:unpin');
    return Object.freeze({ ok: true, objectId: id, pinnedCount: pinnedIds.length });
  }

  function closeWindow(objectId) {
    const id = normalizeObjectId(objectId);
    if (!id) return Object.freeze({ ok: false, reason: 'invalidObjectId' });
    let closed = false;
    const pinIdx = pinnedIds.indexOf(id);
    if (pinIdx >= 0) {
      pinnedIds.splice(pinIdx, 1);
      closed = true;
    }
    if (activeWindowId === id) {
      activeWindowId = null;
      closed = true;
    }
    if (!closed) return Object.freeze({ ok: false, reason: 'notOpen' });
    if (compareTargetId === id) compareTargetId = null;
    if (tooltipState && tooltipState.objectId === id) tooltipState = null;
    emit('window:close');
    return Object.freeze({ ok: true, objectId: id });
  }

  function setCompareTarget(objectId) {
    if (objectId === null || objectId === undefined || objectId === '') {
      if (compareTargetId === null) return Object.freeze({ ok: true, compareTargetId: null });
      compareTargetId = null;
      emit('compare:clear');
      return Object.freeze({ ok: true, compareTargetId: null });
    }
    const id = normalizeObjectId(objectId);
    if (!id) return Object.freeze({ ok: false, reason: 'invalidObjectId' });
    if (!metadata.has(id) && !model.get(id)) {
      return Object.freeze({ ok: false, reason: 'notFound' });
    }
    compareTargetId = id;
    emit('compare:set');
    return Object.freeze({ ok: true, compareTargetId: id });
  }

  function showTooltip(objectId, anchor = {}) {
    const id = normalizeObjectId(objectId);
    if (!id) return Object.freeze({ ok: false, reason: 'invalidObjectId' });
    const clampedAnchor = clampTooltipAnchor(anchor, viewport, tooltipSize);
    tooltipState = {
      objectId: id,
      anchor: clampedAnchor,
    };
    emit('tooltip:show');
    return Object.freeze({ ok: true, objectId: id, anchor: clampedAnchor });
  }

  function hideTooltip() {
    if (!tooltipState) return Object.freeze({ ok: true, hidden: true });
    tooltipState = null;
    emit('tooltip:hide');
    return Object.freeze({ ok: true, hidden: true });
  }

  function buildAttributeRequest(objectId) {
    const id = normalizeObjectId(objectId);
    if (!id) {
      stats.errors += 1;
      throw new LoginError('invalid');
    }
    const packet = encodeObjectMenuSelectMessage({
      playerId: selfId,
      selectedItemId: RADIAL_MENU_TYPES.EXAMINE,
    });
    const meta = ensureMeta(id);
    meta.pendingRequest = true;
    meta.requestCount += 1;
    stats.requests += 1;
    emit('request:attributes');
    return Object.freeze({
      ok: true,
      type: 'ObjectMenuSelectMessage::MESSAGE_TYPE',
      opcode: OPCODE_OBJECT_MENU_SELECT,
      objectId: id,
      playerId: selfId,
      selectedItemId: RADIAL_MENU_TYPES.EXAMINE,
      packet,
    });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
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
    model = new ExamineAttributeModel({ maxObjects: maxCachedObjects, maxRows });
    metadata.clear();
    activeWindowId = null;
    pinnedIds = [];
    compareTargetId = null;
    tooltipState = null;
    stats = { packets: 0, messages: 0, errors: 0, requests: 0 };
    emit('reset');
    return getSnapshot();
  }

  return Object.freeze({
    applyPacket,
    applyMessage,
    openExamine,
    pinWindow,
    unpinWindow,
    closeWindow,
    setCompareTarget,
    showTooltip,
    hideTooltip,
    buildAttributeRequest,
    getSnapshot,
    subscribe,
    reset,
  });
}

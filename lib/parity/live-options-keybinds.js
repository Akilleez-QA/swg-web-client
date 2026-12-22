// Live Options, Graphics Presets & Keybinds runtime.
// Pure, zero-DOM, zero-host-path ESM wired to existing lib/parity/ helpers:
//   - ui-mediators.js        (SAFE_ACTION_ID_RE for keybind action IDs)
//   - ground-kinematics.js   (CAMERA_MAX_PITCH_FABS, CAMERA_THIRD_PERSON_MIN_PITCH)
//   - terrain-flora-water.js (DeterministicFloraSeeder historical/hd density profile)

import { SAFE_ACTION_ID_RE } from './ui-mediators.js';
import {
  CAMERA_MAX_PITCH_FABS,
  CAMERA_THIRD_PERSON_MIN_PITCH,
} from './ground-kinematics.js';
import { DeterministicFloraSeeder } from './terrain-flora-water.js';

export const OPTION_SCHEMA_VERSION = 1;
export const DEFAULT_STORAGE_KEY = 'swg.parity.optionsKeybinds.v1';
const MAX_IMPORT_CHARS = 65536;
const MAX_COMBO_CHARS = 48;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const CAMERA_BOUNDS = Object.freeze({
  maxPitchFabs: CAMERA_MAX_PITCH_FABS,
  thirdPersonMinPitch: CAMERA_THIRD_PERSON_MIN_PITCH,
});

export const OPTION_CATEGORIES = Object.freeze([
  'graphics',
  'audio',
  'controls',
  'hud',
  'network',
]);

export const GRAPHICS_PRESET_NAMES = Object.freeze([
  'classic',
  'remaster',
  'ultra',
]);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function roundToStep(value, integer = false) {
  if (integer) return Math.round(value);
  return Math.round(value * 10000) / 10000;
}

export const GRAPHICS_PRESETS = deepFreeze({
  classic: {
    preset: 'classic',
    shadows: 'off',
    antiAlias: 'off',
    waterQuality: 'low',
    floraDensity: 1.0,
    floraProfile: 'historical',
    viewDistance: 256,
    bloom: false,
    ambientOcclusion: 'off',
    frameCap: 60,
  },
  remaster: {
    preset: 'remaster',
    shadows: 'high',
    antiAlias: 'smaa',
    waterQuality: 'high',
    floraDensity: 1.75,
    floraProfile: 'hd',
    viewDistance: 1024,
    bloom: true,
    ambientOcclusion: 'ssao',
    frameCap: 120,
  },
  ultra: {
    preset: 'ultra',
    shadows: 'ultra',
    antiAlias: 'msaa4x',
    waterQuality: 'ultra',
    floraDensity: 3.0,
    floraProfile: 'hd',
    viewDistance: 2048,
    bloom: true,
    ambientOcclusion: 'gtao',
    frameCap: 0,
  },
});

export const OPTION_SCHEMA = deepFreeze({
  graphics: {
    preset: {
      type: 'enum',
      label: 'Preset',
      values: ['classic', 'remaster', 'ultra', 'custom'],
      default: 'custom',
    },
    shadows: {
      type: 'enum',
      label: 'Shadows',
      values: ['off', 'low', 'medium', 'high', 'ultra'],
      default: 'medium',
    },
    antiAlias: {
      type: 'enum',
      label: 'Anti-Aliasing',
      values: ['off', 'fxaa', 'smaa', 'msaa2x', 'msaa4x'],
      default: 'fxaa',
    },
    waterQuality: {
      type: 'enum',
      label: 'Water Quality',
      values: ['low', 'medium', 'high', 'ultra'],
      default: 'medium',
    },
    floraDensity: {
      type: 'number',
      label: 'Flora Density',
      min: 0,
      max: 4,
      step: 0.1,
      integer: false,
      default: 1.0,
    },
    floraProfile: {
      type: 'enum',
      label: 'Flora Profile',
      values: ['historical', 'hd'],
      default: 'historical',
    },
    viewDistance: {
      type: 'number',
      label: 'Terrain View Distance',
      min: 128,
      max: 2048,
      step: 64,
      integer: true,
      default: 512,
    },
    bloom: {
      type: 'boolean',
      label: 'Bloom',
      default: false,
    },
    ambientOcclusion: {
      type: 'enum',
      label: 'Ambient Occlusion',
      values: ['off', 'ssao', 'gtao'],
      default: 'off',
    },
    frameCap: {
      type: 'number',
      label: 'Frame Cap (0 = Uncapped)',
      min: 0,
      max: 240,
      step: 1,
      integer: true,
      default: 60,
    },
  },
  audio: {
    masterVolume: { type: 'number', label: 'Master Volume', min: 0, max: 1, step: 0.01, integer: false, default: 0.8 },
    sfxVolume: { type: 'number', label: 'SFX Volume', min: 0, max: 1, step: 0.01, integer: false, default: 0.8 },
    musicVolume: { type: 'number', label: 'Music Volume', min: 0, max: 1, step: 0.01, integer: false, default: 0.6 },
    uiVolume: { type: 'number', label: 'UI Volume', min: 0, max: 1, step: 0.01, integer: false, default: 0.7 },
    ambientVolume: { type: 'number', label: 'Ambient Volume', min: 0, max: 1, step: 0.01, integer: false, default: 0.65 },
    voiceVolume: { type: 'number', label: 'Voice Volume', min: 0, max: 1, step: 0.01, integer: false, default: 0.85 },
    masterMuted: { type: 'boolean', label: 'Mute Master', default: false },
    sfxMuted: { type: 'boolean', label: 'Mute SFX', default: false },
    musicMuted: { type: 'boolean', label: 'Mute Music', default: false },
    uiMuted: { type: 'boolean', label: 'Mute UI', default: false },
    ambientMuted: { type: 'boolean', label: 'Mute Ambient', default: false },
    voiceMuted: { type: 'boolean', label: 'Mute Voice', default: false },
  },
  controls: {
    mouseSensitivity: {
      type: 'number',
      label: 'Mouse Sensitivity',
      min: 0.1,
      max: 5,
      step: 0.05,
      integer: false,
      default: 1.0,
    },
    invertY: {
      type: 'boolean',
      label: 'Invert Y-Axis',
      default: false,
    },
    cameraFov: {
      type: 'number',
      label: 'Camera FOV',
      min: 45,
      max: 110,
      step: 1,
      integer: true,
      default: 65,
    },
    autoRun: {
      type: 'boolean',
      label: 'Auto-Run Enabled',
      default: false,
    },
    chaseCam: {
      type: 'boolean',
      label: 'Chase Camera',
      default: true,
    },
    chaseCamDistance: {
      type: 'number',
      label: 'Chase Cam Distance',
      min: 2,
      max: 24,
      step: 0.5,
      integer: false,
      default: 6.0,
    },
  },
  hud: {
    scale: {
      type: 'number',
      label: 'HUD Scale',
      min: 0.75,
      max: 1.75,
      step: 0.05,
      integer: false,
      default: 1.0,
    },
    combatSpam: {
      type: 'boolean',
      label: 'Combat Spam',
      default: true,
    },
    targetArrow: {
      type: 'boolean',
      label: 'Target Arrow',
      default: true,
    },
    damageNumbers: {
      type: 'boolean',
      label: 'Damage Numbers',
      default: true,
    },
    tooltips: {
      type: 'boolean',
      label: 'Tooltips',
      default: true,
    },
    chatTimestamps: {
      type: 'boolean',
      label: 'Chat Timestamps',
      default: false,
    },
  },
  network: {
    bandwidthProfile: {
      type: 'enum',
      label: 'Bandwidth Profile',
      values: ['low', 'balanced', 'high', 'lan'],
      default: 'balanced',
    },
    debugOverlay: {
      type: 'boolean',
      label: 'Network Debug Overlay',
      default: false,
    },
  },
});

function buildDefaultOptions() {
  const out = {};
  for (const cat of OPTION_CATEGORIES) {
    const catSchema = OPTION_SCHEMA[cat];
    const catObj = {};
    for (const key of Object.keys(catSchema)) {
      catObj[key] = catSchema[key].default;
    }
    out[cat] = catObj;
  }
  return out;
}

export const DEFAULT_OPTIONS = deepFreeze(buildDefaultOptions());

export const KEYBIND_ACTIONS = deepFreeze([
  { id: 'move.forward', label: 'Move Forward', group: 'Movement', defaultCombo: 'W' },
  { id: 'move.backward', label: 'Move Backward', group: 'Movement', defaultCombo: 'S' },
  { id: 'move.left', label: 'Strafe Left', group: 'Movement', defaultCombo: 'A' },
  { id: 'move.right', label: 'Strafe Right', group: 'Movement', defaultCombo: 'D' },
  { id: 'move.autorun', label: 'Toggle Auto-Run', group: 'Movement', defaultCombo: 'R' },
  { id: 'move.jump', label: 'Jump', group: 'Movement', defaultCombo: 'Space' },
  { id: 'combat.targetNext', label: 'Cycle Target', group: 'Combat', defaultCombo: 'Tab' },
  { id: 'combat.attack', label: 'Default Attack', group: 'Combat', defaultCombo: 'Backquote' },
  { id: 'combat.peace', label: 'Toggle Peace', group: 'Combat', defaultCombo: 'P' },
  { id: 'combat.kneel', label: 'Kneel / Stand', group: 'Combat', defaultCombo: 'C' },
  { id: 'hud.inventory', label: 'Inventory', group: 'Interface', defaultCombo: 'I' },
  { id: 'hud.map', label: 'Planetary Map', group: 'Interface', defaultCombo: 'V' },
  { id: 'hud.character', label: 'Character Sheet', group: 'Interface', defaultCombo: 'K' },
  { id: 'hud.questLog', label: 'Quest Journal', group: 'Interface', defaultCombo: 'J' },
  { id: 'hud.options', label: 'Options Menu', group: 'Interface', defaultCombo: 'Ctrl+O' },
  { id: 'toolbar.slot1', label: 'Toolbar Slot 1', group: 'Toolbar', defaultCombo: 'F1' },
  { id: 'toolbar.slot2', label: 'Toolbar Slot 2', group: 'Toolbar', defaultCombo: 'F2' },
  { id: 'toolbar.slot3', label: 'Toolbar Slot 3', group: 'Toolbar', defaultCombo: 'F3' },
  { id: 'toolbar.slot4', label: 'Toolbar Slot 4', group: 'Toolbar', defaultCombo: 'F4' },
  { id: 'toolbar.paneNext', label: 'Next Toolbar Pane', group: 'Toolbar', defaultCombo: 'Shift+F1' },
  { id: 'camera.toggleChase', label: 'Toggle Chase Cam', group: 'Camera', defaultCombo: 'Y' },
]);

export const DEFAULT_KEYBINDS = deepFreeze(
  Object.fromEntries(KEYBIND_ACTIONS.map((a) => [a.id, a.defaultCombo])),
);

const MODIFIER_ORDER = Object.freeze(['Ctrl', 'Alt', 'Shift', 'Meta']);
const MODIFIER_ALIASES = Object.freeze({
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
  cmd: 'Meta',
  command: 'Meta',
  super: 'Meta',
  win: 'Meta',
});

const KEY_ALIASES = Object.freeze({
  escape: 'Escape',
  esc: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  space: 'Space',
  spacebar: 'Space',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  ins: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  backquote: 'Backquote',
  '`': 'Backquote',
  '~': 'Backquote',
  minus: 'Minus',
  '-': 'Minus',
  equal: 'Equal',
  '=': 'Equal',
  bracketleft: 'BracketLeft',
  '[': 'BracketLeft',
  bracketright: 'BracketRight',
  ']': 'BracketRight',
  backslash: 'Backslash',
  '\\': 'Backslash',
  semicolon: 'Semicolon',
  ';': 'Semicolon',
  quote: 'Quote',
  "'": 'Quote',
  comma: 'Comma',
  ',': 'Comma',
  period: 'Period',
  '.': 'Period',
  slash: 'Slash',
  '/': 'Slash',
  capslock: 'CapsLock',
  pause: 'Pause',
  printscreen: 'PrintScreen',
  numpadadd: 'NumpadAdd',
  numpadsubtract: 'NumpadSubtract',
  numpadmultiply: 'NumpadMultiply',
  numpaddivide: 'NumpadDivide',
  numpadenter: 'NumpadEnter',
  numpaddecimal: 'NumpadDecimal',
});

export const RESERVED_KEY_COMBOS = Object.freeze([
  'Ctrl+W',
  'Ctrl+T',
  'Ctrl+N',
  'Ctrl+Q',
  'Ctrl+R',
  'Ctrl+L',
  'Ctrl+H',
  'Ctrl+J',
  'Ctrl+Shift+T',
  'Ctrl+Shift+N',
  'Ctrl+Shift+W',
  'Ctrl+Shift+R',
  'Ctrl+Shift+I',
  'Ctrl+Shift+J',
  'Ctrl+Shift+C',
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Ctrl+F4',
  'Ctrl+F5',
  'Meta+W',
  'Meta+T',
  'Meta+N',
  'Meta+Q',
  'Meta+R',
  'Meta+L',
  'Meta+Shift+T',
  'Meta+Shift+N',
  'Meta+Shift+W',
  'Alt+F4',
  'Alt+Tab',
  'F5',
  'F11',
  'F12',
]);

const RESERVED_KEY_COMBO_SET = new Set(RESERVED_KEY_COMBOS);

function normalizeMainKey(token) {
  if (!token) return null;
  const lower = token.toLowerCase();
  if (/^[a-z]$/.test(lower)) return lower.toUpperCase();
  if (/^[0-9]$/.test(lower)) return lower;
  const fnMatch = /^f([1-9]|1[0-2])$/.exec(lower);
  if (fnMatch) return `F${fnMatch[1]}`;
  const numMatch = /^numpad([0-9])$/.exec(lower);
  if (numMatch) return `Numpad${numMatch[1]}`;
  if (Object.hasOwn(KEY_ALIASES, lower)) return KEY_ALIASES[lower];
  return null;
}

export function canonicalizeKeyCombo(combo) {
  if (typeof combo !== 'string') return null;
  const trimmed = combo.trim();
  if (!trimmed || trimmed.length > MAX_COMBO_CHARS) return null;

  // Preserve literal '+' only if invalid; splitting on '+' rejects trailing/leading/empty segments.
  const parts = trimmed.split('+');
  const mods = new Set();
  let mainKey = null;

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return null;
    const lower = part.toLowerCase();
    if (Object.hasOwn(MODIFIER_ALIASES, lower)) {
      const mod = MODIFIER_ALIASES[lower];
      if (mods.has(mod)) return null; // duplicate modifier
      mods.add(mod);
      continue;
    }
    const normalized = normalizeMainKey(part);
    if (!normalized || mainKey !== null) return null; // invalid or multiple main keys
    mainKey = normalized;
  }

  if (!mainKey) return null;
  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m));
  return orderedMods.length > 0 ? `${orderedMods.join('+')}+${mainKey}` : mainKey;
}

export function isReservedKeyCombo(combo) {
  const canonical = canonicalizeKeyCombo(combo);
  if (!canonical) return false;
  return RESERVED_KEY_COMBO_SET.has(canonical);
}

function matchingGraphicsPreset(graphics) {
  for (const presetName of GRAPHICS_PRESET_NAMES) {
    const preset = GRAPHICS_PRESETS[presetName];
    let match = true;
    for (const key of Object.keys(preset)) {
      if (key === 'preset') continue;
      if (graphics[key] !== preset[key]) {
        match = false;
        break;
      }
    }
    if (match) return presetName;
  }
  return 'custom';
}

function computeConflicts(keybinds) {
  const byCombo = new Map();
  for (const actionId of Object.keys(keybinds)) {
    const combo = keybinds[actionId];
    if (!combo) continue;
    let list = byCombo.get(combo);
    if (!list) {
      list = [];
      byCombo.set(combo, list);
    }
    list.push(actionId);
  }
  const conflicts = [];
  for (const [combo, actions] of byCombo.entries()) {
    if (actions.length > 1) {
      conflicts.push(Object.freeze({
        combo,
        actions: Object.freeze([...actions].sort()),
      }));
    }
  }
  conflicts.sort((a, b) => a.combo.localeCompare(b.combo));
  return Object.freeze(conflicts);
}

function computeDerived(options) {
  const { audio, graphics, controls } = options;
  const master = audio.masterMuted ? 0 : audio.masterVolume;
  const eff = (vol, muted) => (muted ? 0 : Math.round(master * vol * 10000) / 10000);
  const derivedAudio = Object.freeze({
    master: roundToStep(master, false),
    sfx: eff(audio.sfxVolume, audio.sfxMuted),
    music: eff(audio.musicVolume, audio.musicMuted),
    ui: eff(audio.uiVolume, audio.uiMuted),
    ambient: eff(audio.ambientVolume, audio.ambientMuted),
    voice: eff(audio.voiceVolume, audio.voiceMuted),
  });

  // Wire directly to DeterministicFloraSeeder so historical profile strictly pins densityMultiplier to 1.
  const seeder = new DeterministicFloraSeeder({
    profile: graphics.floraProfile,
    densityMultiplier: graphics.floraDensity,
  });
  const derivedFlora = Object.freeze({
    profile: seeder.profile,
    densityMultiplier: seeder.densityMultiplier,
    requestedDensity: graphics.floraDensity,
  });

  const derivedCamera = Object.freeze({
    fov: controls.cameraFov,
    chaseCam: controls.chaseCam,
    distance: controls.chaseCamDistance,
    maxPitchFabs: CAMERA_BOUNDS.maxPitchFabs,
    thirdPersonMinPitch: CAMERA_BOUNDS.thirdPersonMinPitch,
  });

  return Object.freeze({
    audio: derivedAudio,
    flora: derivedFlora,
    camera: derivedCamera,
  });
}

function cloneOptionsMutable(src) {
  const out = {};
  for (const cat of OPTION_CATEGORIES) {
    out[cat] = { ...src[cat] };
  }
  return out;
}

function freezeOptions(src) {
  const out = {};
  for (const cat of OPTION_CATEGORIES) {
    out[cat] = Object.freeze({ ...src[cat] });
  }
  return Object.freeze(out);
}

function buildActionRegistry(customActions) {
  const list = KEYBIND_ACTIONS.map((a) => ({ ...a }));
  const byId = new Map(list.map((a) => [a.id, a]));

  if (Array.isArray(customActions)) {
    for (const entry of customActions) {
      if (!isPlainObject(entry)) continue;
      if (isForbiddenKey(entry.id) || !SAFE_ACTION_ID_RE.test(entry.id)) continue;
      if (byId.has(entry.id)) continue;
      let defaultCombo = null;
      if (entry.defaultCombo !== null && entry.defaultCombo !== undefined) {
        const canon = canonicalizeKeyCombo(entry.defaultCombo);
        if (canon && !RESERVED_KEY_COMBO_SET.has(canon)) {
          defaultCombo = canon;
        }
      }
      const normalized = {
        id: entry.id,
        label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : entry.id,
        group: typeof entry.group === 'string' && entry.group.trim() ? entry.group.trim() : 'Custom',
        defaultCombo,
      };
      list.push(normalized);
      byId.set(normalized.id, normalized);
    }
  }

  return {
    actions: Object.freeze(list.map((a) => Object.freeze(a))),
    actionIds: new Set(byId.keys()),
    defaultKeybinds: Object.freeze(
      Object.fromEntries(list.map((a) => [a.id, a.defaultCombo])),
    ),
  };
}

function hasForbiddenKeysDeep(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return false;
  if (seen.has(value)) return true; // reject circular refs
  seen.add(value);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (isForbiddenKey(key)) return true;
    if (hasForbiddenKeysDeep(value[key], seen)) return true;
  }
  seen.delete(value);
  return false;
}

function validateConfigPayload(jsonOrObj, currentOptions, currentKeybinds, actionIds) {
  let parsed;
  if (typeof jsonOrObj === 'string') {
    if (jsonOrObj.length > MAX_IMPORT_CHARS) {
      return { ok: false, reason: 'payloadTooLarge' };
    }
    try {
      parsed = JSON.parse(jsonOrObj);
    } catch {
      return { ok: false, reason: 'invalidJson' };
    }
  } else if (isPlainObject(jsonOrObj)) {
    parsed = jsonOrObj;
  } else {
    return { ok: false, reason: 'invalidConfigType' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, reason: 'invalidConfigType' };
  }
  if (hasForbiddenKeysDeep(parsed)) {
    return { ok: false, reason: 'forbiddenKey' };
  }

  const allowedTopKeys = new Set(['schemaVersion', 'options', 'keybinds']);
  for (const key of Object.keys(parsed)) {
    if (!allowedTopKeys.has(key)) {
      return { ok: false, reason: 'unknownTopLevelKey', path: key };
    }
  }

  if (Object.hasOwn(parsed, 'schemaVersion')) {
    if (parsed.schemaVersion !== OPTION_SCHEMA_VERSION) {
      return { ok: false, reason: 'unsupportedSchemaVersion', path: 'schemaVersion' };
    }
  }

  const stagedOptions = cloneOptionsMutable(currentOptions);
  const stagedKeybinds = { ...currentKeybinds };

  if (Object.hasOwn(parsed, 'options')) {
    if (!isPlainObject(parsed.options)) {
      return { ok: false, reason: 'invalidOptionsObject', path: 'options' };
    }
    for (const cat of Object.keys(parsed.options)) {
      if (isForbiddenKey(cat)) {
        return { ok: false, reason: 'forbiddenKey', path: `options.${cat}` };
      }
      if (!Object.hasOwn(OPTION_SCHEMA, cat)) {
        return { ok: false, reason: 'unknownCategory', path: `options.${cat}` };
      }
      const rawCat = parsed.options[cat];
      if (!isPlainObject(rawCat)) {
        return { ok: false, reason: 'invalidCategoryObject', path: `options.${cat}` };
      }
      const catSchema = OPTION_SCHEMA[cat];
      for (const key of Object.keys(rawCat)) {
        if (isForbiddenKey(key)) {
          return { ok: false, reason: 'forbiddenKey', path: `options.${cat}.${key}` };
        }
        if (!Object.hasOwn(catSchema, key)) {
          return { ok: false, reason: 'unknownKey', path: `options.${cat}.${key}` };
        }
        const spec = catSchema[key];
        const value = rawCat[key];
        if (spec.type === 'number') {
          if (!isFiniteNumber(value)) {
            return { ok: false, reason: 'invalidNumber', path: `options.${cat}.${key}` };
          }
          if (spec.integer && !Number.isInteger(value)) {
            return { ok: false, reason: 'nonInteger', path: `options.${cat}.${key}` };
          }
          if (value < spec.min || value > spec.max) {
            return { ok: false, reason: 'outOfRange', path: `options.${cat}.${key}` };
          }
          stagedOptions[cat][key] = roundToStep(value, spec.integer);
        } else if (spec.type === 'boolean') {
          if (typeof value !== 'boolean') {
            return { ok: false, reason: 'invalidBoolean', path: `options.${cat}.${key}` };
          }
          stagedOptions[cat][key] = value;
        } else if (spec.type === 'enum') {
          if (typeof value !== 'string' || !spec.values.includes(value)) {
            return { ok: false, reason: 'invalidEnum', path: `options.${cat}.${key}` };
          }
          stagedOptions[cat][key] = value;
        }
      }
    }
    // Keep preset synchronized with actual graphics settings if graphics were provided.
    if (Object.hasOwn(parsed.options, 'graphics')) {
      const providedPreset = Object.hasOwn(parsed.options.graphics, 'preset')
        ? parsed.options.graphics.preset
        : null;
      const derivedPreset = matchingGraphicsPreset(stagedOptions.graphics);
      if (providedPreset && providedPreset !== 'custom' && derivedPreset !== providedPreset) {
        // Explicit mismatch between preset label and values is inconsistent; check if only preset was passed.
        const gKeys = Object.keys(parsed.options.graphics);
        if (gKeys.length === 1 && gKeys[0] === 'preset') {
          stagedOptions.graphics = { ...GRAPHICS_PRESETS[providedPreset] };
        } else {
          stagedOptions.graphics.preset = derivedPreset;
        }
      } else {
        stagedOptions.graphics.preset = derivedPreset;
      }
    }
  }

  if (Object.hasOwn(parsed, 'keybinds')) {
    if (!isPlainObject(parsed.keybinds)) {
      return { ok: false, reason: 'invalidKeybindsObject', path: 'keybinds' };
    }
    for (const actionId of Object.keys(parsed.keybinds)) {
      if (isForbiddenKey(actionId)) {
        return { ok: false, reason: 'forbiddenKey', path: `keybinds.${actionId}` };
      }
      if (!SAFE_ACTION_ID_RE.test(actionId) || !actionIds.has(actionId)) {
        return { ok: false, reason: 'unknownAction', path: `keybinds.${actionId}` };
      }
      const rawCombo = parsed.keybinds[actionId];
      if (rawCombo === null) {
        stagedKeybinds[actionId] = null;
        continue;
      }
      const canonical = canonicalizeKeyCombo(rawCombo);
      if (!canonical) {
        return { ok: false, reason: 'invalidCombo', path: `keybinds.${actionId}` };
      }
      if (RESERVED_KEY_COMBO_SET.has(canonical)) {
        return { ok: false, reason: 'reservedCombo', path: `keybinds.${actionId}`, combo: canonical };
      }
      stagedKeybinds[actionId] = canonical;
    }

    const conflicts = computeConflicts(stagedKeybinds);
    if (conflicts.length > 0) {
      return {
        ok: false,
        reason: 'duplicateKeybind',
        path: 'keybinds',
        combo: conflicts[0].combo,
        actions: conflicts[0].actions,
      };
    }
  }

  return { ok: true, options: stagedOptions, keybinds: stagedKeybinds };
}

export function createOptionsKeybindsRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const storage =
    options.storage &&
    typeof options.storage === 'object' &&
    (typeof options.storage.getItem === 'function' || typeof options.storage.setItem === 'function')
      ? options.storage
      : null;
  const storageKey =
    typeof options.storageKey === 'string' && options.storageKey.trim()
      ? options.storageKey.trim()
      : DEFAULT_STORAGE_KEY;

  const { actions, actionIds, defaultKeybinds } = buildActionRegistry(options.actions);

  let stateOptions = cloneOptionsMutable(DEFAULT_OPTIONS);
  let stateKeybinds = { ...defaultKeybinds };
  let lastConflict = null;
  let lastStorageError = null;
  let revision = 0;
  const subscribers = new Set();

  function buildSerializedPayload() {
    return JSON.stringify(
      {
        schemaVersion: OPTION_SCHEMA_VERSION,
        options: stateOptions,
        keybinds: stateKeybinds,
      },
      null,
      2,
    );
  }

  function persist() {
    if (!storage || typeof storage.setItem !== 'function') return;
    try {
      storage.setItem(storageKey, buildSerializedPayload());
      lastStorageError = null;
    } catch (err) {
      lastStorageError = err && typeof err.message === 'string' ? err.message : 'storageWriteFailed';
    }
  }

  function loadFromStorage() {
    if (!storage || typeof storage.getItem !== 'function') return;
    let raw;
    try {
      raw = storage.getItem(storageKey);
      lastStorageError = null;
    } catch (err) {
      lastStorageError = err && typeof err.message === 'string' ? err.message : 'storageReadFailed';
      return;
    }
    if (typeof raw !== 'string' || !raw.trim()) return;
    const result = validateConfigPayload(raw, DEFAULT_OPTIONS, defaultKeybinds, actionIds);
    if (result.ok) {
      stateOptions = result.options;
      stateKeybinds = result.keybinds;
    }
  }

  function makeSnapshot() {
    return Object.freeze({
      schemaVersion: OPTION_SCHEMA_VERSION,
      revision,
      options: freezeOptions(stateOptions),
      keybinds: Object.freeze({ ...stateKeybinds }),
      actions,
      presets: GRAPHICS_PRESET_NAMES,
      schema: OPTION_SCHEMA,
      conflicts: computeConflicts(stateKeybinds),
      lastConflict: lastConflict ? Object.freeze({ ...lastConflict }) : null,
      derived: computeDerived(stateOptions),
      persistence: Object.freeze({
        enabled: Boolean(storage),
        key: storageKey,
        lastError: lastStorageError,
      }),
    });
  }

  function notify() {
    revision += 1;
    const snap = makeSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
  }

  function commitChange() {
    persist();
    notify();
  }

  function findActionForCombo(combo, excludeActionId = null) {
    for (const actionId of Object.keys(stateKeybinds)) {
      if (actionId === excludeActionId) continue;
      if (stateKeybinds[actionId] === combo) return actionId;
    }
    return null;
  }

  function getOption(cat, key) {
    if (isForbiddenKey(cat) || !Object.hasOwn(OPTION_SCHEMA, cat)) return undefined;
    if (isForbiddenKey(key) || !Object.hasOwn(OPTION_SCHEMA[cat], key)) return undefined;
    return stateOptions[cat][key];
  }

  function applyPreset(name) {
    if (typeof name !== 'string') {
      return Object.freeze({ ok: false, reason: 'unknownPreset' });
    }
    const normalized = name.trim().toLowerCase();
    if (!Object.hasOwn(GRAPHICS_PRESETS, normalized)) {
      return Object.freeze({ ok: false, reason: 'unknownPreset' });
    }
    stateOptions.graphics = { ...GRAPHICS_PRESETS[normalized] };
    commitChange();
    return Object.freeze({
      ok: true,
      preset: normalized,
      graphics: Object.freeze({ ...stateOptions.graphics }),
    });
  }

  function setOption(cat, key, value) {
    if (isForbiddenKey(cat)) return Object.freeze({ ok: false, reason: 'forbiddenKey' });
    if (!Object.hasOwn(OPTION_SCHEMA, cat)) return Object.freeze({ ok: false, reason: 'unknownCategory' });
    if (isForbiddenKey(key)) return Object.freeze({ ok: false, reason: 'forbiddenKey' });
    if (!Object.hasOwn(OPTION_SCHEMA[cat], key)) return Object.freeze({ ok: false, reason: 'unknownKey' });

    if (cat === 'graphics' && key === 'preset') {
      return applyPreset(value);
    }

    const spec = OPTION_SCHEMA[cat][key];
    let nextValue;
    let clamped = false;

    if (spec.type === 'number') {
      if (!isFiniteNumber(value)) {
        return Object.freeze({ ok: false, reason: 'invalidNumber' });
      }
      const bounded = clamp(value, spec.min, spec.max);
      nextValue = roundToStep(bounded, spec.integer);
      clamped = nextValue !== value;
    } else if (spec.type === 'boolean') {
      if (typeof value !== 'boolean') {
        return Object.freeze({ ok: false, reason: 'invalidBoolean' });
      }
      nextValue = value;
    } else if (spec.type === 'enum') {
      if (typeof value !== 'string' || !spec.values.includes(value)) {
        return Object.freeze({ ok: false, reason: 'invalidEnum' });
      }
      nextValue = value;
    } else {
      return Object.freeze({ ok: false, reason: 'invalidSchemaType' });
    }

    stateOptions[cat][key] = nextValue;
    if (cat === 'graphics') {
      stateOptions.graphics.preset = matchingGraphicsPreset(stateOptions.graphics);
    }

    commitChange();
    return Object.freeze({
      ok: true,
      category: cat,
      key,
      value: nextValue,
      clamped,
    });
  }

  function bindKey(actionId, combo, bindOpts = {}) {
    if (isForbiddenKey(actionId) || !SAFE_ACTION_ID_RE.test(actionId)) {
      return Object.freeze({ ok: false, reason: 'invalidActionId' });
    }
    if (!actionIds.has(actionId)) {
      return Object.freeze({ ok: false, reason: 'unknownAction' });
    }

    const canonical = canonicalizeKeyCombo(combo);
    if (!canonical) {
      return Object.freeze({ ok: false, reason: 'invalidCombo' });
    }
    if (RESERVED_KEY_COMBO_SET.has(canonical)) {
      return Object.freeze({ ok: false, reason: 'reservedCombo', combo: canonical });
    }

    const conflictAction = findActionForCombo(canonical, actionId);
    const onConflict =
      isPlainObject(bindOpts) && (bindOpts.onConflict === 'swap' || bindOpts.onConflict === 'steal')
        ? bindOpts.onConflict
        : 'reject';

    if (conflictAction && onConflict === 'reject') {
      lastConflict = { actionId, combo: canonical, conflictWith: conflictAction };
      notify();
      return Object.freeze({
        ok: false,
        reason: 'conflict',
        actionId,
        combo: canonical,
        conflictWith: conflictAction,
      });
    }

    const previousCombo = stateKeybinds[actionId];
    let swappedWith = null;

    if (conflictAction && onConflict === 'swap') {
      stateKeybinds[conflictAction] = previousCombo ?? null;
      swappedWith = conflictAction;
    } else if (conflictAction && onConflict === 'steal') {
      stateKeybinds[conflictAction] = null;
      swappedWith = conflictAction;
    }

    stateKeybinds[actionId] = canonical;
    lastConflict = null;
    commitChange();

    return Object.freeze({
      ok: true,
      actionId,
      combo: canonical,
      previousCombo: previousCombo ?? null,
      resolvedConflictWith: swappedWith,
    });
  }

  function unbindKey(actionId) {
    if (isForbiddenKey(actionId) || !SAFE_ACTION_ID_RE.test(actionId)) {
      return Object.freeze({ ok: false, reason: 'invalidActionId' });
    }
    if (!actionIds.has(actionId)) {
      return Object.freeze({ ok: false, reason: 'unknownAction' });
    }
    const previousCombo = stateKeybinds[actionId] ?? null;
    stateKeybinds[actionId] = null;
    if (lastConflict && (lastConflict.actionId === actionId || lastConflict.conflictWith === actionId)) {
      lastConflict = null;
    }
    commitChange();
    return Object.freeze({ ok: true, actionId, previousCombo });
  }

  function resolveAction(combo) {
    const canonical = canonicalizeKeyCombo(combo);
    if (!canonical) return null;
    return findActionForCombo(canonical, null);
  }

  function resetCategory(cat) {
    if (isForbiddenKey(cat)) {
      return Object.freeze({ ok: false, reason: 'forbiddenKey' });
    }
    if (cat === 'keybinds') {
      stateKeybinds = { ...defaultKeybinds };
      lastConflict = null;
      commitChange();
      return Object.freeze({ ok: true, category: 'keybinds' });
    }
    if (!Object.hasOwn(OPTION_SCHEMA, cat)) {
      return Object.freeze({ ok: false, reason: 'unknownCategory' });
    }
    stateOptions[cat] = { ...DEFAULT_OPTIONS[cat] };
    commitChange();
    return Object.freeze({ ok: true, category: cat });
  }

  function exportConfig() {
    return buildSerializedPayload();
  }

  function importConfig(jsonOrObj) {
    const result = validateConfigPayload(jsonOrObj, stateOptions, stateKeybinds, actionIds);
    if (!result.ok) {
      return Object.freeze(result);
    }
    stateOptions = result.options;
    stateKeybinds = result.keybinds;
    lastConflict = null;
    commitChange();
    return Object.freeze({ ok: true, applied: true });
  }

  function reset() {
    stateOptions = cloneOptionsMutable(DEFAULT_OPTIONS);
    stateKeybinds = { ...defaultKeybinds };
    lastConflict = null;
    commitChange();
    return Object.freeze({ ok: true });
  }

  const maxSubscribers = 64;

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    if (!subscribers.has(fn) && subscribers.size >= maxSubscribers) {
      throw new RangeError(`Subscriber cap reached (${maxSubscribers})`);
    }
    subscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      subscribers.delete(fn);
    };
  }

  // Load persisted config on startup if a storage adapter was supplied.
  loadFromStorage();

  return Object.freeze({
    getOption,
    setOption,
    applyPreset,
    bindKey,
    unbindKey,
    resolveAction,
    resetCategory,
    exportConfig,
    importConfig,
    getSnapshot: makeSnapshot,
    subscribe,
    reset,
  });
}

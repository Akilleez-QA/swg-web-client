// Live JTL Space Chassis Paint, Trim Colors & Decal Presets runtime.
// Pure browser-safe ES module with zero external runtime dependencies.
// Wires existing SWG Source parity modules:
//   - object-baselines-ship.js (SHIP_OBJECT_TAGS, SHIP_OBJECT_SCHEMAS, WIRE_TAG_TO_SHIP_OBJECT)
//   - ui-mediators.js          (SAFE_KEY_RE, SAFE_SLOT_RE, sanitizeMacroText)
//   - index.js                 (PARITY_OBJECT_TAGS, getParityCoverageSummary)

import {
  PARITY_OBJECT_TAGS,
  getParityCoverageSummary,
} from './index.js';
import {
  SHIP_OBJECT_SCHEMAS,
  SHIP_OBJECT_TAGS,
  WIRE_TAG_TO_SHIP_OBJECT,
} from './object-baselines-ship.js';
import {
  SAFE_KEY_RE,
  SAFE_SLOT_RE,
  sanitizeMacroText,
} from './ui-mediators.js';

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'hasOwnProperty',
  'toString',
  'valueOf',
]);

const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const HEX_6_RE = /^#?([0-9a-f]{6})$/i;
const HEX_3_RE = /^#?([0-9a-f]{3})$/i;

export const SPACE_CHASSIS_PAINT_LIMITS = Object.freeze({
  maxCustomSchemes: 16,
  minCustomSchemesCap: 1,
  maxCustomSchemesCap: 64,
  maxLabelLength: 48,
  maxSubscribers: 32,
  maxHistory: 64,
  minOpacity: 0,
  maxOpacity: 1,
  maxColorChannel: 255,
  maxSlots: 5,
  maxDecalSlots: 3,
});

export const PAINT_SLOTS = Object.freeze([
  Object.freeze({ key: 'primary', label: 'Primary Hull', description: 'Main fuselage and wing plating' }),
  Object.freeze({ key: 'secondary', label: 'Secondary Hull', description: 'Accent panels and structural plating' }),
  Object.freeze({ key: 'trim', label: 'Trim & Markings', description: 'Squadron stripes and wingtip trim' }),
  Object.freeze({ key: 'engine_glow', label: 'Engine Glow', description: 'Ion drive and thruster exhaust hue' }),
  Object.freeze({ key: 'cockpit_tint', label: 'Cockpit Tint', description: 'Canopy transparisteel tint' }),
]);

export const PAINT_SLOT_KEYS = Object.freeze(PAINT_SLOTS.map((slot) => slot.key));
const PAINT_SLOT_SET = new Set(PAINT_SLOT_KEYS);

export const DECAL_SLOTS = Object.freeze([
  Object.freeze({ key: 'wing_upper', label: 'Upper Wing' }),
  Object.freeze({ key: 'fuselage_nose', label: 'Fuselage Nose' }),
  Object.freeze({ key: 'tail_fin', label: 'Tail Fin' }),
]);

export const DECAL_SLOT_KEYS = Object.freeze(DECAL_SLOTS.map((slot) => slot.key));
const DECAL_SLOT_SET = new Set(DECAL_SLOT_KEYS);

export const DECAL_CATALOG = Object.freeze([
  Object.freeze({ id: 'none', label: 'None', faction: 'any', pattern: 'blank' }),
  Object.freeze({ id: 'rebel_starbird', label: 'Alliance Starbird', faction: 'rebel', pattern: 'emblem' }),
  Object.freeze({ id: 'imperial_crest', label: 'Imperial Crest', faction: 'imperial', pattern: 'emblem' }),
  Object.freeze({ id: 'squadron_stripes', label: 'Squadron Stripes', faction: 'any', pattern: 'stripe' }),
  Object.freeze({ id: 'sunburst_flames', label: 'Sunburst Flames', faction: 'neutral', pattern: 'flame' }),
  Object.freeze({ id: 'mythosaur_skull', label: 'Mythosaur Skull', faction: 'neutral', pattern: 'emblem' }),
  Object.freeze({ id: 'bounty_mark', label: 'Bounty Guild Mark', faction: 'neutral', pattern: 'emblem' }),
  Object.freeze({ id: 'corellian_stripe', label: 'Corellian Bloodstripe', faction: 'rebel', pattern: 'stripe' }),
]);

const DECAL_MAP = new Map(DECAL_CATALOG.map((d) => [d.id, d]));

function freezeColor(hex) {
  const clean = hex.toLowerCase();
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return Object.freeze({
    hex: clean,
    rgb: Object.freeze({ r, g, b }),
  });
}

function freezeColorMap(colors) {
  return Object.freeze({
    primary: freezeColor(colors.primary),
    secondary: freezeColor(colors.secondary),
    trim: freezeColor(colors.trim),
    engine_glow: freezeColor(colors.engine_glow),
    cockpit_tint: freezeColor(colors.cockpit_tint),
  });
}

function makeDefaultDecals() {
  return Object.freeze({
    wing_upper: Object.freeze({ decalId: 'none', opacity: 1 }),
    fuselage_nose: Object.freeze({ decalId: 'none', opacity: 1 }),
    tail_fin: Object.freeze({ decalId: 'none', opacity: 1 }),
  });
}

export const CHASSIS_PAINT_CATALOG = Object.freeze([
  Object.freeze({
    id: 'xwing',
    name: 'T-65 X-Wing',
    shipClass: 'light_fighter',
    faction: 'rebel',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1001,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#d9d6cf',
      secondary: '#7a7f86',
      trim: '#b83227',
      engine_glow: '#ff6b4a',
      cockpit_tint: '#2f4b5c',
    }),
  }),
  Object.freeze({
    id: 'tie_interceptor',
    name: 'TIE/IN Interceptor',
    shipClass: 'interceptor',
    faction: 'imperial',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1002,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#5e6b78',
      secondary: '#262b30',
      trim: '#8f9aa6',
      engine_glow: '#6fe3ff',
      cockpit_tint: '#14191f',
    }),
  }),
  Object.freeze({
    id: 'z95',
    name: 'Z-95 Headhunter',
    shipClass: 'light_fighter',
    faction: 'neutral',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1003,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#c9c1b2',
      secondary: '#6e6a63',
      trim: '#3c6e8f',
      engine_glow: '#ff944d',
      cockpit_tint: '#324852',
    }),
  }),
  Object.freeze({
    id: 'ywing',
    name: 'BTL-A4 Y-Wing',
    shipClass: 'heavy_fighter',
    faction: 'rebel',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1004,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#cfc8ba',
      secondary: '#5b5e61',
      trim: '#d4a029',
      engine_glow: '#67b7ff',
      cockpit_tint: '#293e4c',
    }),
  }),
  Object.freeze({
    id: 'dunelizard',
    name: 'Dunelizard Fighter',
    shipClass: 'medium_fighter',
    faction: 'neutral',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1005,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#8c6b4a',
      secondary: '#4c3e32',
      trim: '#c9883a',
      engine_glow: '#7cff8e',
      cockpit_tint: '#2e3830',
    }),
  }),
  Object.freeze({
    id: 'kimogila',
    name: 'M12-L Kimogila',
    shipClass: 'heavy_fighter',
    faction: 'neutral',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1006,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#5c5347',
      secondary: '#2d2822',
      trim: '#a84b2a',
      engine_glow: '#ffae3d',
      cockpit_tint: '#222b2e',
    }),
  }),
  Object.freeze({
    id: 'yt1300',
    name: 'YT-1300 Light Freighter',
    shipClass: 'pob_freighter',
    faction: 'neutral',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1007,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#c2bdb3',
      secondary: '#696660',
      trim: '#7d2f2b',
      engine_glow: '#88d4ff',
      cockpit_tint: '#2e3d47',
    }),
  }),
  Object.freeze({
    id: 'vt49',
    name: 'VT-49 Decimator',
    shipClass: 'pob_gunship',
    faction: 'imperial',
    wireTag: SHIP_OBJECT_TAGS.SHIP,
    chassisTypeHash: 0x1008,
    slots: PAINT_SLOT_KEYS,
    decalSlots: DECAL_SLOT_KEYS,
    defaults: freezeColorMap({
      primary: '#414952',
      secondary: '#1e2226',
      trim: '#737f8c',
      engine_glow: '#ff4f42',
      cockpit_tint: '#181e24',
    }),
  }),
]);

const CHASSIS_MAP = new Map(CHASSIS_PAINT_CATALOG.map((c) => [c.id, c]));

export const PAINT_PRESETS = Object.freeze([
  // Rebel presets
  Object.freeze({
    id: 'rebel_red_squadron',
    name: 'Red Squadron',
    faction: 'rebel',
    colors: freezeColorMap({
      primary: '#dedad2',
      secondary: '#6b7075',
      trim: '#c42b23',
      engine_glow: '#ff6f4c',
      cockpit_tint: '#2c4657',
    }),
    decal: Object.freeze({ slot: 'wing_upper', decalId: 'rebel_starbird', opacity: 0.9 }),
  }),
  Object.freeze({
    id: 'rebel_rogue_squadron',
    name: 'Rogue Squadron',
    faction: 'rebel',
    colors: freezeColorMap({
      primary: '#c8cdd1',
      secondary: '#4a5561',
      trim: '#a82e29',
      engine_glow: '#ff7d52',
      cockpit_tint: '#243a47',
    }),
    decal: Object.freeze({ slot: 'fuselage_nose', decalId: 'corellian_stripe', opacity: 0.95 }),
  }),
  Object.freeze({
    id: 'rebel_gold_squadron',
    name: 'Gold Squadron',
    faction: 'rebel',
    colors: freezeColorMap({
      primary: '#d4ccb8',
      secondary: '#595954',
      trim: '#e0ad22',
      engine_glow: '#5cb3ff',
      cockpit_tint: '#2c3d45',
    }),
    decal: Object.freeze({ slot: 'wing_upper', decalId: 'squadron_stripes', opacity: 0.85 }),
  }),
  // Imperial presets
  Object.freeze({
    id: 'imperial_navy_grey',
    name: 'Imperial Navy Grey',
    faction: 'imperial',
    colors: freezeColorMap({
      primary: '#5d6b78',
      secondary: '#262b30',
      trim: '#8a96a3',
      engine_glow: '#6be0ff',
      cockpit_tint: '#141a20',
    }),
    decal: Object.freeze({ slot: 'wing_upper', decalId: 'imperial_crest', opacity: 0.9 }),
  }),
  Object.freeze({
    id: 'imperial_royal_guard',
    name: 'Royal Guard Crimson',
    faction: 'imperial',
    colors: freezeColorMap({
      primary: '#7a161b',
      secondary: '#1d1d21',
      trim: '#c92a2e',
      engine_glow: '#ff4747',
      cockpit_tint: '#121216',
    }),
    decal: Object.freeze({ slot: 'tail_fin', decalId: 'imperial_crest', opacity: 1 }),
  }),
  Object.freeze({
    id: 'imperial_181st_shadow',
    name: '181st Shadow Stripe',
    faction: 'imperial',
    colors: freezeColorMap({
      primary: '#3f4852',
      secondary: '#171a1f',
      trim: '#b31f24',
      engine_glow: '#70e8ff',
      cockpit_tint: '#0f1317',
    }),
    decal: Object.freeze({ slot: 'wing_upper', decalId: 'squadron_stripes', opacity: 0.95 }),
  }),
  // Neutral presets
  Object.freeze({
    id: 'neutral_corellian_freelancer',
    name: 'Corellian Freelancer',
    faction: 'neutral',
    colors: freezeColorMap({
      primary: '#c7bfb0',
      secondary: '#5e5c57',
      trim: '#2f6c96',
      engine_glow: '#75ccff',
      cockpit_tint: '#2c3d47',
    }),
    decal: Object.freeze({ slot: 'fuselage_nose', decalId: 'corellian_stripe', opacity: 0.85 }),
  }),
  Object.freeze({
    id: 'neutral_hutt_ochre',
    name: 'Hutt Cartel Ochre',
    faction: 'neutral',
    colors: freezeColorMap({
      primary: '#b58b3c',
      secondary: '#453b2c',
      trim: '#7d4a26',
      engine_glow: '#95ff69',
      cockpit_tint: '#293026',
    }),
    decal: Object.freeze({ slot: 'wing_upper', decalId: 'bounty_mark', opacity: 0.85 }),
  }),
  Object.freeze({
    id: 'neutral_black_sun',
    name: 'Black Sun Obsidian',
    faction: 'neutral',
    colors: freezeColorMap({
      primary: '#222429',
      secondary: '#141517',
      trim: '#d99826',
      engine_glow: '#ff9c33',
      cockpit_tint: '#1a1512',
    }),
    decal: Object.freeze({ slot: 'wing_upper', decalId: 'sunburst_flames', opacity: 0.9 }),
  }),
]);

const PRESET_MAP = new Map(PAINT_PRESETS.map((p) => [p.id, p]));

const SHIP_PKG3_FIELDS = SHIP_OBJECT_SCHEMAS.SHIP[3];
const SHIP_PKG6_FIELDS = SHIP_OBJECT_SCHEMAS.SHIP[6];

const SCHEMA_META = Object.freeze({
  shipWireTag: SHIP_OBJECT_TAGS.SHIP,
  shipObjectType: WIRE_TAG_TO_SHIP_OBJECT[SHIP_OBJECT_TAGS.SHIP] ?? 'SHIP',
  hasAppearanceDataField: SHIP_PKG3_FIELDS.some((f) => f.name === 'appearanceData'),
  hasChassisTypeField: SHIP_PKG3_FIELDS.some((f) => f.name === 'chassisType'),
  hasFactionField: SHIP_PKG6_FIELDS.some((f) => f.name === 'faction'),
  hasWingNameField: SHIP_PKG6_FIELDS.some((f) => f.name === 'wingName'),
  parityObjectTagsCount: PARITY_OBJECT_TAGS.length,
  coverage: getParityCoverageSummary(),
});

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isSafeKey(key) {
  return typeof key === 'string' && SAFE_KEY_RE.test(key) && !FORBIDDEN_KEYS.has(key);
}

function isSafeSlot(slot) {
  return typeof slot === 'string' && SAFE_SLOT_RE.test(slot) && !FORBIDDEN_KEYS.has(slot);
}

function sanitizeLabel(input, maxLen = SPACE_CHASSIS_PAINT_LIMITS.maxLabelLength) {
  if (typeof input !== 'string') return '';
  const cleaned = sanitizeMacroText(
    input.replace(CONTROL_AND_BIDI_RE, ' '),
    maxLen,
  );
  return cleaned;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function ok(payload) {
  return deepFreeze({ ok: true, ...payload });
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function channelToHex(n) {
  return n.toString(16).padStart(2, '0');
}

function isValidChannel(v) {
  return typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v >= 0 && v <= 255;
}

export function parsePaintColor(input) {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const m6 = HEX_6_RE.exec(trimmed);
    if (m6) {
      const hex = `#${m6[1].toLowerCase()}`;
      return ok({ color: freezeColor(hex) });
    }
    const m3 = HEX_3_RE.exec(trimmed);
    if (m3) {
      const [a, b, c] = m3[1].toLowerCase();
      const hex = `#${a}${a}${b}${b}${c}${c}`;
      return ok({ color: freezeColor(hex) });
    }
    return fail('invalid_color', 'Color string must be a valid #RGB or #RRGGBB hex value.');
  }

  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const key of Object.keys(input)) {
      if (isForbiddenKey(key)) {
        return fail('forbidden_key', `Forbidden property key: ${key}`);
      }
    }
    const { r, g, b } = input;
    if (!isValidChannel(r) || !isValidChannel(g) || !isValidChannel(b)) {
      return fail('invalid_color', 'RGB color channels r, g, b must be integers between 0 and 255.');
    }
    const hex = `#${channelToHex(r)}${channelToHex(g)}${channelToHex(b)}`;
    return ok({
      color: Object.freeze({
        hex,
        rgb: Object.freeze({ r, g, b }),
      }),
    });
  }

  return fail('invalid_color', 'Color must be a hex string or { r, g, b } object.');
}

function cloneColors(colors) {
  return {
    primary: { hex: colors.primary.hex, rgb: { ...colors.primary.rgb } },
    secondary: { hex: colors.secondary.hex, rgb: { ...colors.secondary.rgb } },
    trim: { hex: colors.trim.hex, rgb: { ...colors.trim.rgb } },
    engine_glow: { hex: colors.engine_glow.hex, rgb: { ...colors.engine_glow.rgb } },
    cockpit_tint: { hex: colors.cockpit_tint.hex, rgb: { ...colors.cockpit_tint.rgb } },
  };
}

function cloneDecals(decals) {
  return {
    wing_upper: { decalId: decals.wing_upper.decalId, opacity: decals.wing_upper.opacity },
    fuselage_nose: { decalId: decals.fuselage_nose.decalId, opacity: decals.fuselage_nose.opacity },
    tail_fin: { decalId: decals.tail_fin.decalId, opacity: decals.tail_fin.opacity },
  };
}

export function buildAppearanceSummary(chassisId, colors, decals) {
  const safeId = CHASSIS_MAP.has(chassisId) ? chassisId : CHASSIS_PAINT_CATALOG[0].id;
  const parts = PAINT_SLOT_KEYS.map((slot) => `${slot}=${colors[slot].hex}`);
  const decalParts = DECAL_SLOT_KEYS
    .filter((slot) => decals[slot].decalId !== 'none')
    .map((slot) => `${slot}:${decals[slot].decalId}@${decals[slot].opacity.toFixed(2)}`);
  return `wire:${SHIP_OBJECT_TAGS.SHIP};chassis:${safeId};${parts.join(';')}${decalParts.length ? `;decals=${decalParts.join(',')}` : ''}`;
}

function validateOpacity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fail('invalid_opacity', 'Decal opacity must be a finite number.');
  }
  if (value < SPACE_CHASSIS_PAINT_LIMITS.minOpacity || value > SPACE_CHASSIS_PAINT_LIMITS.maxOpacity) {
    return fail(
      'opacity_out_of_bounds',
      `Decal opacity must be between ${SPACE_CHASSIS_PAINT_LIMITS.minOpacity} and ${SPACE_CHASSIS_PAINT_LIMITS.maxOpacity}.`,
    );
  }
  return ok({ opacity: Number(value.toFixed(4)) });
}

function resolveCap(raw, fallback, min, max) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  const n = Math.trunc(raw);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function createSpaceChassisPaintRuntime(opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const clockFn = typeof options.clock === 'function' ? options.clock : null;
  const initialNowMs =
    typeof options.initialNowMs === 'number' && Number.isFinite(options.initialNowMs) && options.initialNowMs >= 0
      ? options.initialNowMs
      : 0;
  const maxCustomSchemes = resolveCap(
    options.maxCustomSchemes,
    SPACE_CHASSIS_PAINT_LIMITS.maxCustomSchemes,
    SPACE_CHASSIS_PAINT_LIMITS.minCustomSchemesCap,
    SPACE_CHASSIS_PAINT_LIMITS.maxCustomSchemesCap,
  );
  const initialChassisId =
    isSafeKey(options.initialChassisId) && CHASSIS_MAP.has(options.initialChassisId)
      ? options.initialChassisId
      : CHASSIS_PAINT_CATALOG[0].id;

  const subscribers = new Set();
  let currentNowMs = initialNowMs;
  let tickCount = 0;
  let mutationSeq = 0;
  let schemeSeq = 0;
  let rejectedCount = 0;
  let selectedChassisId = initialChassisId;
  let chassisStates = new Map();
  let customSchemes = new Map();
  let activePresetId = null;

  function readNow() {
    if (clockFn) {
      const sample = clockFn();
      if (typeof sample === 'number' && Number.isFinite(sample) && sample >= currentNowMs) {
        currentNowMs = sample;
      }
    }
    return currentNowMs;
  }

  function initChassisState(chassis) {
    return {
      colors: cloneColors(chassis.defaults),
      decals: cloneDecals(makeDefaultDecals()),
      activePresetId: null,
      updatedAtMs: currentNowMs,
    };
  }

  function loadInitialState() {
    currentNowMs = initialNowMs;
    tickCount = 0;
    mutationSeq = 0;
    schemeSeq = 0;
    rejectedCount = 0;
    selectedChassisId = initialChassisId;
    activePresetId = null;
    chassisStates = new Map();
    for (const chassis of CHASSIS_PAINT_CATALOG) {
      chassisStates.set(chassis.id, initChassisState(chassis));
    }
    customSchemes = new Map();
  }

  loadInitialState();

  function getCurrentState() {
    let st = chassisStates.get(selectedChassisId);
    if (!st) {
      const chassis = CHASSIS_MAP.get(selectedChassisId) ?? CHASSIS_PAINT_CATALOG[0];
      st = initChassisState(chassis);
      chassisStates.set(chassis.id, st);
    }
    return st;
  }

  function buildSnapshot() {
    const chassis = CHASSIS_MAP.get(selectedChassisId) ?? CHASSIS_PAINT_CATALOG[0];
    const st = getCurrentState();
    const colors = cloneColors(st.colors);
    const decals = cloneDecals(st.decals);
    const savedSchemes = [...customSchemes.values()].map((scheme) => ({
      id: scheme.id,
      name: scheme.name,
      chassisId: scheme.chassisId,
      colors: cloneColors(scheme.colors),
      decals: cloneDecals(scheme.decals),
      createdAtMs: scheme.createdAtMs,
      updatedAtMs: scheme.updatedAtMs,
    }));

    return deepFreeze({
      seq: mutationSeq,
      nowMs: currentNowMs,
      tickCount,
      selectedChassisId: chassis.id,
      selectedChassis: {
        id: chassis.id,
        name: chassis.name,
        shipClass: chassis.shipClass,
        faction: chassis.faction,
        wireTag: chassis.wireTag,
        chassisTypeHash: chassis.chassisTypeHash,
      },
      activePresetId: st.activePresetId ?? activePresetId,
      colors,
      decals,
      appearanceSummary: buildAppearanceSummary(chassis.id, colors, decals),
      catalog: {
        chassis: CHASSIS_PAINT_CATALOG,
        slots: PAINT_SLOTS,
        decalSlots: DECAL_SLOTS,
        decals: DECAL_CATALOG,
        presets: PAINT_PRESETS,
      },
      savedSchemes,
      maxCustomSchemes,
      schema: SCHEMA_META,
      stats: {
        rejectedOps: rejectedCount,
        savedSchemeCount: savedSchemes.length,
        mutationCount: mutationSeq,
      },
    });
  }

  function notify() {
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Isolate subscriber errors so runtime invariants remain intact.
      }
    }
    return snap;
  }

  function selectChassis(chassisId) {
    if (!isSafeKey(chassisId) || !CHASSIS_MAP.has(chassisId)) {
      rejectedCount += 1;
      return fail('unknown_chassis', 'Unknown chassis id.');
    }
    const now = readNow();
    selectedChassisId = chassisId;
    const st = getCurrentState();
    activePresetId = st.activePresetId;
    st.updatedAtMs = now;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ chassisId, snapshot });
  }

  function setPaintSlot(slotKey, colorInput) {
    if (!isSafeSlot(slotKey) || !PAINT_SLOT_SET.has(slotKey)) {
      rejectedCount += 1;
      return fail('invalid_paint_slot', 'Unknown paint slot.');
    }
    const parsed = parsePaintColor(colorInput);
    if (!parsed.ok) {
      rejectedCount += 1;
      return fail(parsed.code, parsed.error);
    }
    const now = readNow();
    const st = getCurrentState();
    st.colors[slotKey] = {
      hex: parsed.color.hex,
      rgb: { ...parsed.color.rgb },
    };
    st.activePresetId = null;
    activePresetId = null;
    st.updatedAtMs = now;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ slot: slotKey, color: parsed.color, snapshot });
  }

  function applyPreset(presetId) {
    if (!isSafeKey(presetId) || !PRESET_MAP.has(presetId)) {
      rejectedCount += 1;
      return fail('unknown_preset', 'Unknown paint preset id.');
    }
    const preset = PRESET_MAP.get(presetId);
    const now = readNow();
    const st = getCurrentState();
    st.colors = cloneColors(preset.colors);
    if (preset.decal && DECAL_SLOT_SET.has(preset.decal.slot) && DECAL_MAP.has(preset.decal.decalId)) {
      st.decals[preset.decal.slot] = {
        decalId: preset.decal.decalId,
        opacity: preset.decal.opacity,
      };
    }
    st.activePresetId = preset.id;
    activePresetId = preset.id;
    st.updatedAtMs = now;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ presetId: preset.id, preset, snapshot });
  }

  function setDecal(decalSlot, decalId, opacity = 1) {
    if (!isSafeSlot(decalSlot) || !DECAL_SLOT_SET.has(decalSlot)) {
      rejectedCount += 1;
      return fail('invalid_decal_slot', 'Unknown decal slot.');
    }
    const resolvedDecalId = decalId === null || decalId === undefined ? 'none' : decalId;
    if (!isSafeKey(resolvedDecalId) || !DECAL_MAP.has(resolvedDecalId)) {
      rejectedCount += 1;
      return fail('unknown_decal', 'Unknown decal id.');
    }
    const opResult = validateOpacity(opacity);
    if (!opResult.ok) {
      rejectedCount += 1;
      return fail(opResult.code, opResult.error);
    }
    const now = readNow();
    const st = getCurrentState();
    st.decals[decalSlot] = {
      decalId: resolvedDecalId,
      opacity: opResult.opacity,
    };
    st.updatedAtMs = now;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({
      decalSlot,
      decalId: resolvedDecalId,
      opacity: opResult.opacity,
      snapshot,
    });
  }

  function saveCustomScheme(rawName, saveOpts = {}) {
    if (customSchemes.size >= maxCustomSchemes) {
      rejectedCount += 1;
      return fail('scheme_limit_reached', `Cannot exceed max custom schemes (${maxCustomSchemes}).`);
    }
    const name = sanitizeLabel(rawName, SPACE_CHASSIS_PAINT_LIMITS.maxLabelLength);
    if (!name) {
      rejectedCount += 1;
      return fail('invalid_scheme_name', 'Custom scheme name cannot be empty.');
    }
    const extra = saveOpts && typeof saveOpts === 'object' ? saveOpts : {};
    let requestedId = null;
    if (extra.id !== undefined && extra.id !== null) {
      if (!isSafeKey(extra.id)) {
        rejectedCount += 1;
        return fail('invalid_scheme_id', 'Custom scheme id must be a safe key.');
      }
      requestedId = extra.id;
    }

    const now = readNow();
    const st = getCurrentState();
    const id = requestedId ?? `scheme_${schemeSeq + 1}`;
    if (!customSchemes.has(id) && customSchemes.size >= maxCustomSchemes) {
      rejectedCount += 1;
      return fail('scheme_limit_reached', `Cannot exceed max custom schemes (${maxCustomSchemes}).`);
    }
    if (!requestedId) schemeSeq += 1;
    const existing = customSchemes.get(id);
    const entry = {
      id,
      name,
      chassisId: selectedChassisId,
      colors: cloneColors(st.colors),
      decals: cloneDecals(st.decals),
      createdAtMs: existing ? existing.createdAtMs : now,
      updatedAtMs: now,
    };
    customSchemes.set(id, entry);
    mutationSeq += 1;
    const snapshot = notify();
    return ok({
      scheme: deepFreeze({
        ...entry,
        colors: cloneColors(entry.colors),
        decals: cloneDecals(entry.decals),
      }),
      snapshot,
    });
  }

  function deleteCustomScheme(schemeId) {
    if (!isSafeKey(schemeId)) {
      rejectedCount += 1;
      return fail('invalid_scheme_id', 'Invalid custom scheme id.');
    }
    if (!customSchemes.has(schemeId)) {
      rejectedCount += 1;
      return fail('unknown_scheme', 'Custom scheme not found.');
    }
    readNow();
    customSchemes.delete(schemeId);
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ deletedId: schemeId, snapshot });
  }

  function resetPaint() {
    const now = readNow();
    const chassis = CHASSIS_MAP.get(selectedChassisId) ?? CHASSIS_PAINT_CATALOG[0];
    const fresh = initChassisState(chassis);
    fresh.updatedAtMs = now;
    chassisStates.set(chassis.id, fresh);
    activePresetId = null;
    mutationSeq += 1;
    const snapshot = notify();
    return ok({ chassisId: chassis.id, snapshot });
  }

  function tick(nowMs) {
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs < 0) {
      rejectedCount += 1;
      return fail('invalid_time', 'tick(nowMs) requires a finite non-negative number.');
    }
    const advanced = nowMs > currentNowMs;
    if (advanced) {
      currentNowMs = nowMs;
      tickCount += 1;
      const snapshot = notify();
      return ok({ nowMs: currentNowMs, tickCount, advanced: true, snapshot });
    }
    return ok({ nowMs: currentNowMs, tickCount, advanced: false, snapshot: buildSnapshot() });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function.');
    }
    if (subscribers.size >= SPACE_CHASSIS_PAINT_LIMITS.maxSubscribers && !subscribers.has(fn)) {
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
    loadInitialState();
    const snapshot = notify();
    return ok({ snapshot });
  }

  return Object.freeze({
    selectChassis,
    setPaintSlot,
    applyPreset,
    setDecal,
    saveCustomScheme,
    deleteCustomScheme,
    resetPaint,
    tick,
    getSnapshot,
    subscribe,
    reset,
  });
}

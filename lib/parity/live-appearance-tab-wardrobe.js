// Live Appearance Tab, Wardrobe Outfits & Dye Palette runtime.
// Reuses SWG parity object tags (TANO/CREO), SAFE_KEY_RE, and parity object
// message dispatch for deterministic, immutable appearance state management.
//
// Pure, zero-host-path ESM (zero node:* imports, zero Buffer, zero DOM globals).

import { OBJECT_TAGS } from './object-baselines.js';
import { SAFE_KEY_RE } from './ui-mediators.js';
import { PARITY_OBJECT_TAGS, parseParityObjectMessage } from './index.js';

export const APPEARANCE_SLOT_DEFS = Object.freeze([
  Object.freeze({ id: 'helmet', label: 'Helmet', category: 'armor' }),
  Object.freeze({ id: 'chest', label: 'Chest Armor', category: 'armor' }),
  Object.freeze({ id: 'shirt', label: 'Shirt', category: 'clothing' }),
  Object.freeze({ id: 'bicep_l', label: 'Left Bicep', category: 'armor' }),
  Object.freeze({ id: 'bicep_r', label: 'Right Bicep', category: 'armor' }),
  Object.freeze({ id: 'bracer_l', label: 'Left Bracer', category: 'armor' }),
  Object.freeze({ id: 'bracer_r', label: 'Right Bracer', category: 'armor' }),
  Object.freeze({ id: 'gloves', label: 'Gloves', category: 'armor' }),
  Object.freeze({ id: 'utility_belt', label: 'Utility Belt', category: 'clothing' }),
  Object.freeze({ id: 'legs', label: 'Leggings', category: 'armor' }),
  Object.freeze({ id: 'pants', label: 'Pants', category: 'clothing' }),
  Object.freeze({ id: 'boots', label: 'Boots', category: 'clothing' }),
  Object.freeze({ id: 'cloak', label: 'Cloak', category: 'cloak' }),
  Object.freeze({ id: 'robe', label: 'Robe', category: 'robe' }),
  Object.freeze({ id: 'backpack', label: 'Backpack', category: 'clothing' }),
  Object.freeze({ id: 'bandolier', label: 'Bandolier', category: 'clothing' }),
]);

export const APPEARANCE_SLOTS = Object.freeze(
  APPEARANCE_SLOT_DEFS.map((def) => def.id),
);

export const HUE_CHANNELS = Object.freeze(['primary', 'secondary']);

export const APPEARANCE_OBJECT_TAGS = Object.freeze({
  TANO: OBJECT_TAGS.TANO,
  CREO: OBJECT_TAGS.CREO,
});

export const WARDROBE_LIMITS = Object.freeze({
  minHueIndex: 0,
  maxHueIndex: 255,
  defaultMaxOutfits: 24,
  minOutfits: 1,
  maxOutfitsCap: 64,
  maxNameLength: 64,
  maxTemplateLength: 192,
  maxIdLength: 64,
});

const SLOT_DEF_MAP = new Map(APPEARANCE_SLOT_DEFS.map((def) => [def.id, def]));
const HUE_CHANNEL_SET = new Set(HUE_CHANNELS);
const ALLOWED_OBJECT_TAGS = new Set([OBJECT_TAGS.TANO, OBJECT_TAGS.CREO]);
const SUPPORTED_TAG_MAP = new Set(PARITY_OBJECT_TAGS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

export const DYE_PALETTE_SWATCHES = Object.freeze([
  Object.freeze({ index: 0, label: 'Chalk White', hex: '#d8d6cf' }),
  Object.freeze({ index: 15, label: 'Desert Sand', hex: '#c8a97e' }),
  Object.freeze({ index: 32, label: 'Tatooine Ochre', hex: '#b6743c' }),
  Object.freeze({ index: 48, label: 'Rust Crimson', hex: '#8f302b' }),
  Object.freeze({ index: 64, label: 'Rebel Ember', hex: '#b84824' }),
  Object.freeze({ index: 96, label: 'Corellian Olive', hex: '#637142' }),
  Object.freeze({ index: 128, label: 'Endor Forest', hex: '#2e5840' }),
  Object.freeze({ index: 160, label: 'Naboo Teal', hex: '#2d6e7a' }),
  Object.freeze({ index: 192, label: 'Imperial Slate', hex: '#3d4f69' }),
  Object.freeze({ index: 224, label: 'Bespin Indigo', hex: '#493c6b' }),
  Object.freeze({ index: 240, label: 'Smuggler Charcoal', hex: '#36393f' }),
  Object.freeze({ index: 255, label: 'Void Obsidian', hex: '#14161a' }),
]);

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(key.toLowerCase());
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeText(input, maxLen = WARDROBE_LIMITS.maxNameLength) {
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

function clampHue(value) {
  const rounded = Math.round(value);
  if (rounded < WARDROBE_LIMITS.minHueIndex) return WARDROBE_LIMITS.minHueIndex;
  if (rounded > WARDROBE_LIMITS.maxHueIndex) return WARDROBE_LIMITS.maxHueIndex;
  return rounded;
}

function normalizeHueInput(value, fallback = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return clampHue(value);
}

function normalizeSlotId(slot) {
  if (typeof slot !== 'string') return null;
  const trimmed = slot.trim().toLowerCase();
  if (!trimmed || isForbiddenKey(trimmed) || !SAFE_KEY_RE.test(trimmed)) return null;
  return SLOT_DEF_MAP.has(trimmed) ? trimmed : null;
}

function normalizeHueChannel(channel) {
  if (typeof channel !== 'string') return null;
  const trimmed = channel.trim().toLowerCase();
  if (!trimmed || isForbiddenKey(trimmed)) return null;
  return HUE_CHANNEL_SET.has(trimmed) ? trimmed : null;
}

function normalizeObjectTag(tag) {
  if (typeof tag !== 'string') return OBJECT_TAGS.TANO;
  const upper = tag.trim().toUpperCase();
  if (isForbiddenKey(upper)) return OBJECT_TAGS.TANO;
  if (upper === 'TANO' || upper === OBJECT_TAGS.TANO) return OBJECT_TAGS.TANO;
  if (upper === 'CREO' || upper === OBJECT_TAGS.CREO) return OBJECT_TAGS.CREO;
  return ALLOWED_OBJECT_TAGS.has(upper) ? upper : OBJECT_TAGS.TANO;
}

function normalizeOutfitName(name) {
  if (typeof name !== 'string') return null;
  const trimmed = sanitizeText(name, WARDROBE_LIMITS.maxNameLength);
  if (!trimmed || isForbiddenKey(trimmed)) return null;
  return trimmed;
}

function normalizeMaxOutfits(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return WARDROBE_LIMITS.defaultMaxOutfits;
  }
  const n = Math.trunc(value);
  if (n < WARDROBE_LIMITS.minOutfits) return WARDROBE_LIMITS.minOutfits;
  if (n > WARDROBE_LIMITS.maxOutfitsCap) return WARDROBE_LIMITS.maxOutfitsCap;
  return n;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  const keys = Reflect.ownKeys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function cloneItem(item) {
  if (!item) return null;
  return {
    id: item.id,
    name: item.name,
    template: item.template,
    category: item.category,
    objectTag: item.objectTag,
    hue: {
      primary: item.hue.primary,
      secondary: item.hue.secondary,
    },
  };
}

function createEmptySlotState(slotId) {
  return {
    slot: slotId,
    visible: true,
    item: null,
    hue: {
      primary: 0,
      secondary: 0,
    },
  };
}

function cloneSlotState(state) {
  return {
    slot: state.slot,
    visible: Boolean(state.visible),
    item: cloneItem(state.item),
    hue: {
      primary: state.hue.primary,
      secondary: state.hue.secondary,
    },
  };
}

export function hueIndexToHex(index) {
  const safe = normalizeHueInput(index, 0);
  if (safe === 0) return '#d8d6cf';
  if (safe === 255) return '#14161a';
  const hue = (safe * 137.508) % 360;
  const sat = 32 + ((safe * 7) % 36);
  const light = 22 + ((safe * 11) % 44);
  const c = (1 - Math.abs(2 * (light / 100) - 1)) * (sat / 100);
  const hPrime = hue / 60;
  const x = c * (1 - Math.abs((hPrime % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hPrime < 1) [r1, g1, b1] = [c, x, 0];
  else if (hPrime < 2) [r1, g1, b1] = [x, c, 0];
  else if (hPrime < 3) [r1, g1, b1] = [0, c, x];
  else if (hPrime < 4) [r1, g1, b1] = [0, x, c];
  else if (hPrime < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const m = light / 100 - c / 2;
  const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

export function parseAppearanceObjectPacket(packet) {
  const parsed = parseParityObjectMessage(packet);
  if (!parsed || typeof parsed !== 'object') return null;
  const wireTag = parsed.wireTag ?? parsed.tag;
  if (!SUPPORTED_TAG_MAP.has(wireTag) || !ALLOWED_OBJECT_TAGS.has(wireTag)) {
    return null;
  }
  return deepFreeze({
    wireTag,
    isTangible: wireTag === OBJECT_TAGS.TANO,
    isCreature: wireTag === OBJECT_TAGS.CREO,
    packet: parsed,
  });
}

export function createAppearanceTabWardrobeRuntime(opts = {}) {
  const safeOpts = isPlainObject(opts) ? opts : {};
  const maxOutfits = normalizeMaxOutfits(safeOpts.maxOutfits);
  const initialTabEnabled = typeof safeOpts.tabEnabled === 'boolean' ? safeOpts.tabEnabled : true;
  const creatureId = (typeof safeOpts.creatureId === 'string'
    && !isForbiddenKey(safeOpts.creatureId)
    && SAFE_KEY_RE.test(safeOpts.creatureId.trim()))
    ? safeOpts.creatureId.trim()
    : null;

  let tabEnabled = initialTabEnabled;
  let activeOutfitName = null;
  let revision = 0;
  let itemSeq = 0;
  const subscribers = new Set();
  const slots = new Map();
  const outfits = new Map();

  function initEmptySlots() {
    slots.clear();
    for (let i = 0; i < APPEARANCE_SLOTS.length; i += 1) {
      const slotId = APPEARANCE_SLOTS[i];
      slots.set(slotId, createEmptySlotState(slotId));
    }
  }

  function normalizeItemRecord(slotId, rawItem, existingHue) {
    if (!isPlainObject(rawItem)) {
      return { ok: false, code: 'invalid_item', error: 'Appearance item must be a plain object' };
    }

    let id = null;
    if (Object.hasOwn(rawItem, 'id') && rawItem.id !== undefined && rawItem.id !== null) {
      if (typeof rawItem.id !== 'string' && typeof rawItem.id !== 'number' && typeof rawItem.id !== 'bigint') {
        return { ok: false, code: 'invalid_item_id', error: 'Item id must be a string, integer, or bigint' };
      }
      if (typeof rawItem.id === 'number' && (!Number.isSafeInteger(rawItem.id) || rawItem.id < 0)) {
        return { ok: false, code: 'invalid_item_id', error: 'Item id number must be a safe non-negative integer' };
      }
      const candidate = String(rawItem.id).trim();
      if (!candidate || isForbiddenKey(candidate) || !SAFE_KEY_RE.test(candidate)) {
        return { ok: false, code: 'invalid_item_id', error: 'Item id contains disallowed characters or reserved key' };
      }
      id = candidate;
    } else {
      itemSeq += 1;
      id = `app_${slotId}_${itemSeq}`;
    }

    const def = SLOT_DEF_MAP.get(slotId);
    const name = sanitizeText(rawItem.name ?? id, WARDROBE_LIMITS.maxNameLength) || id;
    const template = sanitizeText(rawItem.template ?? '', WARDROBE_LIMITS.maxTemplateLength);
    const category = sanitizeText(rawItem.category ?? def.category, WARDROBE_LIMITS.maxNameLength) || def.category;
    const objectTag = normalizeObjectTag(rawItem.objectTag ?? rawItem.wireTag);

    const rawHueObj = isPlainObject(rawItem.hue) ? rawItem.hue : {};
    const primaryCandidate = rawItem.huePrimary ?? rawItem.primaryHue ?? rawHueObj.primary;
    const secondaryCandidate = rawItem.hueSecondary ?? rawItem.secondaryHue ?? rawHueObj.secondary;

    const primary = normalizeHueInput(primaryCandidate, existingHue.primary);
    const secondary = normalizeHueInput(secondaryCandidate, existingHue.secondary);

    return {
      ok: true,
      item: {
        id,
        name,
        template,
        category,
        objectTag,
        hue: { primary, secondary },
      },
    };
  }

  function buildSnapshot() {
    const slotList = [];
    const slotsById = Object.create(null);
    let equippedCount = 0;
    let visibleCount = 0;

    for (let i = 0; i < APPEARANCE_SLOTS.length; i += 1) {
      const slotId = APPEARANCE_SLOTS[i];
      const def = SLOT_DEF_MAP.get(slotId);
      const state = slots.get(slotId);
      if (state.item) equippedCount += 1;
      if (state.visible) visibleCount += 1;
      const entry = {
        slot: slotId,
        label: def.label,
        category: def.category,
        visible: Boolean(state.visible),
        item: cloneItem(state.item),
        hue: {
          primary: state.hue.primary,
          secondary: state.hue.secondary,
        },
      };
      slotList.push(entry);
      slotsById[slotId] = entry;
    }

    const outfitList = [];
    for (const record of outfits.values()) {
      const slotCopies = [];
      let outfitEquipped = 0;
      for (let i = 0; i < APPEARANCE_SLOTS.length; i += 1) {
        const slotId = APPEARANCE_SLOTS[i];
        const s = record.slots.get(slotId);
        if (s.item) outfitEquipped += 1;
        slotCopies.push(cloneSlotState(s));
      }
      outfitList.push({
        name: record.name,
        equippedCount: outfitEquipped,
        savedAtRevision: record.savedAtRevision,
        active: activeOutfitName === record.name,
        slots: slotCopies,
      });
    }

    return deepFreeze({
      revision,
      creatureId,
      tabEnabled,
      activeOutfitName,
      objectTags: [OBJECT_TAGS.TANO, OBJECT_TAGS.CREO],
      supportedObjectTagCount: PARITY_OBJECT_TAGS.length,
      equippedCount,
      visibleCount,
      outfitCount: outfitList.length,
      maxOutfits,
      hueBounds: {
        min: WARDROBE_LIMITS.minHueIndex,
        max: WARDROBE_LIMITS.maxHueIndex,
      },
      slots: slotList,
      slotsById,
      outfits: outfitList,
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      fn(snap);
    }
  }

  function equipAppearance(slot, item) {
    const slotId = normalizeSlotId(slot);
    if (!slotId) {
      return { ok: false, code: 'invalid_slot', error: 'Unknown or disallowed appearance slot' };
    }
    const state = slots.get(slotId);
    const normalized = normalizeItemRecord(slotId, item, state.hue);
    if (!normalized.ok) return normalized;

    state.item = normalized.item;
    state.hue.primary = normalized.item.hue.primary;
    state.hue.secondary = normalized.item.hue.secondary;
    revision += 1;
    notify();
    return {
      ok: true,
      slot: slotId,
      item: deepFreeze(cloneItem(state.item)),
      revision,
    };
  }

  function clearSlot(slot) {
    const slotId = normalizeSlotId(slot);
    if (!slotId) {
      return { ok: false, code: 'invalid_slot', error: 'Unknown or disallowed appearance slot' };
    }
    const state = slots.get(slotId);
    const hadItem = state.item !== null;
    state.item = null;
    revision += 1;
    notify();
    return { ok: true, slot: slotId, cleared: hadItem, revision };
  }

  function setSlotVisible(slot, visible) {
    const slotId = normalizeSlotId(slot);
    if (!slotId) {
      return { ok: false, code: 'invalid_slot', error: 'Unknown or disallowed appearance slot' };
    }
    if (typeof visible !== 'boolean') {
      return { ok: false, code: 'invalid_visibility', error: 'Visibility must be a boolean' };
    }
    const state = slots.get(slotId);
    state.visible = visible;
    revision += 1;
    notify();
    return { ok: true, slot: slotId, visible, revision };
  }

  function setHueIndex(slot, channel, index) {
    const slotId = normalizeSlotId(slot);
    if (!slotId) {
      return { ok: false, code: 'invalid_slot', error: 'Unknown or disallowed appearance slot' };
    }
    const ch = normalizeHueChannel(channel);
    if (!ch) {
      return { ok: false, code: 'invalid_channel', error: 'Hue channel must be primary or secondary' };
    }
    if (typeof index !== 'number' || !Number.isFinite(index)) {
      return { ok: false, code: 'invalid_hue', error: 'Hue index must be a finite number' };
    }
    const clamped = clampHue(index);
    const state = slots.get(slotId);
    state.hue[ch] = clamped;
    if (state.item) {
      state.item.hue[ch] = clamped;
    }
    revision += 1;
    notify();
    return { ok: true, slot: slotId, channel: ch, index: clamped, revision };
  }

  function saveOutfit(name) {
    const cleanName = normalizeOutfitName(name);
    if (!cleanName) {
      return { ok: false, code: 'invalid_outfit_name', error: 'Outfit name is empty or reserved' };
    }
    const overwriting = outfits.has(cleanName);
    if (!overwriting && outfits.size >= maxOutfits) {
      return { ok: false, code: 'outfit_limit_reached', error: `Outfit cap (${maxOutfits}) reached` };
    }
    const snapshotSlots = new Map();
    for (let i = 0; i < APPEARANCE_SLOTS.length; i += 1) {
      const slotId = APPEARANCE_SLOTS[i];
      snapshotSlots.set(slotId, cloneSlotState(slots.get(slotId)));
    }
    revision += 1;
    outfits.set(cleanName, {
      name: cleanName,
      savedAtRevision: revision,
      slots: snapshotSlots,
    });
    activeOutfitName = cleanName;
    notify();
    return {
      ok: true,
      name: cleanName,
      overwritten: overwriting,
      outfitCount: outfits.size,
      revision,
    };
  }

  function loadOutfit(name) {
    const cleanName = normalizeOutfitName(name);
    if (!cleanName) {
      return { ok: false, code: 'invalid_outfit_name', error: 'Outfit name is empty or reserved' };
    }
    const record = outfits.get(cleanName);
    if (!record) {
      return { ok: false, code: 'outfit_not_found', error: `Outfit "${cleanName}" not found` };
    }
    for (let i = 0; i < APPEARANCE_SLOTS.length; i += 1) {
      const slotId = APPEARANCE_SLOTS[i];
      slots.set(slotId, cloneSlotState(record.slots.get(slotId)));
    }
    activeOutfitName = record.name;
    revision += 1;
    notify();
    return { ok: true, name: record.name, revision };
  }

  function deleteOutfit(name) {
    const cleanName = normalizeOutfitName(name);
    if (!cleanName) {
      return { ok: false, code: 'invalid_outfit_name', error: 'Outfit name is empty or reserved' };
    }
    if (!outfits.has(cleanName)) {
      return { ok: false, code: 'outfit_not_found', error: `Outfit "${cleanName}" not found` };
    }
    outfits.delete(cleanName);
    if (activeOutfitName === cleanName) {
      activeOutfitName = null;
    }
    revision += 1;
    notify();
    return { ok: true, name: cleanName, outfitCount: outfits.size, revision };
  }

  function setTabEnabled(enabled) {
    if (typeof enabled !== 'boolean') {
      return { ok: false, code: 'invalid_flag', error: 'Tab enabled flag must be a boolean' };
    }
    tabEnabled = enabled;
    revision += 1;
    notify();
    return { ok: true, tabEnabled, revision };
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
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
    initEmptySlots();
    outfits.clear();
    activeOutfitName = null;
    tabEnabled = initialTabEnabled;
    itemSeq = 0;
    revision += 1;
    notify();
    return buildSnapshot();
  }

  // Initialize state and hydrate optional starting slots / outfits safely.
  initEmptySlots();

  if (isPlainObject(safeOpts.slots)) {
    const keys = Object.keys(safeOpts.slots);
    for (let i = 0; i < keys.length; i += 1) {
      const rawKey = keys[i];
      if (isForbiddenKey(rawKey)) continue;
      const slotId = normalizeSlotId(rawKey);
      if (!slotId) continue;
      const cfg = safeOpts.slots[rawKey];
      if (!isPlainObject(cfg)) continue;
      const state = slots.get(slotId);
      if (typeof cfg.visible === 'boolean') state.visible = cfg.visible;
      if (isPlainObject(cfg.hue)) {
        state.hue.primary = normalizeHueInput(cfg.hue.primary, state.hue.primary);
        state.hue.secondary = normalizeHueInput(cfg.hue.secondary, state.hue.secondary);
      }
      if (cfg.item !== undefined && cfg.item !== null) {
        const res = normalizeItemRecord(slotId, cfg.item, state.hue);
        if (res.ok) {
          state.item = res.item;
          state.hue.primary = res.item.hue.primary;
          state.hue.secondary = res.item.hue.secondary;
        }
      }
    }
  }

  if (Array.isArray(safeOpts.outfits)) {
    for (let i = 0; i < safeOpts.outfits.length && outfits.size < maxOutfits; i += 1) {
      const rawOutfit = safeOpts.outfits[i];
      if (!isPlainObject(rawOutfit)) continue;
      const cleanName = normalizeOutfitName(rawOutfit.name);
      if (!cleanName || outfits.has(cleanName)) continue;
      const outfitSlots = new Map();
      for (let s = 0; s < APPEARANCE_SLOTS.length; s += 1) {
        const slotId = APPEARANCE_SLOTS[s];
        const base = createEmptySlotState(slotId);
        const rawSlot = isPlainObject(rawOutfit.slots) && !isForbiddenKey(slotId)
          ? rawOutfit.slots[slotId]
          : null;
        if (isPlainObject(rawSlot)) {
          if (typeof rawSlot.visible === 'boolean') base.visible = rawSlot.visible;
          if (isPlainObject(rawSlot.hue)) {
            base.hue.primary = normalizeHueInput(rawSlot.hue.primary, 0);
            base.hue.secondary = normalizeHueInput(rawSlot.hue.secondary, 0);
          }
          if (rawSlot.item !== undefined && rawSlot.item !== null) {
            const res = normalizeItemRecord(slotId, rawSlot.item, base.hue);
            if (res.ok) {
              base.item = res.item;
              base.hue.primary = res.item.hue.primary;
              base.hue.secondary = res.item.hue.secondary;
            }
          }
        }
        outfitSlots.set(slotId, base);
      }
      outfits.set(cleanName, {
        name: cleanName,
        savedAtRevision: 0,
        slots: outfitSlots,
      });
    }
  }

  return Object.freeze({
    equipAppearance,
    clearSlot,
    setSlotVisible,
    saveOutfit,
    loadOutfit,
    deleteOutfit,
    setHueIndex,
    setTabEnabled,
    getSnapshot: buildSnapshot,
    subscribe,
    reset,
  });
}

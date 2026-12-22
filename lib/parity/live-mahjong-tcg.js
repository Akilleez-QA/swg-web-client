// Live Tabletop Mahjong Solitaire, SWG Trading Card Game (TCG) Deck Builder &
// Minigame Lobby runtime.
// Pure, zero-host-path ESM (no Node built-ins, no Node-only globals, no DOM).
// Reuses existing lib/parity modules:
//   - lib/parity/ui-mediators.js (SAFE_KEY_RE)
//   - lib/parity/controller-wave7.js (CONTROLLER_WAVE7_CODES CM_clientMinigame*)
//   - lib/parity/index.js (getParityControllerOwner)

import { SAFE_KEY_RE } from './ui-mediators.js';
import { CONTROLLER_WAVE7_CODES } from './controller-wave7.js';
import { getParityControllerOwner } from './index.js';

export const MINIGAME_CONTROLLER_CODES = Object.freeze({
  CM_clientMinigameOpen: CONTROLLER_WAVE7_CODES.CM_clientMinigameOpen,
  CM_clientMinigameClose: CONTROLLER_WAVE7_CODES.CM_clientMinigameClose,
  CM_clientMinigameResult: CONTROLLER_WAVE7_CODES.CM_clientMinigameResult,
});

export const MAHJONG_LIMITS = Object.freeze({
  maxTiles: 144,
  maxTilesHardCap: 288,
  maxUndo: 128,
  maxCoord: 1024,
  maxLayer: 32,
  minSize: 0.1,
  maxSize: 16,
  maxLabelLength: 64,
  matchBaseScore: 100,
  comboBonus: 25,
  hintPenalty: 10,
  undoPenalty: 0,
});

export const TCG_LIMITS = Object.freeze({
  minDeckSize: 5,
  maxDeckSize: 60,
  maxCopiesPerCard: 4,
  maxCatalogCards: 512,
  maxPacks: 256,
  maxCardsPerPack: 15,
  defaultPackSize: 5,
  maxCost: 99,
  maxCopiesHardCap: 99,
  maxLabelLength: 64,
});

const DEFAULT_MAX_SUBSCRIBERS = 64;
const EPS = 1e-6;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CONTROL_AND_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;
const VALID_RARITIES = new Set(['common', 'uncommon', 'rare', 'loot', 'promo']);

export const DEFAULT_MAHJONG_LAYOUT = Object.freeze({
  id: 'cantina_starter',
  name: 'Cantina Starter',
  tiles: Object.freeze([
    Object.freeze({ id: 't_l0_a1', face: 'kyber', label: 'Kyber', x: 0, y: 0, z: 0 }),
    Object.freeze({ id: 't_l0_b1', face: 'boba', label: 'Bounty', x: 1, y: 0, z: 0 }),
    Object.freeze({ id: 't_l0_c1', face: 'xwing', label: 'X-Wing', x: 2, y: 0, z: 0 }),
    Object.freeze({ id: 't_l0_d1', face: 'tie', label: 'TIE', x: 3, y: 0, z: 0 }),
    Object.freeze({ id: 't_l0_c2', face: 'xwing', label: 'X-Wing', x: 0, y: 1, z: 0 }),
    Object.freeze({ id: 't_l0_d2', face: 'tie', label: 'TIE', x: 1, y: 1, z: 0 }),
    Object.freeze({ id: 't_l0_a2', face: 'kyber', label: 'Kyber', x: 2, y: 1, z: 0 }),
    Object.freeze({ id: 't_l0_b2', face: 'boba', label: 'Bounty', x: 3, y: 1, z: 0 }),
    Object.freeze({ id: 't_l1_e1', face: 'r2', label: 'Astromech', x: 1, y: 0, z: 1 }),
    Object.freeze({ id: 't_l1_e2', face: 'r2', label: 'Astromech', x: 2, y: 0, z: 1 }),
    Object.freeze({ id: 't_l1_f1', face: 'holo', label: 'Holocron', x: 1, y: 1, z: 1 }),
    Object.freeze({ id: 't_l1_f2', face: 'holo', label: 'Holocron', x: 2, y: 1, z: 1 }),
  ]),
});

export const DEFAULT_TCG_CATALOG = Object.freeze([
  Object.freeze({ id: 'swg_reb_luke', name: 'Rebel Pathfinder', faction: 'rebel', archetype: 'unit', rarity: 'rare', cost: 4, ownedCount: 4 }),
  Object.freeze({ id: 'swg_reb_xwing', name: 'Incom X-Wing', faction: 'rebel', archetype: 'unit', rarity: 'uncommon', cost: 3, ownedCount: 4 }),
  Object.freeze({ id: 'swg_reb_ambush', name: 'Yavin Ambush', faction: 'rebel', archetype: 'tactic', rarity: 'common', cost: 2, ownedCount: 4 }),
  Object.freeze({ id: 'swg_imp_storm', name: 'Stormtrooper Squad', faction: 'imperial', archetype: 'unit', rarity: 'common', cost: 2, ownedCount: 4 }),
  Object.freeze({ id: 'swg_imp_tie', name: 'TIE Interceptor', faction: 'imperial', archetype: 'unit', rarity: 'uncommon', cost: 3, ownedCount: 4 }),
  Object.freeze({ id: 'swg_imp_edict', name: 'Imperial Edict', faction: 'imperial', archetype: 'tactic', rarity: 'rare', cost: 3, ownedCount: 4 }),
  Object.freeze({ id: 'swg_neu_bazaar', name: 'Corellian Smuggler', faction: 'neutral', archetype: 'unit', rarity: 'common', cost: 1, ownedCount: 4 }),
  Object.freeze({ id: 'swg_neu_bacta', name: 'Bacta Injection', faction: 'neutral', archetype: 'ability', rarity: 'common', cost: 1, ownedCount: 4 }),
  Object.freeze({ id: 'swg_neu_holo', name: 'Ancient Holocron', faction: 'neutral', archetype: 'item', rarity: 'loot', cost: 5, ownedCount: 2 }),
]);

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isForbiddenKey(key) {
  return typeof key !== 'string' || FORBIDDEN_KEYS.has(key);
}

function isSafeKey(value) {
  return typeof value === 'string' && SAFE_KEY_RE.test(value) && !FORBIDDEN_KEYS.has(value);
}

function sanitizeText(value, maxLength = 64, fallback = '') {
  if (typeof value !== 'string') {
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
      value = String(value);
    } else {
      return fallback;
    }
  }
  const cleaned = value
    .toWellFormed()
    .replace(/[\t\r\n]+/g, ' ')
    .replace(CONTROL_AND_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function toSafeBucketKey(value, fallback = 'neutral') {
  if (typeof value !== 'string') return fallback;
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  if (!normalized || !SAFE_KEY_RE.test(normalized) || FORBIDDEN_KEYS.has(normalized)) return null;
  return normalized;
}

function readCap(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function fail(code, error, extra = {}) {
  return deepFreeze({ ok: false, code, error, ...extra });
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (Object.hasOwn(value, i)) deepFreeze(value[i], seen);
    }
  } else {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]], seen);
    }
  }
  return Object.freeze(value);
}

function defaultClock() {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function makeMonotonicClock(clockFn) {
  const fn = typeof clockFn === 'function' ? clockFn : defaultClock;
  let last = null;
  return () => {
    const raw = fn();
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return last === null ? 0 : last;
    }
    if (last === null || raw >= last) {
      last = raw;
      return raw;
    }
    return last;
  };
}

// Deterministic FNV-1a 32-bit hash for reproducible pack seeding without Math.random.
function hashSeed(input) {
  const str = String(input);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function isOverlap(aMin, aMax, bMin, bMax) {
  return aMin < bMax - EPS && bMin < aMax - EPS;
}

function evaluateBoardGeometry(tilesMap) {
  const active = [];
  for (const tile of tilesMap.values()) {
    if (!tile.removed) active.push(tile);
  }
  active.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const freeSet = new Set();
  const blockedMap = new Map();

  for (let i = 0; i < active.length; i += 1) {
    const a = active[i];
    const ax1 = a.x;
    const ax2 = a.x + a.width;
    const ay1 = a.y;
    const ay2 = a.y + a.height;
    let covered = false;
    let blockedLeft = false;
    let blockedRight = false;

    for (let j = 0; j < active.length; j += 1) {
      if (i === j) continue;
      const b = active[j];
      const bx1 = b.x;
      const bx2 = b.x + b.width;
      const by1 = b.y;
      const by2 = b.y + b.height;
      const yHit = isOverlap(ay1, ay2, by1, by2);
      if (!yHit) continue;

      if (b.z > a.z) {
        if (isOverlap(ax1, ax2, bx1, bx2)) {
          covered = true;
          break;
        }
      } else if (b.z === a.z) {
        if (bx1 < ax1 - EPS && bx2 >= ax1 - EPS && bx1 < ax2) {
          blockedLeft = true;
        }
        if (bx2 > ax2 + EPS && bx1 <= ax2 + EPS && bx2 > ax1) {
          blockedRight = true;
        }
      }
    }

    const free = !covered && (!blockedLeft || !blockedRight);
    blockedMap.set(a.id, { free, covered, blockedLeft, blockedRight });
    if (free) freeSet.add(a.id);
  }

  const freeIds = [...freeSet].sort();
  const legalPairs = [];
  for (let i = 0; i < freeIds.length; i += 1) {
    const tA = tilesMap.get(freeIds[i]);
    for (let j = i + 1; j < freeIds.length; j += 1) {
      const tB = tilesMap.get(freeIds[j]);
      if (tA.matchGroup === tB.matchGroup) {
        legalPairs.push({
          idA: tA.id,
          idB: tB.id,
          matchGroup: tA.matchGroup,
        });
      }
    }
  }

  return { active, freeIds, freeSet, blockedMap, legalPairs };
}

function normalizeTile(raw, defaultW, defaultH, seenIds) {
  if (!isPlainObject(raw)) {
    return fail('invalid_tile', 'tile descriptor must be a plain object');
  }
  const ownKeys = Object.keys(raw);
  for (let i = 0; i < ownKeys.length; i += 1) {
    if (isForbiddenKey(ownKeys[i])) {
      return fail('forbidden_key', `forbidden key in tile: ${ownKeys[i]}`);
    }
  }
  if (!isSafeKey(raw.id)) {
    return fail('invalid_tile_id', 'tile id must be a safe non-forbidden key');
  }
  if (seenIds.has(raw.id)) {
    return fail('duplicate_tile_id', `duplicate tile id: ${raw.id}`);
  }
  const rawFace = raw.face ?? raw.symbol ?? raw.kind;
  const face = sanitizeText(rawFace, MAHJONG_LIMITS.maxLabelLength, '');
  if (!face) {
    return fail('invalid_tile_face', `tile ${raw.id} requires a face/symbol`);
  }
  const rawGroup = raw.matchGroup ?? raw.group ?? face;
  if (isForbiddenKey(String(rawGroup))) {
    return fail('forbidden_key', `forbidden matchGroup on tile ${raw.id}`);
  }
  const matchGroup = sanitizeText(rawGroup, MAHJONG_LIMITS.maxLabelLength, '');
  if (!matchGroup) {
    return fail('invalid_tile_group', `tile ${raw.id} has an invalid matchGroup`);
  }
  const label = sanitizeText(raw.label ?? face, MAHJONG_LIMITS.maxLabelLength, face);

  for (const field of ['x', 'y', 'z']) {
    if (typeof raw[field] !== 'number' || !Number.isFinite(raw[field])) {
      return fail('non_finite_coord', `tile ${raw.id} field ${field} must be a finite number`);
    }
    if (Math.abs(raw[field]) > MAHJONG_LIMITS.maxCoord) {
      return fail('coord_out_of_range', `tile ${raw.id} field ${field} exceeds coordinate limit`);
    }
  }
  if (raw.z < 0 || raw.z > MAHJONG_LIMITS.maxLayer) {
    return fail('layer_out_of_range', `tile ${raw.id} layer z must be in [0, ${MAHJONG_LIMITS.maxLayer}]`);
  }

  let width = defaultW;
  let height = defaultH;
  if (raw.width !== undefined) {
    if (typeof raw.width !== 'number' || !Number.isFinite(raw.width) || raw.width < MAHJONG_LIMITS.minSize || raw.width > MAHJONG_LIMITS.maxSize) {
      return fail('invalid_tile_size', `tile ${raw.id} width must be finite in [${MAHJONG_LIMITS.minSize}, ${MAHJONG_LIMITS.maxSize}]`);
    }
    width = raw.width;
  }
  if (raw.height !== undefined) {
    if (typeof raw.height !== 'number' || !Number.isFinite(raw.height) || raw.height < MAHJONG_LIMITS.minSize || raw.height > MAHJONG_LIMITS.maxSize) {
      return fail('invalid_tile_size', `tile ${raw.id} height must be finite in [${MAHJONG_LIMITS.minSize}, ${MAHJONG_LIMITS.maxSize}]`);
    }
    height = raw.height;
  }

  seenIds.add(raw.id);
  return {
    ok: true,
    tile: {
      id: raw.id,
      face,
      matchGroup,
      label,
      x: raw.x,
      y: raw.y,
      z: raw.z,
      width,
      height,
      removed: false,
    },
  };
}

function normalizeCard(raw, defaultOwnedCount) {
  if (!isPlainObject(raw)) {
    return fail('invalid_card', 'card descriptor must be a plain object');
  }
  const ownKeys = Object.keys(raw);
  for (let i = 0; i < ownKeys.length; i += 1) {
    if (isForbiddenKey(ownKeys[i])) {
      return fail('forbidden_key', `forbidden key in card: ${ownKeys[i]}`);
    }
  }
  if (!isSafeKey(raw.id)) {
    return fail('invalid_card_id', 'card id must be a safe non-forbidden key');
  }
  const name = sanitizeText(raw.name ?? raw.id, TCG_LIMITS.maxLabelLength, raw.id);
  if (typeof raw.faction === 'string' && FORBIDDEN_KEYS.has(raw.faction)) {
    return fail('forbidden_key', `forbidden faction key on card ${raw.id}`);
  }
  const faction = toSafeBucketKey(raw.faction ?? 'neutral', 'neutral');
  if (!faction) {
    return fail('invalid_faction', `invalid faction on card ${raw.id}`);
  }
  if (typeof raw.archetype === 'string' && FORBIDDEN_KEYS.has(raw.archetype)) {
    return fail('forbidden_key', `forbidden archetype key on card ${raw.id}`);
  }
  const rawArch = toSafeBucketKey(raw.archetype ?? 'unit', 'unit');
  if (!rawArch) {
    return fail('invalid_archetype', `invalid archetype on card ${raw.id}`);
  }
  const archetype = rawArch;

  const rawRarity = typeof raw.rarity === 'string' ? raw.rarity.trim().toLowerCase() : 'common';
  const rarity = VALID_RARITIES.has(rawRarity) ? rawRarity : 'common';

  let cost = 0;
  if (raw.cost !== undefined) {
    if (typeof raw.cost !== 'number' || !Number.isFinite(raw.cost) || raw.cost < 0 || raw.cost > TCG_LIMITS.maxCost) {
      return fail('invalid_cost', `card ${raw.id} cost must be finite in [0, ${TCG_LIMITS.maxCost}]`);
    }
    cost = Math.trunc(raw.cost);
  }

  let ownedCount = defaultOwnedCount;
  if (raw.ownedCount !== undefined) {
    if (
      typeof raw.ownedCount !== 'number' ||
      !Number.isFinite(raw.ownedCount) ||
      raw.ownedCount < 0 ||
      raw.ownedCount > TCG_LIMITS.maxCopiesHardCap
    ) {
      return fail('invalid_owned_count', `card ${raw.id} ownedCount must be finite in [0, ${TCG_LIMITS.maxCopiesHardCap}]`);
    }
    ownedCount = Math.trunc(raw.ownedCount);
  }

  return {
    ok: true,
    card: {
      id: raw.id,
      name,
      faction,
      archetype,
      rarity,
      cost,
      ownedCount,
    },
  };
}

function buildSortedObject(map) {
  const out = {};
  const keys = [...map.keys()].sort();
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    if (isForbiddenKey(k)) continue;
    out[k] = map.get(k);
  }
  return out;
}

export function createMahjongTcgRuntime(opts = {}) {
  const options = isPlainObject(opts) ? opts : {};
  const readNow = makeMonotonicClock(options.clock);

  const maxTiles = readCap(options.maxTiles, MAHJONG_LIMITS.maxTiles, 2, MAHJONG_LIMITS.maxTilesHardCap);
  const maxUndo = readCap(options.maxUndo, MAHJONG_LIMITS.maxUndo, 0, 512);
  const matchBaseScore = readCap(options.matchBaseScore, MAHJONG_LIMITS.matchBaseScore, 1, 10_000);
  const comboBonus = readCap(options.comboBonus, MAHJONG_LIMITS.comboBonus, 0, 1_000);
  const hintPenalty = readCap(options.hintPenalty, MAHJONG_LIMITS.hintPenalty, 0, 1_000);
  const undoPenalty = readCap(options.undoPenalty, MAHJONG_LIMITS.undoPenalty, 0, 1_000);

  const minDeckSize = readCap(options.minDeckSize, TCG_LIMITS.minDeckSize, 1, TCG_LIMITS.maxDeckSize);
  const maxDeckSize = readCap(
    options.maxDeckSize,
    TCG_LIMITS.maxDeckSize,
    minDeckSize,
    TCG_LIMITS.maxCatalogCards,
  );
  const maxCopiesPerCard = readCap(
    options.maxCopiesPerCard,
    TCG_LIMITS.maxCopiesPerCard,
    1,
    TCG_LIMITS.maxCopiesHardCap,
  );
  const maxCatalogCards = readCap(options.maxCatalogCards, TCG_LIMITS.maxCatalogCards, 1, 1024);
  const maxPacks = readCap(options.maxPacks, TCG_LIMITS.maxPacks, 1, 1024);
  const maxCardsPerPack = readCap(options.maxCardsPerPack, TCG_LIMITS.maxCardsPerPack, 1, 30);
  const defaultPackSize = readCap(options.defaultPackSize, TCG_LIMITS.defaultPackSize, 1, maxCardsPerPack);
  const maxSubscribers = readCap(options.maxSubscribers, DEFAULT_MAX_SUBSCRIBERS, 1, 256);

  const protocolInfo = deepFreeze({
    openCode: MINIGAME_CONTROLLER_CODES.CM_clientMinigameOpen,
    closeCode: MINIGAME_CONTROLLER_CODES.CM_clientMinigameClose,
    resultCode: MINIGAME_CONTROLLER_CODES.CM_clientMinigameResult,
    owner: getParityControllerOwner(MINIGAME_CONTROLLER_CODES.CM_clientMinigameOpen),
  });

  // Mahjong state
  let boardId = null;
  let boardName = 'No Board Loaded';
  let tiles = new Map();
  let selectedTileId = null;
  let mahjongStatus = 'idle'; // 'idle' | 'playing' | 'won' | 'stuck'
  let score = 0;
  let combo = 0;
  let matchesMade = 0;
  let hintsUsed = 0;
  let undosUsed = 0;
  let activeHint = null;
  let hintCursor = 0;
  let undoStack = [];
  let startedAtMs = null;
  let finishedAtMs = null;

  // TCG state
  let tcgStatus = 'idle'; // 'idle' | 'drafting'
  let catalog = new Map();
  let deckCounts = new Map();
  let openedPackIds = new Set();
  let packHistory = [];

  const subscribers = new Set();

  function recomputeMahjongStatus() {
    if (tiles.size === 0) {
      mahjongStatus = 'idle';
      finishedAtMs = null;
      return evaluateBoardGeometry(tiles);
    }
    const geo = evaluateBoardGeometry(tiles);
    if (geo.active.length === 0) {
      mahjongStatus = 'won';
      if (finishedAtMs === null) finishedAtMs = readNow();
    } else if (geo.legalPairs.length === 0) {
      mahjongStatus = 'stuck';
      if (finishedAtMs === null) finishedAtMs = readNow();
    } else {
      mahjongStatus = 'playing';
      finishedAtMs = null;
    }
    return geo;
  }

  function computeDeckValidation() {
    const errors = [];
    const factionMap = new Map();
    const archetypeMap = new Map();
    const rarityMap = new Map();
    let totalCards = 0;
    let uniqueCards = 0;
    let totalCost = 0;

    const sortedDeckIds = [...deckCounts.keys()].sort();
    for (let i = 0; i < sortedDeckIds.length; i += 1) {
      const cardId = sortedDeckIds[i];
      const count = deckCounts.get(cardId) ?? 0;
      if (count <= 0) continue;
      const card = catalog.get(cardId);
      if (!card) {
        errors.push({ code: 'unknown_card', cardId, message: `Unknown card in deck: ${cardId}` });
        continue;
      }
      uniqueCards += 1;
      totalCards += count;
      totalCost += card.cost * count;
      factionMap.set(card.faction, (factionMap.get(card.faction) ?? 0) + count);
      archetypeMap.set(card.archetype, (archetypeMap.get(card.archetype) ?? 0) + count);
      rarityMap.set(card.rarity, (rarityMap.get(card.rarity) ?? 0) + count);

      if (count > maxCopiesPerCard) {
        errors.push({
          code: 'copy_limit_exceeded',
          cardId,
          message: `${card.name} exceeds copy limit (${count}/${maxCopiesPerCard})`,
        });
      }
      if (count > card.ownedCount) {
        errors.push({
          code: 'insufficient_copies',
          cardId,
          message: `${card.name} exceeds owned copies (${count}/${card.ownedCount})`,
        });
      }
    }

    if (totalCards < minDeckSize) {
      errors.push({
        code: 'below_min_deck_size',
        message: `Deck has ${totalCards} cards; minimum is ${minDeckSize}`,
      });
    }
    if (totalCards > maxDeckSize) {
      errors.push({
        code: 'above_max_deck_size',
        message: `Deck has ${totalCards} cards; maximum is ${maxDeckSize}`,
      });
    }

    const averageCost = totalCards > 0 ? Math.round((totalCost / totalCards) * 100) / 100 : 0;
    return {
      valid: errors.length === 0,
      totalCards,
      uniqueCards,
      minDeckSize,
      maxDeckSize,
      maxCopiesPerCard,
      averageCost,
      factionBreakdown: buildSortedObject(factionMap),
      archetypeBreakdown: buildSortedObject(archetypeMap),
      rarityBreakdown: buildSortedObject(rarityMap),
      errors,
    };
  }

  function buildSnapshot() {
    const geo = evaluateBoardGeometry(tiles);
    const nowMs = readNow();
    let elapsedMs = 0;
    if (startedAtMs !== null) {
      const endMs = finishedAtMs !== null ? finishedAtMs : nowMs;
      elapsedMs = Math.max(0, endMs - startedAtMs);
    }

    const tileSnapshots = [];
    for (const tile of tiles.values()) {
      const state = geo.blockedMap.get(tile.id);
      tileSnapshots.push({
        id: tile.id,
        face: tile.face,
        matchGroup: tile.matchGroup,
        label: tile.label,
        x: tile.x,
        y: tile.y,
        z: tile.z,
        width: tile.width,
        height: tile.height,
        removed: tile.removed,
        free: state ? state.free : false,
        covered: state ? state.covered : false,
        blockedLeft: state ? state.blockedLeft : false,
        blockedRight: state ? state.blockedRight : false,
        selected: tile.id === selectedTileId,
      });
    }
    tileSnapshots.sort((a, b) => {
      if (a.z !== b.z) return a.z - b.z;
      if (a.y !== b.y) return a.y - b.y;
      if (a.x !== b.x) return a.x - b.x;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    const catalogSnapshots = [...catalog.values()]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((card) => ({
        ...card,
        inDeckCount: deckCounts.get(card.id) ?? 0,
      }));

    const deckEntries = [...deckCounts.entries()]
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([cardId, count]) => ({ cardId, count }));

    const validation = computeDeckValidation();

    return deepFreeze({
      protocol: protocolInfo,
      mahjong: {
        boardId,
        boardName,
        status: mahjongStatus,
        totalTiles: tiles.size,
        remainingTiles: geo.active.length,
        freeTileIds: geo.freeIds,
        legalPairs: geo.legalPairs,
        selectedTileId,
        activeHint,
        score,
        combo,
        matchesMade,
        hintsUsed,
        undosUsed,
        undoDepth: undoStack.length,
        elapsedMs,
        tiles: tileSnapshots,
      },
      tcg: {
        status: tcgStatus,
        catalog: catalogSnapshots,
        deck: deckEntries,
        validation,
      },
      packs: {
        totalOpened: packHistory.length,
        maxPacks,
        openedIds: [...openedPackIds].sort(),
        history: packHistory.map((p) => ({
          packId: p.packId,
          openedAtMs: p.openedAtMs,
          cards: p.cards.map((c) => ({ ...c })),
        })),
      },
    });
  }

  function notify() {
    if (subscribers.size === 0) return;
    const snap = buildSnapshot();
    for (const fn of [...subscribers]) {
      try {
        fn(snap);
      } catch {
        // Subscriber errors must not corrupt runtime state.
      }
    }
  }

  function loadBoard(layout) {
    let rawTiles = null;
    let nextBoardId = 'board';
    let nextBoardName = 'Mahjong Board';
    let defaultW = 1;
    let defaultH = 1;

    if (Array.isArray(layout)) {
      rawTiles = layout;
    } else if (isPlainObject(layout)) {
      const keys = Object.keys(layout);
      for (let i = 0; i < keys.length; i += 1) {
        if (isForbiddenKey(keys[i])) {
          return fail('forbidden_key', `forbidden key in layout: ${keys[i]}`);
        }
      }
      if (!Array.isArray(layout.tiles)) {
        return fail('invalid_layout', 'layout must be a tile array or an object with a tiles array');
      }
      rawTiles = layout.tiles;
      if (layout.id !== undefined) {
        if (!isSafeKey(layout.id)) {
          return fail('invalid_board_id', 'layout id must be a safe non-forbidden key');
        }
        nextBoardId = layout.id;
      }
      if (layout.name !== undefined) {
        nextBoardName = sanitizeText(layout.name, MAHJONG_LIMITS.maxLabelLength, 'Mahjong Board');
      }
      if (layout.tileWidth !== undefined) {
        if (
          typeof layout.tileWidth !== 'number' ||
          !Number.isFinite(layout.tileWidth) ||
          layout.tileWidth < MAHJONG_LIMITS.minSize ||
          layout.tileWidth > MAHJONG_LIMITS.maxSize
        ) {
          return fail('invalid_tile_size', 'layout tileWidth must be finite and positive');
        }
        defaultW = layout.tileWidth;
      }
      if (layout.tileHeight !== undefined) {
        if (
          typeof layout.tileHeight !== 'number' ||
          !Number.isFinite(layout.tileHeight) ||
          layout.tileHeight < MAHJONG_LIMITS.minSize ||
          layout.tileHeight > MAHJONG_LIMITS.maxSize
        ) {
          return fail('invalid_tile_size', 'layout tileHeight must be finite and positive');
        }
        defaultH = layout.tileHeight;
      }
    } else {
      return fail('invalid_layout', 'layout must be an array or plain object');
    }

    if (rawTiles.length > maxTiles) {
      return fail('too_many_tiles', `layout exceeds maxTiles (${rawTiles.length}/${maxTiles})`);
    }

    const nextTiles = new Map();
    const seenIds = new Set();
    for (let i = 0; i < rawTiles.length; i += 1) {
      if (!Object.hasOwn(rawTiles, i)) {
        return fail('invalid_tile', `missing sparse tile entry at index ${i}`);
      }
      const res = normalizeTile(rawTiles[i], defaultW, defaultH, seenIds);
      if (!res.ok) return res;
      nextTiles.set(res.tile.id, res.tile);
    }

    boardId = nextBoardId;
    boardName = nextBoardName;
    tiles = nextTiles;
    selectedTileId = null;
    score = 0;
    combo = 0;
    matchesMade = 0;
    hintsUsed = 0;
    undosUsed = 0;
    activeHint = null;
    hintCursor = 0;
    undoStack = [];
    startedAtMs = tiles.size > 0 ? readNow() : null;
    finishedAtMs = null;

    const geo = recomputeMahjongStatus();
    notify();

    return deepFreeze({
      ok: true,
      boardId,
      boardName,
      totalTiles: tiles.size,
      freeCount: geo.freeIds.length,
      legalPairCount: geo.legalPairs.length,
      status: mahjongStatus,
    });
  }

  function matchPair(idA, idB) {
    if (!isSafeKey(idA) || !isSafeKey(idB)) {
      return fail('invalid_tile_id', 'tile ids must be safe non-forbidden keys');
    }
    if (mahjongStatus === 'idle') {
      return fail('no_board', 'no mahjong board is loaded');
    }
    if (mahjongStatus === 'won') {
      return fail('board_won', 'board is already cleared');
    }
    if (idA === idB) {
      return fail('same_tile', 'cannot match a tile with itself');
    }

    const tileA = tiles.get(idA);
    const tileB = tiles.get(idB);
    if (!tileA || !tileB) {
      return fail('tile_not_found', 'one or both tiles do not exist on the board');
    }
    if (tileA.removed || tileB.removed) {
      return fail('tile_removed', 'one or both tiles have already been removed');
    }

    const geo = evaluateBoardGeometry(tiles);
    const blockedIds = [];
    if (!geo.freeSet.has(idA)) blockedIds.push(idA);
    if (!geo.freeSet.has(idB)) blockedIds.push(idB);
    if (blockedIds.length > 0) {
      return fail('tile_blocked', 'one or both tiles are blocked', { blockedIds });
    }

    if (tileA.matchGroup !== tileB.matchGroup) {
      combo = 0;
      notify();
      return fail('tile_mismatch', 'selected tiles do not form a matching pair', {
        idA,
        idB,
      });
    }

    const prevScore = score;
    const prevCombo = combo;
    combo += 1;
    const scoreDelta = matchBaseScore + (combo - 1) * comboBonus;
    score += scoreDelta;
    matchesMade += 1;
    tileA.removed = true;
    tileB.removed = true;
    if (selectedTileId === idA || selectedTileId === idB) {
      selectedTileId = null;
    }
    activeHint = null;
    hintCursor = 0;

    if (maxUndo > 0) {
      if (undoStack.length >= maxUndo) undoStack.shift();
      undoStack.push({
        idA,
        idB,
        prevScore,
        prevCombo,
        scoreDelta,
        timestampMs: readNow(),
      });
    }

    const nextGeo = recomputeMahjongStatus();
    notify();

    return deepFreeze({
      ok: true,
      idA,
      idB,
      matchGroup: tileA.matchGroup,
      scoreDelta,
      score,
      combo,
      remainingTiles: nextGeo.active.length,
      legalPairCount: nextGeo.legalPairs.length,
      status: mahjongStatus,
    });
  }

  function selectTile(tileId) {
    if (!isSafeKey(tileId)) {
      return fail('invalid_tile_id', 'tile id must be a safe non-forbidden key');
    }
    if (mahjongStatus === 'idle') {
      return fail('no_board', 'no mahjong board is loaded');
    }
    if (mahjongStatus === 'won') {
      return fail('board_won', 'board is already cleared');
    }
    const tile = tiles.get(tileId);
    if (!tile) {
      return fail('tile_not_found', `tile ${tileId} not found`);
    }
    if (tile.removed) {
      return fail('tile_removed', `tile ${tileId} has already been removed`);
    }

    const geo = evaluateBoardGeometry(tiles);
    if (!geo.freeSet.has(tileId)) {
      return fail('tile_blocked', `tile ${tileId} is blocked`, { blockedIds: [tileId] });
    }

    if (selectedTileId === null) {
      selectedTileId = tileId;
      notify();
      return deepFreeze({
        ok: true,
        action: 'selected',
        selectedTileId,
      });
    }

    if (selectedTileId === tileId) {
      selectedTileId = null;
      notify();
      return deepFreeze({
        ok: true,
        action: 'deselected',
        selectedTileId: null,
      });
    }

    const firstId = selectedTileId;
    selectedTileId = null;
    const matchResult = matchPair(firstId, tileId);
    if (!matchResult.ok) {
      return matchResult;
    }
    return deepFreeze({
      ...matchResult,
      action: 'matched',
      selectedTileId: null,
    });
  }

  function requestHint() {
    if (mahjongStatus === 'idle') {
      return fail('no_board', 'no mahjong board is loaded');
    }
    const geo = evaluateBoardGeometry(tiles);
    if (geo.legalPairs.length === 0) {
      activeHint = null;
      notify();
      return fail('no_legal_moves', 'no legal pairs are currently available');
    }

    const pair = geo.legalPairs[hintCursor % geo.legalPairs.length];
    hintCursor = (hintCursor + 1) % geo.legalPairs.length;
    hintsUsed += 1;
    score = Math.max(0, score - hintPenalty);
    activeHint = { idA: pair.idA, idB: pair.idB, matchGroup: pair.matchGroup };
    notify();

    return deepFreeze({
      ok: true,
      hint: { ...activeHint },
      score,
      hintsUsed,
      legalPairCount: geo.legalPairs.length,
    });
  }

  function undoMove() {
    if (undoStack.length === 0) {
      return fail('nothing_to_undo', 'no moves available to undo');
    }
    const entry = undoStack.pop();
    const tileA = tiles.get(entry.idA);
    const tileB = tiles.get(entry.idB);
    if (tileA) tileA.removed = false;
    if (tileB) tileB.removed = false;

    score = Math.max(0, entry.prevScore - undoPenalty);
    combo = entry.prevCombo;
    matchesMade = Math.max(0, matchesMade - 1);
    undosUsed += 1;
    selectedTileId = null;
    activeHint = null;
    hintCursor = 0;

    const geo = recomputeMahjongStatus();
    notify();

    return deepFreeze({
      ok: true,
      restored: [entry.idA, entry.idB],
      score,
      combo,
      undosUsed,
      remainingTiles: geo.active.length,
      status: mahjongStatus,
    });
  }

  function startTcgDraft(cards) {
    const source = cards === undefined ? DEFAULT_TCG_CATALOG : cards;
    if (!Array.isArray(source)) {
      return fail('invalid_catalog', 'cards must be an array');
    }
    if (source.length > maxCatalogCards) {
      return fail('catalog_too_large', `catalog exceeds maxCatalogCards (${source.length}/${maxCatalogCards})`);
    }

    const nextCatalog = new Map();
    for (let i = 0; i < source.length; i += 1) {
      if (!Object.hasOwn(source, i)) {
        return fail('invalid_card', `missing sparse card entry at index ${i}`);
      }
      const res = normalizeCard(source[i], maxCopiesPerCard);
      if (!res.ok) return res;
      if (nextCatalog.has(res.card.id)) {
        return fail('duplicate_card_id', `duplicate card id: ${res.card.id}`);
      }
      nextCatalog.set(res.card.id, res.card);
    }

    catalog = nextCatalog;
    deckCounts = new Map();
    tcgStatus = 'drafting';
    notify();

    return deepFreeze({
      ok: true,
      status: tcgStatus,
      catalogSize: catalog.size,
      validation: computeDeckValidation(),
    });
  }

  function toggleDeckCard(cardId, mode = 'toggle') {
    if (!isSafeKey(cardId)) {
      return fail('invalid_card_id', 'card id must be a safe non-forbidden key');
    }
    const card = catalog.get(cardId);
    if (!card) {
      return fail('unknown_card', `card ${cardId} is not in the catalog`);
    }

    const current = deckCounts.get(cardId) ?? 0;
    const total = [...deckCounts.values()].reduce((sum, n) => sum + n, 0);
    const copyLimit = Math.min(maxCopiesPerCard, card.ownedCount);

    let action = 'unchanged';
    let nextCount = current;

    if (mode === 'add' || mode === 1) {
      if (current >= maxCopiesPerCard) {
        return fail('copy_limit_exceeded', `${card.name} is already at max copies (${maxCopiesPerCard})`);
      }
      if (current >= card.ownedCount) {
        return fail('insufficient_copies', `no additional owned copies of ${card.name}`);
      }
      if (total >= maxDeckSize) {
        return fail('max_deck_size', `deck is already at max size (${maxDeckSize})`);
      }
      nextCount = current + 1;
      action = 'added';
    } else if (mode === 'remove' || mode === -1) {
      if (current <= 0) {
        return fail('card_not_in_deck', `${card.name} is not currently in the deck`);
      }
      nextCount = current - 1;
      action = 'removed';
    } else {
      // Default toggle/cycle mode: 0 -> 1 -> ... -> copyLimit -> 0
      if (copyLimit === 0) {
        return fail('insufficient_copies', `you own 0 copies of ${card.name}`);
      }
      if (current < copyLimit && total < maxDeckSize) {
        nextCount = current + 1;
        action = 'added';
      } else if (current > 0) {
        nextCount = 0;
        action = 'removed';
      } else {
        return fail('max_deck_size', `deck is already at max size (${maxDeckSize})`);
      }
    }

    if (nextCount <= 0) deckCounts.delete(cardId);
    else deckCounts.set(cardId, nextCount);

    notify();
    const validation = computeDeckValidation();
    return deepFreeze({
      ok: true,
      cardId,
      action,
      count: nextCount,
      validation,
    });
  }

  function validateDeck() {
    return deepFreeze(computeDeckValidation());
  }

  function openBoosterPack(packId, seedCards) {
    if (!isSafeKey(packId)) {
      return fail('invalid_pack_id', 'packId must be a safe non-forbidden key');
    }
    if (openedPackIds.has(packId)) {
      return fail('pack_already_opened', `booster pack ${packId} has already been redeemed`);
    }
    if (packHistory.length >= maxPacks) {
      return fail('pack_limit_reached', `booster pack redemption limit reached (${maxPacks})`);
    }

    const awarded = [];
    const catalogUpdates = new Map();

    if (seedCards !== undefined) {
      if (!Array.isArray(seedCards)) {
        return fail('invalid_seed_cards', 'seedCards must be an array');
      }
      if (seedCards.length > maxCardsPerPack) {
        return fail('too_many_pack_cards', `pack exceeds maxCardsPerPack (${seedCards.length}/${maxCardsPerPack})`);
      }
      for (let i = 0; i < seedCards.length; i += 1) {
        if (!Object.hasOwn(seedCards, i)) {
          return fail('invalid_card', `missing sparse seed card at index ${i}`);
        }
        const entry = seedCards[i];
        if (typeof entry === 'string') {
          if (!isSafeKey(entry)) {
            return fail('invalid_card_id', 'seed card id must be a safe non-forbidden key');
          }
          const existing = catalog.get(entry);
          if (!existing) {
            return fail('unknown_card', `seed card ${entry} is not in the catalog`);
          }
          awarded.push({ id: existing.id, name: existing.name, rarity: existing.rarity, faction: existing.faction });
          const nextOwned = Math.min(TCG_LIMITS.maxCopiesHardCap, (catalogUpdates.get(existing.id)?.ownedCount ?? existing.ownedCount) + 1);
          catalogUpdates.set(existing.id, { ...existing, ownedCount: nextOwned });
        } else {
          const res = normalizeCard(entry, 1);
          if (!res.ok) return res;
          const prev = catalogUpdates.get(res.card.id) ?? catalog.get(res.card.id);
          if (!prev && catalog.size + [...catalogUpdates.keys()].filter((k) => !catalog.has(k)).length >= maxCatalogCards) {
            return fail('catalog_too_large', `catalog exceeds maxCatalogCards (${maxCatalogCards})`);
          }
          const addCount = entry.ownedCount === undefined ? 1 : res.card.ownedCount;
          const nextOwned = Math.min(TCG_LIMITS.maxCopiesHardCap, (prev ? prev.ownedCount : 0) + addCount);
          const merged = prev ? { ...prev, ownedCount: nextOwned } : { ...res.card, ownedCount: nextOwned };
          catalogUpdates.set(merged.id, merged);
          awarded.push({ id: merged.id, name: merged.name, rarity: merged.rarity, faction: merged.faction });
        }
      }
    } else {
      const poolSource = catalog.size > 0
        ? [...catalog.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        : [...DEFAULT_TCG_CATALOG];
      let seed = hashSeed(packId);
      for (let i = 0; i < defaultPackSize; i += 1) {
        // Deterministic LCG step derived from FNV-1a(packId).
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const pick = poolSource[seed % poolSource.length];
        const prev = catalogUpdates.get(pick.id) ?? catalog.get(pick.id);
        const nextOwned = Math.min(TCG_LIMITS.maxCopiesHardCap, (prev ? prev.ownedCount : 0) + 1);
        catalogUpdates.set(pick.id, prev ? { ...prev, ownedCount: nextOwned } : { ...pick, ownedCount: nextOwned });
        awarded.push({ id: pick.id, name: pick.name, rarity: pick.rarity, faction: pick.faction });
      }
    }

    for (const [id, updatedCard] of catalogUpdates) {
      catalog.set(id, updatedCard);
    }
    if (tcgStatus === 'idle' && catalog.size > 0) {
      tcgStatus = 'drafting';
    }

    const openedAtMs = readNow();
    openedPackIds.add(packId);
    packHistory.push({
      packId,
      openedAtMs,
      cards: awarded,
    });
    notify();

    return deepFreeze({
      ok: true,
      packId,
      openedAtMs,
      cards: awarded,
      totalOpened: packHistory.length,
    });
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe requires a listener function');
    }
    if (subscribers.size >= maxSubscribers) {
      throw new RangeError(`subscriber cap reached (${maxSubscribers})`);
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }

  function reset() {
    boardId = null;
    boardName = 'No Board Loaded';
    tiles = new Map();
    selectedTileId = null;
    mahjongStatus = 'idle';
    score = 0;
    combo = 0;
    matchesMade = 0;
    hintsUsed = 0;
    undosUsed = 0;
    activeHint = null;
    hintCursor = 0;
    undoStack = [];
    startedAtMs = null;
    finishedAtMs = null;

    tcgStatus = 'idle';
    catalog = new Map();
    deckCounts = new Map();
    openedPackIds = new Set();
    packHistory = [];

    notify();
    return buildSnapshot();
  }

  return Object.freeze({
    loadBoard,
    selectTile,
    matchPair,
    requestHint,
    undoMove,
    startTcgDraft,
    toggleDeckCard,
    validateDeck,
    openBoosterPack,
    getSnapshot,
    subscribe,
    reset,
  });
}

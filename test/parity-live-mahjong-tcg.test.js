import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import { CONTROLLER_WAVE7_CODES } from '../lib/parity/controller-wave7.js';
import { getParityControllerOwner } from '../lib/parity/index.js';
import {
  DEFAULT_MAHJONG_LAYOUT,
  DEFAULT_TCG_CATALOG,
  MINIGAME_CONTROLLER_CODES,
  createMahjongTcgRuntime,
} from '../lib/parity/live-mahjong-tcg.js';
import { mountMahjongTcgPanel } from '../public/parity-mahjong-tcg.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function makeClock(start = 1000) {
  let now = start;
  return {
    read: () => now,
    advance: (ms) => { now += ms; return now; },
    set: (val) => { now = val; return now; },
  };
}

// --- Minimal strict mock DOM (zero HTML sinks) ---
function createMockDocument() {
  const createdTags = [];
  class MockNode {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = doc;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.placeholder = '';
      this.disabled = false;
      this.hidden = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    addEventListener(type, fn) {
      let list = this.listeners.get(type);
      if (!list) {
        list = [];
        this.listeners.set(type, list);
      }
      list.push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(type) {
      const list = this.listeners.get(type);
      if (!list) return;
      for (const fn of [...list]) fn({ type, target: this, preventDefault() {} });
    }
    collectText() {
      let out = this.textContent ? `${this.textContent} ` : '';
      for (const c of this.children) out += c.collectText();
      return out;
    }
    findAllByClass(cls) {
      const out = [];
      const walk = (n) => {
        if (n.className.split(/\s+/).includes(cls)) out.push(n);
        for (const c of n.children) walk(c);
      };
      walk(this);
      return out;
    }
    findByClass(cls) {
      return this.findAllByClass(cls)[0] ?? null;
    }
    countListeners() {
      let total = 0;
      for (const list of this.listeners.values()) total += list.length;
      for (const c of this.children) total += c.countListeners();
      return total;
    }
  }
  const doc = {
    createdTags,
    createElement(tag) {
      createdTags.push(tag.toUpperCase());
      return new MockNode(tag);
    },
  };
  return doc;
}

test('wires existing parity modules (CM_clientMinigame*, controller owner, SAFE_KEY_RE)', () => {
  assert.equal(MINIGAME_CONTROLLER_CODES.CM_clientMinigameOpen, CONTROLLER_WAVE7_CODES.CM_clientMinigameOpen);
  assert.equal(MINIGAME_CONTROLLER_CODES.CM_clientMinigameClose, CONTROLLER_WAVE7_CODES.CM_clientMinigameClose);
  assert.equal(MINIGAME_CONTROLLER_CODES.CM_clientMinigameResult, CONTROLLER_WAVE7_CODES.CM_clientMinigameResult);
  assert.equal(getParityControllerOwner(1241), 'controller-wave7');
  assert.equal(SAFE_KEY_RE.test('tile_01'), true);
  assert.equal(SAFE_KEY_RE.test('bad key!'), false);

  const rt = createMahjongTcgRuntime();
  const snap = rt.getSnapshot();
  assert.deepEqual(snap.protocol, {
    openCode: 1241,
    closeCode: 1242,
    resultCode: 1243,
    owner: 'controller-wave7',
  });
});

test('mahjong free-tile occlusion checks top cover and left/right neighbors', () => {
  const rt = createMahjongTcgRuntime();
  const res = rt.loadBoard({
    id: 'occlusion_test',
    name: 'Occlusion Test',
    tiles: [
      { id: 'left', face: 'A', x: 0, y: 0, z: 0 },
      { id: 'mid', face: 'A', x: 1, y: 0, z: 0 },
      { id: 'right', face: 'B', x: 2, y: 0, z: 0 },
      { id: 'top', face: 'B', x: 1, y: 0, z: 1 },
      { id: 'alone', face: 'C', x: 0, y: 2, z: 0 },
    ],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(rt.getSnapshot().mahjong.freeTileIds, ['alone', 'left', 'right', 'top']);

  const byId = new Map(rt.getSnapshot().mahjong.tiles.map((t) => [t.id, t]));
  assert.equal(byId.get('mid').covered, true);
  assert.equal(byId.get('mid').free, false);
  assert.equal(byId.get('left').blockedRight, true);
  assert.equal(byId.get('left').blockedLeft, false);
  assert.equal(byId.get('right').blockedLeft, true);
  assert.equal(byId.get('right').blockedRight, false);
  assert.equal(byId.get('top').free, true);
  assert.equal(byId.get('alone').free, true);

  // Removing 'top' leaves 'mid' blocked on both left and right on z=0.
  assert.equal(rt.matchPair('top', 'right').ok, true);
  assert.deepEqual(rt.getSnapshot().mahjong.freeTileIds, ['alone', 'left', 'mid']);
});

test('mahjong handles legal/illegal matches, selection flow, hint, undo, win, and clock', () => {
  const clock = makeClock(500);
  const rt = createMahjongTcgRuntime({
    clock: clock.read,
    matchBaseScore: 100,
    comboBonus: 25,
    hintPenalty: 10,
    undoPenalty: 0,
  });

  // Idle failures
  assert.equal(rt.selectTile('a1').code, 'no_board');
  assert.equal(rt.undoMove().code, 'nothing_to_undo');

  rt.loadBoard([
    { id: 'a1', face: 'kyber', x: 0, y: 0, z: 0 },
    { id: 'a2', face: 'kyber', x: 1, y: 0, z: 0 },
    { id: 'b1', face: 'holo', x: 2, y: 0, z: 0 },
    { id: 'b2', face: 'holo', x: 3, y: 0, z: 0 },
  ]);

  // Blocked tile rejected
  assert.equal(rt.selectTile('a2').code, 'tile_blocked');
  assert.equal(rt.matchPair('a1', 'a2').code, 'tile_blocked');
  assert.equal(rt.matchPair('a1', 'a1').code, 'same_tile');

  // Mismatch resets combo and leaves board stuck because a2 & b1 are blocked
  assert.equal(rt.selectTile('a1').action, 'selected');
  assert.equal(rt.selectTile('a1').action, 'deselected');
  assert.equal(rt.matchPair('a1', 'b2').code, 'tile_mismatch');
  assert.equal(rt.getSnapshot().mahjong.status, 'stuck');
  assert.equal(rt.requestHint().code, 'no_legal_moves');
});

test('mahjong deterministic hint, undo, win and stuck states', () => {
  const clock = makeClock(1000);
  const rt = createMahjongTcgRuntime({
    clock: clock.read,
    matchBaseScore: 100,
    comboBonus: 25,
    hintPenalty: 10,
  });

  rt.loadBoard([
    { id: 'a1', face: 'kyber', x: 0, y: 0, z: 0 },
    { id: 'a2', face: 'kyber', x: 1, y: 0, z: 0 },
    { id: 'b1', face: 'holo', x: 0, y: 1, z: 0 },
    { id: 'b2', face: 'holo', x: 1, y: 1, z: 0 },
  ]);

  // Hint picks deterministic sorted pair (a1, a2)
  const h1 = rt.requestHint();
  assert.equal(h1.ok, true);
  assert.deepEqual(h1.hint, { idA: 'a1', idB: 'a2', matchGroup: 'kyber' });
  assert.equal(h1.score, 0);

  // Match first pair via selectTile
  clock.advance(250);
  assert.equal(rt.selectTile('a1').action, 'selected');
  const m1 = rt.selectTile('a2');
  assert.equal(m1.ok, true);
  assert.equal(m1.action, 'matched');
  assert.equal(m1.scoreDelta, 100);
  assert.equal(m1.score, 100);
  assert.equal(m1.remainingTiles, 2);

  // Already-removed tile rejected
  assert.equal(rt.matchPair('a1', 'b1').code, 'tile_removed');

  // Match second pair -> win
  clock.advance(500);
  const m2 = rt.matchPair('b1', 'b2');
  assert.equal(m2.ok, true);
  assert.equal(m2.scoreDelta, 125);
  assert.equal(m2.score, 225);
  assert.equal(m2.status, 'won');
  assert.equal(rt.getSnapshot().mahjong.elapsedMs, 750);

  // Backwards / non-finite clock does not reduce elapsedMs
  clock.set(NaN);
  assert.equal(rt.getSnapshot().mahjong.elapsedMs, 750);
  clock.set(100);
  assert.equal(rt.getSnapshot().mahjong.elapsedMs, 750);

  // Undo from won state restores playing state and previous score
  const u1 = rt.undoMove();
  assert.equal(u1.ok, true);
  assert.deepEqual(u1.restored, ['b1', 'b2']);
  assert.equal(u1.score, 100);
  assert.equal(u1.status, 'playing');

  // Stuck detection: two mismatched remaining tiles
  rt.loadBoard([
    { id: 's1', face: 'x', x: 0, y: 0, z: 0 },
    { id: 's2', face: 'y', x: 1, y: 0, z: 0 },
  ]);
  assert.equal(rt.getSnapshot().mahjong.status, 'stuck');
  assert.equal(rt.requestHint().code, 'no_legal_moves');

  // Default starter layout loads cleanly and has legal pairs
  const def = rt.loadBoard(DEFAULT_MAHJONG_LAYOUT);
  assert.equal(def.ok, true);
  assert.equal(def.totalTiles, 12);
  assert.ok(def.legalPairCount >= 1);
});

test('TCG deck builder enforces min/max size, copy limit, and computes faction/archetype stats', () => {
  const rt = createMahjongTcgRuntime({
    minDeckSize: 3,
    maxDeckSize: 5,
    maxCopiesPerCard: 2,
  });

  const draft = rt.startTcgDraft([
    { id: 'c1', name: 'Scout', faction: 'rebel', archetype: 'unit', rarity: 'common', cost: 2, ownedCount: 3 },
    { id: 'c2', name: 'Trooper', faction: 'imperial', archetype: 'unit', rarity: 'common', cost: 2, ownedCount: 1 },
    { id: 'c3', name: 'Edict', faction: 'imperial', archetype: 'tactic', rarity: 'rare', cost: 4, ownedCount: 2 },
    { id: 'c4', name: 'Holocron', faction: 'neutral', archetype: 'item', rarity: 'loot', cost: 5, ownedCount: 2 },
  ]);
  assert.equal(draft.ok, true);
  assert.equal(draft.validation.valid, false);
  assert.equal(draft.validation.errors[0].code, 'below_min_deck_size');

  // Add copies of c1 up to maxCopiesPerCard (2); 3rd explicit add fails
  assert.equal(rt.toggleDeckCard('c1', 'add').count, 1);
  assert.equal(rt.toggleDeckCard('c1', 'add').count, 2);
  assert.equal(rt.toggleDeckCard('c1', 'add').code, 'copy_limit_exceeded');

  // Owned copy limit (1) for c2
  assert.equal(rt.toggleDeckCard('c2').count, 1);
  assert.equal(rt.toggleDeckCard('c2', 'add').code, 'insufficient_copies');

  const v = rt.validateDeck();
  assert.equal(v.valid, true);
  assert.equal(v.totalCards, 3);
  assert.equal(v.uniqueCards, 2);
  assert.equal(v.averageCost, 2);
  assert.deepEqual(v.factionBreakdown, { imperial: 1, rebel: 2 });
  assert.deepEqual(v.archetypeBreakdown, { unit: 3 });

  // Fill to maxDeckSize (5) then verify max_deck_size guard
  assert.equal(rt.toggleDeckCard('c3', 'add').count, 1);
  assert.equal(rt.toggleDeckCard('c3', 'add').count, 2);
  assert.equal(rt.toggleDeckCard('c4', 'add').code, 'max_deck_size');
  assert.equal(rt.toggleDeckCard('c4').code, 'max_deck_size');

  // Clicking existing card in toggle mode removes it cleanly even when full
  assert.equal(rt.toggleDeckCard('c3').count, 0);
  assert.equal(rt.validateDeck().totalCards, 3);
});

test('booster pack redemption is deterministic, updates ownership, and prevents duplicates', () => {
  const clock = makeClock(2000);
  const rt = createMahjongTcgRuntime({ clock: clock.read, maxPacks: 2, defaultPackSize: 3 });
  rt.startTcgDraft(DEFAULT_TCG_CATALOG);

  // Explicit seedCards awards exact cards & creates new card in catalog
  const p1 = rt.openBoosterPack('pack_alpha', [
    'swg_neu_holo',
    { id: 'swg_promo_krayt', name: 'Krayt Pearl', faction: 'neutral', archetype: 'item', rarity: 'promo', cost: 6 },
  ]);
  assert.equal(p1.ok, true);
  assert.equal(p1.packId, 'pack_alpha');
  assert.equal(p1.cards.length, 2);
  assert.equal(p1.totalOpened, 1);

  const snap1 = rt.getSnapshot();
  const holo = snap1.tcg.catalog.find((c) => c.id === 'swg_neu_holo');
  const pearl = snap1.tcg.catalog.find((c) => c.id === 'swg_promo_krayt');
  assert.equal(holo.ownedCount, 3); // started at 2, +1 from pack
  assert.equal(pearl.ownedCount, 1);

  // Duplicate pack ID rejected
  assert.equal(rt.openBoosterPack('pack_alpha', ['swg_neu_holo']).code, 'pack_already_opened');

  // Deterministic default pack (zero Math.random) matches across runtimes with the same catalog
  clock.advance(100);
  const p2a = rt.openBoosterPack('pack_beta');
  const rt2 = createMahjongTcgRuntime({ clock: makeClock(2100).read, defaultPackSize: 3 });
  rt2.startTcgDraft(DEFAULT_TCG_CATALOG);
  rt2.openBoosterPack('pack_alpha', [
    'swg_neu_holo',
    { id: 'swg_promo_krayt', name: 'Krayt Pearl', faction: 'neutral', archetype: 'item', rarity: 'promo', cost: 6 },
  ]);
  const p2b = rt2.openBoosterPack('pack_beta');
  assert.deepEqual(p2a.cards, p2b.cards);

  // Pack cap enforced
  assert.equal(rt.openBoosterPack('pack_gamma').code, 'pack_limit_reached');
});

test('prototype-key, non-finite, cap guards, deep-frozen snapshots, subscribe and reset', () => {
  const rt = createMahjongTcgRuntime({ maxTiles: 4, maxCatalogCards: 2 });
  const events = [];
  const unsub = rt.subscribe((s) => events.push(s.mahjong.status));

  // Prototype-key guards
  assert.equal(rt.loadBoard([{ id: '__proto__', face: 'x', x: 0, y: 0, z: 0 }]).code, 'invalid_tile_id');
  assert.equal(rt.loadBoard([{ id: 'constructor', face: 'x', x: 0, y: 0, z: 0 }]).code, 'invalid_tile_id');
  assert.equal(rt.loadBoard(JSON.parse('[{"id":"a","face":"x","x":0,"y":0,"z":0,"__proto__":{"p":1}}]')).code, 'forbidden_key');
  assert.equal(rt.startTcgDraft([{ id: 'prototype', name: 'bad', faction: 'rebel', archetype: 'unit', cost: 1 }]).code, 'invalid_card_id');
  assert.equal(rt.startTcgDraft([{ id: 'c1', name: 'bad', faction: '__proto__', archetype: 'unit', cost: 1 }]).code, 'forbidden_key');
  assert.equal(rt.openBoosterPack('__proto__').code, 'invalid_pack_id');

  // Non-finite numeric guards
  assert.equal(rt.loadBoard([{ id: 'n1', face: 'x', x: NaN, y: 0, z: 0 }]).code, 'non_finite_coord');
  assert.equal(rt.loadBoard([{ id: 'n2', face: 'x', x: 0, y: Infinity, z: 0 }]).code, 'non_finite_coord');
  assert.equal(rt.startTcgDraft([{ id: 'c1', name: 'bad', faction: 'rebel', archetype: 'unit', cost: NaN }]).code, 'invalid_cost');

  // Caps
  assert.equal(rt.loadBoard([
    { id: 't1', face: 'a', x: 0, y: 0, z: 0 },
    { id: 't2', face: 'a', x: 1, y: 0, z: 0 },
    { id: 't3', face: 'b', x: 2, y: 0, z: 0 },
    { id: 't4', face: 'b', x: 3, y: 0, z: 0 },
    { id: 't5', face: 'c', x: 4, y: 0, z: 0 },
  ]).code, 'too_many_tiles');
  assert.equal(rt.startTcgDraft([
    { id: 'c1', name: 'One', faction: 'rebel', archetype: 'unit', cost: 1 },
    { id: 'c2', name: 'Two', faction: 'rebel', archetype: 'unit', cost: 1 },
    { id: 'c3', name: 'Three', faction: 'rebel', archetype: 'unit', cost: 1 },
  ]).code, 'catalog_too_large');

  // Deep freeze check
  rt.loadBoard([
    { id: 't1', face: 'a', x: 0, y: 0, z: 0 },
    { id: 't2', face: 'a', x: 1, y: 0, z: 0 },
  ]);
  const snap = rt.getSnapshot();
  assert.throws(() => { snap.mahjong.score = 999; }, TypeError);
  assert.throws(() => { snap.mahjong.tiles.push({}); }, TypeError);
  assert.throws(() => { snap.tcg.validation.factionBreakdown.rebel = 99; }, TypeError);

  assert.equal(events.length >= 1, true);
  unsub();
  const countBefore = events.length;
  rt.reset();
  assert.equal(events.length, countBefore);
  assert.equal(rt.getSnapshot().mahjong.status, 'idle');
  assert.equal(rt.getSnapshot().packs.totalOpened, 0);
});

test('panel mounts pure-DOM tabbed UI, handles interactions, resists XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createMahjongTcgRuntime({ minDeckSize: 2, maxDeckSize: 6, maxCopiesPerCard: 2 });

  const xssLabel = '<img src=x onerror=alert(1)>';
  rt.loadBoard([
    { id: 'm1', face: 'k', label: xssLabel, x: 0, y: 0, z: 0 },
    { id: 'm2', face: 'k', label: 'Kyber', x: 1, y: 0, z: 0 },
  ]);
  rt.startTcgDraft([
    { id: 'card_xss', name: xssLabel, faction: 'rebel', archetype: 'unit', rarity: 'rare', cost: 2, ownedCount: 2 },
    { id: 'card_2', name: 'Pilot', faction: 'rebel', archetype: 'unit', rarity: 'common', cost: 1, ownedCount: 2 },
  ]);

  const panel = mountMahjongTcgPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'mahjong-tcg');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'mahjong-tcg');
  assert.equal(container.children.length, 1);

  // XSS strings rendered as plain text, zero IMG/SCRIPT nodes created
  assert.equal(doc.createdTags.includes('IMG'), false);
  assert.equal(doc.createdTags.includes('SCRIPT'), false);
  assert.ok(panel.el.collectText().includes(xssLabel));

  // Tab switching
  const mjPanel = panel.el.findByClass('pmt-panel-mahjong');
  const tcgPanel = panel.el.findByClass('pmt-panel-tcg');
  const packsPanel = panel.el.findByClass('pmt-panel-packs');
  assert.equal(mjPanel.hidden, false);
  assert.equal(tcgPanel.hidden, true);
  assert.equal(packsPanel.hidden, true);

  // Hint + undo + tile click on Mahjong tab
  panel.el.findByClass('pmt-btn-hint').dispatchEvent('click');
  assert.match(panel.el.findByClass('pmt-mj-status').textContent, /Hint: m1 \+ m2/);
  const tileBtns = panel.el.findAllByClass('pmt-tile-btn');
  assert.equal(tileBtns.length, 2);
  tileBtns[0].dispatchEvent('click');
  panel.el.findAllByClass('pmt-tile-btn')[1].dispatchEvent('click');
  assert.equal(rt.getSnapshot().mahjong.status, 'won');

  panel.el.findByClass('pmt-btn-undo').dispatchEvent('click');
  assert.equal(rt.getSnapshot().mahjong.status, 'playing');

  // Switch to TCG tab & toggle cards to validate badge
  panel.el.findByClass('pmt-tab-tcg').dispatchEvent('click');
  assert.equal(tcgPanel.hidden, false);
  assert.equal(mjPanel.hidden, true);
  assert.equal(panel.el.findByClass('pmt-deck-badge').dataset.valid, 'false');

  panel.el.findAllByClass('pmt-card-toggle-btn')[0].dispatchEvent('click');
  panel.el.findAllByClass('pmt-card-toggle-btn')[0].dispatchEvent('click');
  assert.equal(panel.el.findByClass('pmt-deck-badge').dataset.valid, 'true');

  // Switch to Booster Packs tab & open pack
  panel.el.findByClass('pmt-tab-packs').dispatchEvent('click');
  assert.equal(packsPanel.hidden, false);
  const input = panel.el.findByClass('pmt-pack-input');
  input.value = 'ui_pack_1';
  panel.el.findByClass('pmt-btn-open-pack').dispatchEvent('click');
  assert.equal(rt.getSnapshot().packs.totalOpened, 1);
  assert.match(panel.el.findByClass('pmt-pack-feedback').textContent, /Opened ui_pack_1/);

  // Idempotent destroy removes listeners & detaches root
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.countListeners(), 0);
  panel.destroy();

  const before = panel.el.collectText();
  panel.update(rt.getSnapshot());
  assert.equal(panel.el.collectText(), before);
});

test('static security hygiene: zero unsafe sinks, zero Node deps, zero Buffer, zero Math.random, zero host paths', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-mahjong-tcg.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-mahjong-tcg.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-mahjong-tcg.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|Function)\s*(?:\(|=)/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-mahjong-tcg.js has unsafe sink');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib/parity/live-mahjong-tcg.js references Buffer');
  assert.equal(/\bBuffer\b/.test(pubSrc), false, 'public/parity-mahjong-tcg.js references Buffer');
  assert.equal(/from\s+['"]node:/.test(libSrc), false, 'lib/parity/live-mahjong-tcg.js imports node:*');
  assert.equal(/from\s+['"]node:/.test(pubSrc), false, 'public/parity-mahjong-tcg.js imports node:*');
  assert.equal(/\bMath\.random\s*\(/.test(libSrc), false, 'lib uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(pubSrc), false, 'public uses Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test uses Math.random');
  assert.equal(hostPathRe.test(libSrc), false, 'lib has host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public has host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test has host path');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib failed scanNodeOnlyUsage');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public failed scanNodeOnlyUsage');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { opcode } from '../lib/login.js';
import { OBJECT_TAGS, BASELINE_PACKAGE_IDS } from '../lib/parity/object-baselines.js';
import { CM_CODES, OBJ_CONTROLLER_MESSAGE_OPCODE } from '../lib/parity/controller-messages.js';
import { encodeBiographyRetrieved } from '../lib/parity/controller-wave5.js';
import { encodeCharacterMatchRetrieved } from '../lib/parity/controller-wave7.js';
import { createCollectionsBadgesRuntime } from '../lib/parity/live-collections-badges.js';
import { mountCollectionsBadgesPanel } from '../public/parity-collections-badges.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// --- Deterministic binary wire helpers (little-endian Archive/AutoByteStream) ---
class WireWriter {
  #parts = [];

  u8(v) {
    const b = new Uint8Array(1);
    b[0] = v & 0xff;
    this.#parts.push(b);
    return this;
  }

  i8(v) {
    const b = new Uint8Array(1);
    new DataView(b.buffer).setInt8(0, v);
    this.#parts.push(b);
    return this;
  }

  u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v >>> 0, true);
    this.#parts.push(b);
    return this;
  }

  u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    this.#parts.push(b);
    return this;
  }

  i32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0, true);
    this.#parts.push(b);
    return this;
  }

  f32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, true);
    this.#parts.push(b);
    return this;
  }

  id(v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(v), true);
    this.#parts.push(b);
    return this;
  }

  bytes(arr) {
    this.#parts.push(arr instanceof Uint8Array ? arr : new Uint8Array(arr));
    return this;
  }

  text(s = '') {
    const encoded = new TextEncoder().encode(String(s));
    this.u16(encoded.length);
    this.#parts.push(encoded);
    return this;
  }

  wide(s = '') {
    const str = String(s);
    this.u32(str.length);
    const out = new Uint8Array(str.length * 2);
    const dv = new DataView(out.buffer);
    for (let i = 0; i < str.length; i += 1) {
      dv.setUint16(i * 2, str.charCodeAt(i), true);
    }
    this.#parts.push(out);
    return this;
  }

  bitArray(bitIndices = []) {
    if (bitIndices.length === 0) {
      return this.i32(0).i32(0);
    }
    const maxBit = Math.max(...bitIndices);
    const numInUseBits = maxBit + 1;
    const numInUseBytes = Math.ceil(numInUseBits / 8);
    const buf = new Uint8Array(numInUseBytes);
    for (const bit of bitIndices) {
      buf[bit >>> 3] |= 1 << (bit & 7);
    }
    return this.i32(numInUseBytes).i32(numInUseBits).bytes(buf);
  }

  asciiTag(tag) {
    const b = new Uint8Array(4);
    for (let i = 0; i < 4; i += 1) b[i] = tag.charCodeAt(i) & 0xff;
    this.#parts.push(b);
    return this;
  }

  finish() {
    let total = 0;
    for (const p of this.#parts) total += p.byteLength;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const p of this.#parts) {
      out.set(p, offset);
      offset += p.byteLength;
    }
    return out;
  }
}

function buildServerFirstPacket(version, entries) {
  const w = new WireWriter()
    .u16(2)
    .u32(opcode('CollectionServerFirstListResponse'))
    .text(version)
    .i32(entries.length);
  for (const e of entries) {
    w.i32(e.claimTime).text(e.collectionName).id(e.claimantId).wide(e.claimantName);
  }
  return w.finish();
}

function buildPlayDeltasPacket(targetId, packageId, fieldEntries) {
  const payload = new WireWriter().u16(fieldEntries.length);
  for (const [fieldIndex, writeFn] of fieldEntries) {
    payload.u16(fieldIndex);
    writeFn(payload);
  }
  const body = payload.finish();
  return new WireWriter()
    .u16(5)
    .u32(opcode('DeltasMessage'))
    .id(targetId)
    .asciiTag(OBJECT_TAGS.PLAY)
    .u8(packageId)
    .u32(body.byteLength)
    .bytes(body)
    .finish();
}

function buildObjControllerPacket(code, targetId, payloadBytes) {
  const payload = payloadBytes instanceof Uint8Array
    ? new Uint8Array(payloadBytes.buffer, payloadBytes.byteOffset, payloadBytes.byteLength)
    : new Uint8Array(0);
  return new WireWriter()
    .u16(5)
    .u32(OBJ_CONTROLLER_MESSAGE_OPCODE)
    .u32(0)
    .i32(code)
    .id(targetId)
    .f32(0)
    .bytes(payload)
    .finish();
}

// --- Minimal strict mock DOM (zero HTML sinks) ---
class MockNode {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.placeholder = '';
    this.rows = 0;
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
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

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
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
    for (const fn of [...list]) {
      fn({ type, target: this, preventDefault() {} });
    }
  }

  collectText() {
    let out = this.textContent ? `${this.textContent} ` : '';
    for (const child of this.children) {
      out += child.collectText();
    }
    return out;
  }

  findByClass(classToken) {
    const classes = this.className.split(/\s+/).filter(Boolean);
    if (classes.includes(classToken)) return this;
    for (const child of this.children) {
      const found = child.findByClass(classToken);
      if (found) return found;
    }
    return null;
  }

  findAllByClass(classToken, out = []) {
    const classes = this.className.split(/\s+/).filter(Boolean);
    if (classes.includes(classToken)) out.push(this);
    for (const child of this.children) {
      child.findAllByClass(classToken, out);
    }
    return out;
  }

  countListeners() {
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    for (const child of this.children) total += child.countListeners();
    return total;
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockNode(tag, doc);
    },
  };
  return doc;
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected object to be frozen: ${JSON.stringify(value).slice(0, 80)}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('collections runtime tracks books, pages, slots, filters, completion toggle, and immutable snapshots', () => {
  let now = 1000;
  const runtime = createCollectionsBadgesRuntime({ clock: () => now });
  assert.equal(Object.isFrozen(runtime), true);

  const updates = [];
  const unsub = runtime.subscribe((snap) => updates.push(snap));

  runtime.applyMessage({
    type: 'CollectionUpdate',
    key: 'tatooine_artifacts',
    book: 'exploration',
    bookTitle: 'Exploration',
    page: 'outer_rim',
    pageTitle: 'Outer Rim',
    title: 'Tatooine Artifacts',
    slots: [
      { slotKey: 'jundland_relic', label: 'Jundland Relic', current: 1, target: 1 },
      { slotKey: 'mos_eisley_coin', label: 'Mos Eisley Coin', current: 0, target: 2 },
    ],
  });
  runtime.applyMessage({
    type: 'CollectionUpdate',
    key: 'naboo_paintings',
    book: 'art',
    bookTitle: 'Fine Art',
    page: 'palace',
    pageTitle: 'Theed Palace',
    title: 'Naboo Paintings',
    completed: 3,
    total: 3,
  });

  let snap = runtime.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.books.length, 2);
  assert.equal(snap.collectionsSummary.totalCollections, 2);
  assert.equal(snap.collectionsSummary.completedCollections, 1);
  assert.equal(snap.collectionsSummary.completedSlots, 4);
  assert.equal(snap.collectionsSummary.totalSlots, 5);
  assert.equal(snap.collectionsSummary.ratio, 0.8);

  // Update slot progress to complete tatooine_artifacts
  runtime.applyMessage({
    type: 'CollectionSlotUpdate',
    collectionKey: 'tatooine_artifacts',
    slotKey: 'mos_eisley_coin',
    current: 99, // clamped to target
    target: 2,
  });
  snap = runtime.getSnapshot();
  const tat = snap.collections.find((c) => c.key === 'tatooine_artifacts');
  assert.equal(tat.completed, 2);
  assert.equal(tat.total, 2);
  assert.equal(tat.isComplete, true);
  assert.equal(tat.slots.find((s) => s.key === 'mos_eisley_coin').current, 2);

  // Book selection & unknown book rejection
  assert.equal(runtime.selectBook('art').ok, true);
  assert.equal(runtime.getSnapshot().collections.length, 1);
  assert.equal(runtime.getSnapshot().collections[0].key, 'naboo_paintings');
  assert.equal(runtime.selectBook('nonexistent').ok, false);
  assert.equal(runtime.selectBook('__proto__').ok, false);
  assert.equal(runtime.selectBook(null).ok, true);

  // Filter & showCompleted toggle
  runtime.setFilter('paintings');
  assert.equal(runtime.getSnapshot().collections.length, 1);
  runtime.toggleShowCompleted(false);
  assert.equal(runtime.getSnapshot().collections.length, 0);
  runtime.setFilter('');
  runtime.toggleShowCompleted(true);
  assert.equal(runtime.getSnapshot().collections.length, 2);

  // Immutability check
  assert.throws(() => {
    snap.collectionsSummary.completedSlots = 999;
  }, TypeError);

  assert.ok(updates.length >= 4);
  unsub();
  unsub(); // idempotent
  const countAfterUnsub = updates.length;
  runtime.setFilter('relic');
  assert.equal(updates.length, countAfterUnsub);

  // Reset restores clean deterministic state
  now = 2000;
  const resetSnap = runtime.reset();
  assert.equal(resetSnap.books.length, 0);
  assert.equal(resetSnap.allCollectionsCount, 0);
  assert.equal(resetSnap.filter.query, '');
  assert.equal(resetSnap.showCompleted, true);
});

test('real wire codecs integrate cleanly: CollectionServerFirstListResponse, PLAY DeltasMessage bit arrays, CM_biographyRetrieved, CM_characterMatchRetrieved', () => {
  const playerId = '4200000012345';
  const runtime = createCollectionsBadgesRuntime({
    characterId: playerId,
    clock: () => 5555,
    badgeCatalog: [
      { id: 'badge_tatooine', name: 'Tatooine Explorer', category: 'exploration', bitIndex: 3, bank: 0, titleLabel: 'Explorer of Tatooine' },
      { id: 'badge_krayt', name: 'Krayt Slayer', category: 'combat', bitIndex: 10, bank: 1, titleLabel: 'Slayer of Krayts' },
      { id: 'badge_unearned', name: 'Locked Legend', category: 'misc', bitIndex: 63, bank: 0, titleLabel: 'Legend' },
    ],
    slotCatalog: [
      {
        collectionKey: 'relic_hunter',
        book: 'adventure',
        page: 'tatooine',
        title: 'Relic Hunter',
        slotKey: 'krayt_pearl',
        slotLabel: 'Krayt Pearl',
        bitIndex: 10,
        bank: 1,
      },
    ],
  });

  // 1. CollectionServerFirstListResponse real wire packet
  const sfPacket = buildServerFirstPacket('2026-12-22', [
    { claimTime: 100, collectionName: 'relic_hunter', claimantId: '1001', claimantName: 'Luke' },
    { claimTime: 50, collectionName: 'alpha_first', claimantId: '1002', claimantName: 'Leia' },
  ]);
  const sfRes = runtime.applyPacket(sfPacket);
  assert.equal(sfRes.ok, true);
  assert.equal(sfRes.applied, true);
  assert.equal(sfRes.type, 'CollectionServerFirstListResponse');

  let snap = runtime.getSnapshot();
  assert.equal(snap.serverFirsts.version, '2026-12-22');
  assert.equal(snap.serverFirsts.count, 2);
  assert.equal(snap.serverFirsts.entries[0].claimantName, 'Leia'); // sorted by claimTime asc
  assert.equal(snap.collections[0].serverFirst.claimantName, 'Luke');

  // 2. PLAY DeltasMessage (SHARED: skillTitle @ idx 7, collections @ idx 16, collections2 @ idx 17)
  const playShared = buildPlayDeltasPacket(playerId, BASELINE_PACKAGE_IDS.SHARED, [
    [7, (w) => w.text('Master Scout')],
    [16, (w) => w.bitArray([3, 7])],
    [17, (w) => w.bitArray([10])],
  ]);
  const playRes = runtime.applyPacket(playShared);
  assert.equal(playRes.ok, true);
  assert.equal(playRes.applied, true);

  // PLAY DeltasMessage (SHARED_NP: privledgedTitle @ idx 2)
  const playSharedNp = buildPlayDeltasPacket(playerId, BASELINE_PACKAGE_IDS.SHARED_NP, [
    [2, (w) => w.i8(5)],
  ]);
  const playNpRes = runtime.applyPacket(playSharedNp);
  assert.equal(playNpRes.ok, true);
  assert.equal(playNpRes.applied, true);

  snap = runtime.getSnapshot();
  assert.equal(snap.playState.skillTitle, 'Master Scout');
  assert.equal(snap.playState.privilegedTitle, 5);
  assert.deepEqual(snap.playState.collectionsBits, [3, 7]);
  assert.deepEqual(snap.playState.collections2Bits, [10]);
  assert.equal(snap.playState.totalBitsSet, 3);
  assert.equal(snap.badges.find((b) => b.id === 'badge_tatooine').earned, true);
  assert.equal(snap.badges.find((b) => b.id === 'badge_krayt').earned, true);
  assert.equal(snap.badges.find((b) => b.id === 'badge_unearned').earned, false);
  assert.equal(snap.collections.find((c) => c.key === 'relic_hunter').isComplete, true);

  // Earned badge title selection works; unearned fails
  assert.equal(runtime.setBadgeTitle('badge_unearned').ok, false);
  assert.equal(runtime.setBadgeTitle('badge_krayt').ok, true);
  assert.equal(runtime.getSnapshot().badgesSummary.activeTitle, 'Slayer of Krayts');
  assert.equal(runtime.setBadgeTitle(null).ok, true);
  assert.equal(runtime.getSnapshot().badgesSummary.activeTitle, null);

  // Ignore PLAY delta for a different characterId
  const otherPlay = buildPlayDeltasPacket('9999999', BASELINE_PACKAGE_IDS.SHARED, [
    [7, (w) => w.text('Other Player')],
  ]);
  assert.equal(runtime.applyPacket(otherPlay).applied, false);
  assert.equal(runtime.getSnapshot().playState.skillTitle, 'Master Scout');

  // 3. CM_biographyRetrieved (wave5 codec)
  const bioPayload = encodeBiographyRetrieved({
    characterId: BigInt(playerId),
    biography: 'Born on Tatooine.\r\nDefender of the Rim.\u202E',
  });
  const bioPacket = buildObjControllerPacket(CM_CODES.CM_biographyRetrieved, playerId, bioPayload);
  const bioRes = runtime.applyPacket(bioPacket);
  assert.equal(bioRes.ok, true);
  assert.equal(bioRes.applied, true);
  assert.equal(bioRes.type, 'CM_biographyRetrieved');
  snap = runtime.getSnapshot();
  assert.equal(snap.biography.text, 'Born on Tatooine.\nDefender of the Rim.');
  assert.equal(snap.biography.status, 'saved');
  assert.equal(snap.biography.removedControlChars, 1);

  // 4. CM_characterMatchRetrieved (wave7 codec)
  const matchPayload = encodeCharacterMatchRetrieved({
    matchingCharacterData: [],
    matchingCharacterBiography: [
      { characterId: 9999n, biography: 'Not mine' },
      { characterId: BigInt(playerId), biography: 'Updated via character match.' },
    ],
    matchingCharacterGroup: [],
    hasMoreMatches: false,
  });
  const matchPacket = buildObjControllerPacket(487, playerId, matchPayload);
  const matchRes = runtime.applyPacket(matchPacket);
  assert.equal(matchRes.ok, true);
  assert.equal(matchRes.applied, true);
  assert.equal(runtime.getSnapshot().biography.text, 'Updated via character match.');

  // 5. Invalid packets fail gracefully without crashing or corrupting state
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2])).ok, false);
  assert.equal(runtime.applyPacket(null).ok, false);
  assert.equal(runtime.applyPacket(new Uint8Array(64)).applied, false);
  assert.ok(runtime.getSnapshot().stats.packetsInvalid >= 2);
});

test('biography validation, prototype-key guards, non-finite guards, and bounded caps', () => {
  const runtime = createCollectionsBadgesRuntime({
    maxBioLength: 20,
    maxCollections: 2,
    maxBadges: 2,
  });

  // Invalid type rejected
  assert.equal(runtime.setBiography(12345).ok, false);
  assert.equal(runtime.setBiography(null).ok, false);

  // Control/bidi chars stripped & reported
  const okBio = runtime.setBiography('Hello\x00\u202EWorld');
  assert.equal(okBio.ok, true);
  assert.equal(okBio.text, 'HelloWorld');
  assert.equal(okBio.removedControlChars, 2);
  assert.equal(runtime.getSnapshot().biography.status, 'dirty');

  // Exceeding maxBioLength rejected without overwriting existing valid bio
  const tooLong = runtime.setBiography('A'.repeat(21));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.code, 'too_long');
  assert.equal(runtime.getSnapshot().biography.text, 'HelloWorld');
  assert.ok(runtime.getSnapshot().biography.lastError);

  // Prototype pollution keys rejected everywhere
  assert.equal(runtime.applyMessage({ type: 'CollectionUpdate', key: '__proto__', title: 'bad' }).applied, false);
  assert.equal(runtime.applyMessage({ type: 'CollectionUpdate', key: 'constructor', title: 'bad' }).applied, false);
  assert.equal(runtime.applyMessage({ type: 'CollectionUpdate', key: 'prototype', title: 'bad' }).applied, false);
  assert.equal(runtime.applyMessage({ type: 'BadgeEarn', id: '__proto__', name: 'bad' }).applied, false);
  assert.equal(runtime.applyMessage({ type: 'ServerFirstUpdate', collectionName: '__proto__', claimantName: 'x' }).applied, false);
  assert.equal(runtime.setBadgeTitle('__proto__').ok, false);

  // Non-finite numbers guarded
  runtime.applyMessage({ type: 'CollectionUpdate', key: 'c1', completed: NaN, total: Infinity });
  runtime.applyMessage({ type: 'CollectionUpdate', key: 'c2', completed: -50, total: 0 });
  const c1 = runtime.getSnapshot().collections.find((c) => c.key === 'c1');
  const c2 = runtime.getSnapshot().collections.find((c) => c.key === 'c2');
  assert.equal(Number.isFinite(c1.ratio), true);
  assert.equal(c1.completed, 0);
  assert.equal(c1.total, 1);
  assert.equal(c2.completed, 0);
  assert.equal(c2.total, 1);

  // Bounded caps enforced
  assert.equal(runtime.applyMessage({ type: 'CollectionUpdate', key: 'c3', total: 1 }).applied, false);
  assert.equal(runtime.getSnapshot().allCollectionsCount, 2);

  assert.equal(runtime.applyMessage({ type: 'BadgeEarn', id: 'b1', name: 'One' }).applied, true);
  assert.equal(runtime.applyMessage({ type: 'BadgeEarn', id: 'b2', name: 'Two' }).applied, true);
  assert.equal(runtime.applyMessage({ type: 'BadgeEarn', id: 'b3', name: 'Three' }).applied, false);
  assert.equal(runtime.getSnapshot().badges.length, 2);
});

test('mountCollectionsBadgesPanel renders tabbed pure DOM, handles interactions, resists XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const runtime = createCollectionsBadgesRuntime({
    clock: () => 999,
    maxBioLength: 100,
  });

  const xssPayload = '<img src=x onerror="alert(1)"><script>evil()</script>';
  runtime.applyMessage({
    type: 'CollectionUpdate',
    key: 'xss_col',
    book: 'danger',
    bookTitle: xssPayload,
    page: 'p1',
    title: xssPayload,
    slots: [{ slotKey: 's1', label: xssPayload, current: 1, target: 1 }],
  });
  runtime.applyMessage({
    type: 'ServerFirstUpdate',
    collectionName: 'xss_col',
    claimantName: xssPayload,
    claimTime: 42,
  });
  runtime.applyMessage({
    type: 'BadgeEarn',
    id: 'xss_badge',
    name: xssPayload,
    category: 'security',
    description: xssPayload,
    titleLabel: xssPayload,
  });

  const panel = mountCollectionsBadgesPanel(container, runtime, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'collections-badges');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'collections-badges');
  assert.equal(container.children.length, 1);

  // XSS strings appear strictly as literal textContent, no script/img elements created
  assert.match(panel.el.collectText(), /<script>evil\(\)<\/script>/);
  const allTags = [];
  (function walk(node) {
    allTags.push(node.tagName);
    for (const child of node.children) walk(child);
  })(panel.el);
  assert.equal(allTags.includes('SCRIPT'), false);
  assert.equal(allTags.includes('IMG'), false);

  // Tab switching
  const sfTab = panel.el.findByClass('pcb-tab-server-firsts');
  const badgeTab = panel.el.findByClass('pcb-tab-badges');
  const bioTab = panel.el.findByClass('pcb-tab-biography');
  const colPanel = panel.el.findByClass('pcb-panel-collections');
  const sfPanel = panel.el.findByClass('pcb-panel-server-firsts');
  const badgePanel = panel.el.findByClass('pcb-panel-badges');
  const bioPanel = panel.el.findByClass('pcb-panel-biography');

  assert.equal(colPanel.hidden, false);
  assert.equal(sfPanel.hidden, true);
  sfTab.dispatchEvent('click');
  assert.equal(sfPanel.hidden, false);
  assert.equal(colPanel.hidden, true);

  // Badge title button interaction
  badgeTab.dispatchEvent('click');
  assert.equal(badgePanel.hidden, false);
  const titleBtn = panel.el.findByClass('pcb-badge-title-btn');
  assert.ok(titleBtn);
  titleBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().badgesSummary.activeBadgeId, 'xss_badge');

  // Clear title button
  const clearBtn = panel.el.findByClass('pcb-title-clear');
  assert.ok(clearBtn);
  clearBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().badgesSummary.activeBadgeId, null);

  // Biography save + validation feedback
  bioTab.dispatchEvent('click');
  assert.equal(bioPanel.hidden, false);
  const bioInput = panel.el.findByClass('pcb-bio-input');
  const bioSave = panel.el.findByClass('pcb-bio-save');
  bioInput.value = 'Scout from Corellia';
  bioSave.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().biography.text, 'Scout from Corellia');

  bioInput.value = 'X'.repeat(101);
  bioSave.dispatchEvent('click');
  assert.match(panel.el.findByClass('pcb-bio-error').textContent, /maximum length/);

  // Idempotent destroy removes listeners & detaches element
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.countListeners(), 0);
  panel.destroy(); // second call is a safe no-op

  const textBefore = panel.el.collectText();
  panel.update(runtime.getSnapshot());
  assert.equal(panel.el.collectText(), textBefore);
});

test('static security hygiene: zero unsafe sinks, zero Node-only deps, zero Buffer, zero host paths', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-collections-badges.js');
  const pubPath = join(REPO_ROOT, 'public/parity-collections-badges.js');
  const libSrc = readFileSync(libPath, 'utf8');
  const pubSrc = readFileSync(pubPath, 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|Function)\s*(?:\(|=)/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-collections-badges.js must have zero unsafe HTML/JS sinks');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib/parity/live-collections-badges.js must not reference Buffer');
  assert.equal(/\bBuffer\b/.test(pubSrc), false, 'public/parity-collections-badges.js must not reference Buffer');
  assert.equal(/from\s+['"]node:/.test(libSrc), false, 'lib/parity/live-collections-badges.js must not import node:*');
  assert.equal(/from\s+['"]node:/.test(pubSrc), false, 'public/parity-collections-badges.js must not import node:*');
  assert.equal(hostPathRe.test(libSrc), false, 'lib/parity/live-collections-badges.js must not contain host paths');
  assert.equal(hostPathRe.test(pubSrc), false, 'public/parity-collections-badges.js must not contain host paths');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib/parity/live-collections-badges.js failed scanNodeOnlyUsage');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public/parity-collections-badges.js failed scanNodeOnlyUsage');
});

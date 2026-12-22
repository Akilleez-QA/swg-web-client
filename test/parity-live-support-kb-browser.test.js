import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { opcode } from '../lib/login.js';
import { getParityWireOwner, parseParityMessage } from '../lib/parity/index.js';
import {
  GROUP_QUEST_MESSAGE_NAMES,
  parseRequestCategoriesMessage,
  parseCreateTicketMessage,
  parseCancelTicketMessage,
  parseAppendCommentMessage,
  parseGetTicketsMessage,
  parseGetCommentsMessage,
  parseNewTicketActivityMessage,
  parseSearchKnowledgeBaseMessage,
  parseGetArticleMessage,
} from '../lib/parity/group-quest-messages.js';
import { parseHeartBeat } from '../lib/parity/client-misc-messages.js';
import {
  SUPPORT_KB_LIMITS,
  SUPPORT_KB_MESSAGE_NAMES,
  createSupportKbBrowserRuntime,
} from '../lib/parity/live-support-kb-browser.js';
import { mountSupportKbBrowserPanel } from '../public/parity-support-kb-browser.js';

// --- Deterministic binary LE packet writer matching GameNetworkMessage framing ---
class WireWriter {
  #parts = [];

  u8(v) {
    const b = new Uint8Array(1);
    b[0] = v & 0xff;
    this.#parts.push(b);
    return this;
  }

  bool(v) {
    return this.u8(v ? 1 : 0);
  }

  u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v >>> 0, true);
    this.#parts.push(b);
    return this;
  }

  i16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setInt16(0, v, true);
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

  id(v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(v), true);
    this.#parts.push(b);
    return this;
  }

  text(s = '') {
    const raw = new TextEncoder().encode(String(s));
    this.u16(raw.length);
    this.#parts.push(raw);
    return this;
  }

  wide(s = '') {
    const str = String(s);
    this.u32(str.length);
    if (str.length > 0) {
      const b = new Uint8Array(str.length * 2);
      const dv = new DataView(b.buffer);
      for (let i = 0; i < str.length; i += 1) {
        dv.setUint16(i * 2, str.charCodeAt(i), true);
      }
      this.#parts.push(b);
    }
    return this;
  }

  build() {
    let total = 0;
    for (let i = 0; i < this.#parts.length; i += 1) total += this.#parts[i].length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < this.#parts.length; i += 1) {
      out.set(this.#parts[i], offset);
      offset += this.#parts[i].length;
    }
    return out;
  }
}

function wireMessage(name, memberCount, writeBody) {
  const w = new WireWriter().u16(memberCount).u32(opcode(name));
  if (writeBody) writeBody(w);
  return w.build();
}

function writeCategory(w, cat) {
  w.wide(cat.categoryName)
    .i32(cat.categoryId)
    .i32(cat.subCategories.length);
  for (const sub of cat.subCategories) {
    writeCategory(w, sub);
  }
  w.bool(cat.isBugType).bool(cat.isServiceType);
}

function encodeCategoriesResponse(result, categories) {
  return wireMessage('RequestCategoriesResponseMessage', 3, (w) => {
    w.i32(result).u32(categories.length);
    for (const cat of categories) writeCategory(w, cat);
  });
}

function encodeCreateTicketResponse(result, ticketId) {
  return wireMessage('CreateTicketResponseMessage', 3, (w) => {
    w.i32(result).u32(ticketId);
  });
}

function encodeCancelTicketResponse(result, ticketId) {
  return wireMessage('CancelTicketResponseMessage', 3, (w) => {
    w.i32(result).u32(ticketId);
  });
}

function encodeAppendCommentResponse(result, ticketId) {
  return wireMessage('AppendCommentResponseMessage', 3, (w) => {
    w.i32(result).u32(ticketId);
  });
}

function encodeGetTicketsResponse(result, totalNumTickets, tickets) {
  return wireMessage('GetTicketsResponseMessage', 4, (w) => {
    w.i32(result).u32(totalNumTickets).u32(tickets.length);
    for (const t of tickets) {
      w.u32(t.categoryId)
        .u32(t.subCategoryId)
        .text(t.characterName)
        .wide(t.details)
        .text(t.language)
        .u32(t.ticketId)
        .id(t.modifiedDate)
        .bool(t.read)
        .bool(t.closed);
    }
  });
}

function encodeGetCommentsResponse(result, comments) {
  return wireMessage('GetCommentsResponseMessage', 3, (w) => {
    w.i32(result).u32(comments.length);
    for (const c of comments) {
      w.u32(c.ticketId)
        .u32(c.commentId)
        .bool(c.fromCsr)
        .wide(c.comment)
        .text(c.commentorName);
    }
  });
}

function encodeNewTicketActivityResponse(newActivity, ticketCount) {
  return wireMessage('NewTicketActivityResponseMessage', 3, (w) => {
    w.bool(newActivity).u32(ticketCount);
  });
}

function encodeSearchKbResponse(result, searchResults) {
  return wireMessage('SearchKnowledgeBaseResponseMessage', 3, (w) => {
    w.i32(result).u32(searchResults.length);
    for (const entry of searchResults) {
      w.wide(entry.title).text(entry.id).i16(entry.matchPercent);
    }
  });
}

function encodeGetArticleResponse(result, article) {
  return wireMessage('GetArticleResponseMessage', 3, (w) => {
    w.i32(result).wide(article);
  });
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected object to be frozen: ${JSON.stringify(Object.keys(value))}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

// --- Minimal deterministic mock DOM (zero innerHTML/outerHTML support) ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.value = '';
    this.checked = false;
    this.hidden = false;
    this.disabled = false;
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this._textContent = '';
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this._textContent = val === null || val === undefined ? '' : String(val);
    this.children = [];
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  appendChild(child) {
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    }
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

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._textContent = '';
    for (const n of nodes) this.appendChild(n);
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    const set = this.listeners.get(type);
    if (set) set.delete(fn);
  }

  dispatchEvent(type, extra = {}) {
    const event = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...extra,
    };
    const set = this.listeners.get(type);
    if (set) {
      for (const fn of [...set]) fn(event);
    }
    return event;
  }

  countListeners() {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    for (const child of this.children) total += child.countListeners();
    return total;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  findOne(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

test('wires all 18 group-quest CS messages and HeartBeat to canonical parity index owners', () => {
  assert.equal(GROUP_QUEST_MESSAGE_NAMES.length, 18);
  assert.equal(SUPPORT_KB_MESSAGE_NAMES.length, 19);
  for (const name of GROUP_QUEST_MESSAGE_NAMES) {
    assert.equal(getParityWireOwner(name), 'group-quest-messages', `Owner mismatch for ${name}`);
    assert.ok(SUPPORT_KB_MESSAGE_NAMES.includes(name));
  }
  assert.equal(getParityWireOwner('HeartBeat'), 'client-misc-messages');
  assert.ok(SUPPORT_KB_MESSAGE_NAMES.includes('HeartBeat'));
});

test('runtime initial snapshot is deep-frozen and all required methods exist', () => {
  const rt = createSupportKbBrowserRuntime({ characterName: 'Obiwan', language: 'en', stationId: 42 });
  assert.equal(Object.isFrozen(rt), true);
  for (const method of [
    'applyPacket',
    'applyMessage',
    'selectTicket',
    'selectCategory',
    'selectArticle',
    'setSearchFilter',
    'buildCreateTicket',
    'buildAddComment',
    'buildCancelTicket',
    'buildSearchKb',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[method], 'function', `Missing method: ${method}`);
  }
  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.csrStatus, 'offline');
  assert.equal(snap.allTicketsCount, 0);
  assert.equal(snap.openCount, 0);
  assert.equal(snap.unreadCount, 0);
  assert.equal(snap.heartbeat.count, 0);
  assert.equal(snap.selectedTicketId, null);
  assert.equal(snap.selectedCategoryId, null);
  assert.equal(snap.selectedArticleId, null);
});

test('round-trips every CS and HeartBeat wire encoder through parseParityMessage and specific decoders', () => {
  const rt = createSupportKbBrowserRuntime({ characterName: 'Luke', language: 'en', stationId: 777 });

  const reqCat = rt.buildRequestCategories('fr');
  assert.ok(reqCat instanceof Uint8Array);
  assert.deepEqual(parseRequestCategoriesMessage(reqCat), { type: 'RequestCategoriesMessage', language: 'fr' });
  assert.deepEqual(parseParityMessage(reqCat), { type: 'RequestCategoriesMessage', language: 'fr' });

  const createPkt = rt.buildCreateTicket({
    category: 10,
    subCategory: 101,
    details: 'Stuck in Mos Eisley cantina',
    hiddenDetails: 'loc=3528,5,-4804',
    harassingPlayerName: '',
    isBug: true,
  });
  assert.ok(createPkt instanceof Uint8Array);
  assert.deepEqual(parseCreateTicketMessage(createPkt), {
    type: 'CreateTicketMessage',
    characterName: 'Luke',
    category: 10,
    subCategory: 101,
    details: 'Stuck in Mos Eisley cantina',
    hiddenDetails: 'loc=3528,5,-4804',
    harassingPlayerName: '',
    language: 'en',
    stationId: 777,
    isBug: true,
  });
  assert.equal(parseParityMessage(createPkt).type, 'CreateTicketMessage');

  const commentPkt = rt.buildAddComment(5001, 'Still stuck near the bar.');
  assert.deepEqual(parseAppendCommentMessage(commentPkt), {
    type: 'AppendCommentMessage',
    ticketId: 5001,
    characterName: 'Luke',
    comment: 'Still stuck near the bar.',
    stationId: 777,
  });
  assert.equal(parseParityMessage(commentPkt).type, 'AppendCommentMessage');

  const cancelPkt = rt.buildCancelTicket(5001, 'Unstuck myself');
  assert.deepEqual(parseCancelTicketMessage(cancelPkt), {
    type: 'CancelTicketMessage',
    ticketId: 5001,
    comment: 'Unstuck myself',
    stationId: 777,
  });
  assert.equal(parseParityMessage(cancelPkt).type, 'CancelTicketMessage');

  const getTicketsPkt = rt.buildGetTickets({ start: 0, count: 25 });
  assert.deepEqual(parseGetTicketsMessage(getTicketsPkt), {
    type: 'GetTicketsMessage',
    start: 0,
    count: 25,
    stationId: 777,
  });
  assert.equal(parseParityMessage(getTicketsPkt).type, 'GetTicketsMessage');

  const getCommentsPkt = rt.buildGetComments(5001);
  assert.deepEqual(parseGetCommentsMessage(getCommentsPkt), {
    type: 'GetCommentsMessage',
    ticketId: 5001,
  });
  assert.equal(parseParityMessage(getCommentsPkt).type, 'GetCommentsMessage');

  const activityPkt = rt.buildNewTicketActivity();
  assert.deepEqual(parseNewTicketActivityMessage(activityPkt), {
    type: 'NewTicketActivityMessage',
    stationId: 777,
  });
  assert.equal(parseParityMessage(activityPkt).type, 'NewTicketActivityMessage');

  const searchPkt = rt.buildSearchKb('harvester power', 'de');
  assert.deepEqual(parseSearchKnowledgeBaseMessage(searchPkt), {
    type: 'SearchKnowledgeBaseMessage',
    searchString: 'harvester power',
    language: 'de',
  });
  assert.equal(parseParityMessage(searchPkt).type, 'SearchKnowledgeBaseMessage');

  const articlePkt = rt.buildGetArticle('kb-harv-1', 'en');
  assert.deepEqual(parseGetArticleMessage(articlePkt), {
    type: 'GetArticleMessage',
    id: 'kb-harv-1',
    language: 'en',
  });
  assert.equal(parseParityMessage(articlePkt).type, 'GetArticleMessage');

  const hbPkt = rt.buildHeartBeat();
  assert.ok(hbPkt instanceof Uint8Array);
  assert.deepEqual(parseHeartBeat(hbPkt), { type: 'HeartBeat' });
  assert.deepEqual(parseParityMessage(hbPkt), { type: 'HeartBeat' });
});

test('full wire ticket lifecycle, categories, comments, KB search/read, heartbeat, activity, and reset', () => {
  let tick = 1000;
  const rt = createSupportKbBrowserRuntime({
    characterName: 'Leia',
    language: 'en',
    stationId: 123,
    now: () => {
      tick += 50;
      return tick;
    },
  });
  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap));

  // 1. HeartBeat sets CSR online deterministically
  assert.equal(rt.applyPacket(rt.buildHeartBeat()), true);
  assert.equal(rt.getSnapshot().csrStatus, 'online');
  assert.equal(rt.getSnapshot().heartbeat.count, 1);
  assert.equal(rt.getSnapshot().heartbeat.lastAt, 1050);

  // 2. Categories response
  const catPkt = encodeCategoriesResponse(0, [
    {
      categoryId: 1,
      categoryName: 'Gameplay',
      isBugType: false,
      isServiceType: true,
      subCategories: [
        { categoryId: 11, categoryName: 'Stuck Character', isBugType: true, isServiceType: true, subCategories: [] },
        { categoryId: 12, categoryName: 'Loot Issue', isBugType: false, isServiceType: true, subCategories: [] },
      ],
    },
    {
      categoryId: 2,
      categoryName: 'Harassment',
      isBugType: false,
      isServiceType: true,
      subCategories: [],
    },
  ]);
  assert.equal(rt.applyPacket(catPkt), true);
  assert.equal(rt.getSnapshot().flatCategories.length, 4);
  assert.equal(rt.selectCategory(11), true);
  assert.equal(rt.getSnapshot().selectedCategory.categoryName, 'Stuck Character');

  // 3. Create ticket request + response
  const createReq = rt.buildCreateTicket({ category: 1, subCategory: 11, details: 'Trapped under ramp', isBug: true });
  assert.equal(rt.getSnapshot().pending.creates.length, 1);
  assert.equal(parseCreateTicketMessage(createReq).category, 1);
  assert.equal(rt.applyPacket(encodeCreateTicketResponse(0, 9001)), true);
  assert.equal(rt.getSnapshot().pending.creates.length, 0);
  assert.equal(rt.getSnapshot().lastResponses.create.ticketId, 9001);

  // 4. GetTickets response with two tickets (newest first)
  assert.equal(rt.applyPacket(encodeGetTicketsResponse(0, 2, [
    {
      categoryId: 1,
      subCategoryId: 11,
      characterName: 'Leia',
      details: 'Trapped under ramp',
      language: 'en',
      ticketId: 9001,
      modifiedDate: 2000n,
      read: false,
      closed: false,
    },
    {
      categoryId: 2,
      subCategoryId: 0,
      characterName: 'Leia',
      details: 'Spam in spatial',
      language: 'en',
      ticketId: 9002,
      modifiedDate: 1500n,
      read: true,
      closed: true,
    },
  ])), true);

  let snap = rt.getSnapshot();
  assert.equal(snap.totalNumTickets, 2);
  assert.equal(snap.allTicketsCount, 2);
  assert.equal(snap.openCount, 1);
  assert.equal(snap.unreadCount, 1);
  assert.equal(snap.tickets[0].ticketId, 9001);
  assert.equal(snap.tickets[0].subCategoryName, 'Stuck Character');

  // 5. Filtering
  rt.setSearchFilter({ status: 'open', unreadOnly: true, query: 'ramp' });
  assert.equal(rt.getSnapshot().tickets.length, 1);
  assert.equal(rt.getSnapshot().tickets[0].ticketId, 9001);
  rt.setSearchFilter({ status: 'all', unreadOnly: false, query: '', bugOnly: true });
  assert.equal(rt.getSnapshot().tickets.length, 1);
  rt.setSearchFilter({ bugOnly: false, categoryId: 2 });
  assert.equal(rt.getSnapshot().tickets[0].ticketId, 9002);
  rt.setSearchFilter({ categoryId: null });
  assert.equal(rt.getSnapshot().tickets.length, 2);

  // 6. Select ticket + comments + append comment response
  assert.equal(rt.selectTicket(9001), true);
  assert.equal(rt.applyPacket(encodeGetCommentsResponse(0, [
    { ticketId: 9001, commentId: 2, fromCsr: true, comment: 'Moved you to starport.', commentorName: 'CSR_Tarkin' },
    { ticketId: 9001, commentId: 1, fromCsr: false, comment: 'Help please!', commentorName: 'Leia' },
  ])), true);
  snap = rt.getSnapshot();
  assert.equal(snap.selectedComments.length, 2);
  assert.equal(snap.selectedComments[0].commentId, 1);
  assert.equal(snap.selectedComments[1].fromCsr, true);

  rt.buildAddComment(9001, 'Thanks!');
  assert.equal(rt.getSnapshot().pending.comments.length, 1);
  assert.equal(rt.applyPacket(encodeAppendCommentResponse(0, 9001)), true);
  assert.equal(rt.getSnapshot().pending.comments.length, 0);

  // 7. Cancel ticket closes it
  rt.buildCancelTicket(9001, 'All good');
  assert.equal(rt.getSnapshot().pending.cancels.length, 1);
  assert.equal(rt.applyPacket(encodeCancelTicketResponse(0, 9001)), true);
  snap = rt.getSnapshot();
  assert.equal(snap.pending.cancels.length, 0);
  assert.equal(snap.selectedTicket.closed, true);
  assert.equal(snap.selectedTicket.status, 'closed');
  assert.equal(snap.openCount, 0);

  // 8. Activity badge
  assert.equal(rt.applyPacket(encodeNewTicketActivityResponse(true, 1)), true);
  assert.deepEqual(rt.getSnapshot().activity, { newActivity: true, ticketCount: 1 });

  // 9. KB search + article fetch
  rt.buildSearchKb('starport');
  assert.equal(rt.applyPacket(encodeSearchKbResponse(0, [
    { title: 'Travel Basics', id: 'kb-2', matchPercent: 75 },
    { title: 'Getting Unstuck', id: 'kb-1', matchPercent: 95 },
    { title: 'Alpha Guide', id: 'kb-3', matchPercent: 95 },
  ])), true);
  snap = rt.getSnapshot();
  assert.deepEqual(snap.searchResults.map((r) => r.id), ['kb-3', 'kb-1', 'kb-2']);

  rt.buildGetArticle('kb-1');
  assert.equal(rt.applyPacket(encodeGetArticleResponse(0, 'Use /unstuck or open a CSR ticket.')), true);
  snap = rt.getSnapshot();
  assert.equal(snap.selectedArticle.id, 'kb-1');
  assert.equal(snap.selectedArticle.title, 'Getting Unstuck');
  assert.equal(snap.selectedArticle.body, 'Use /unstuck or open a CSR ticket.');
  assert.equal(snap.articlesCount, 1);
  assertDeepFrozen(snap);

  // 10. Unsubscribe is idempotent & reset clears everything
  assert.ok(events.length >= 10);
  const countBeforeUnsub = events.length;
  unsub();
  unsub();
  rt.reset();
  assert.equal(events.length, countBeforeUnsub);
  snap = rt.getSnapshot();
  assert.equal(snap.csrStatus, 'offline');
  assert.equal(snap.allTicketsCount, 0);
  assert.equal(snap.categories.length, 0);
  assert.equal(snap.searchResults.length, 0);
  assert.equal(snap.selectedArticle, null);
  assert.equal(snap.heartbeat.count, 0);
});

test('guards against prototype keys, non-finite numbers, malformed packets, sparse arrays, and bounded caps', () => {
  const rt = createSupportKbBrowserRuntime({
    characterName: 'Han',
    maxArticles: 2,
    maxSearchResults: 2,
    maxPendingRequests: 2,
  });

  // Prototype-key guards
  const protoMsg = Object.create(null);
  Object.defineProperty(protoMsg, '__proto__', { value: { polluted: true }, enumerable: true });
  protoMsg.type = 'HeartBeat';
  assert.equal(rt.applyMessage(protoMsg), false);
  assert.equal(rt.selectArticle('__proto__'), false);
  assert.equal(rt.selectArticle('constructor'), false);
  assert.equal(rt.selectArticle('prototype'), false);
  assert.throws(() => rt.setSearchFilter(JSON.parse('{"__proto__":{"polluted":true}}')), TypeError);
  assert.throws(() => rt.buildCreateTicket({ characterName: '__proto__', category: 1 }), RangeError);
  assert.equal(({}).polluted, undefined);

  // Non-finite & out-of-range guards
  assert.equal(rt.selectTicket(NaN), false);
  assert.equal(rt.selectTicket(Infinity), false);
  assert.equal(rt.selectTicket(-1), false);
  assert.equal(rt.selectCategory(NaN), false);
  assert.equal(rt.selectCategory(Infinity), false);
  assert.throws(() => rt.buildCreateTicket({ category: NaN }), RangeError);
  assert.throws(() => rt.buildCreateTicket({ category: 1, subCategory: Infinity }), RangeError);
  assert.throws(() => rt.buildCreateTicket({ category: 1, details: 123 }), TypeError);
  assert.throws(() => rt.buildAddComment(NaN, 'hi'), RangeError);
  assert.throws(() => rt.buildAddComment(1, '   '), RangeError);
  assert.throws(() => rt.buildCancelTicket(-5), RangeError);
  assert.throws(() => rt.buildGetComments(1.5), RangeError);
  assert.throws(() => rt.buildGetTickets({ start: NaN }), RangeError);
  assert.throws(() => rt.buildNewTicketActivity(-1), RangeError);
  assert.throws(() => rt.buildGetArticle('__proto__'), RangeError);

  // Sparse array & invalid field guards in applyMessage
  const sparse = new Array(2);
  sparse[1] = { title: 'x', id: 'kb-x', matchPercent: 50 };
  assert.equal(rt.applyMessage({ type: 'SearchKnowledgeBaseResponseMessage', result: 0, searchResults: sparse }), false);
  assert.equal(rt.applyMessage({
    type: 'SearchKnowledgeBaseResponseMessage',
    result: 0,
    searchResults: [{ title: 'bad', id: 'kb-bad', matchPercent: NaN }],
  }), false);
  assert.equal(rt.applyMessage({ type: 'UnknownRandomMessage' }), false);

  // Malformed / unknown packets
  assert.equal(rt.applyPacket(new Uint8Array(2)), false);
  assert.equal(rt.applyPacket('not-bytes'), false);
  const truncatedCat = encodeCategoriesResponse(0, []).slice(0, 7);
  assert.equal(rt.applyPacket(truncatedCat), false);
  const unknownPkt = new WireWriter().u16(1).u32(0xdeadbeef).build();
  assert.equal(rt.applyPacket(unknownPkt), false);
  assert.ok(rt.getSnapshot().stats.packetsIgnored >= 1);
  assert.ok(rt.getSnapshot().stats.packetsInvalid >= 3);

  // Bounded caps: articles evicted FIFO/LRU at maxArticles=2
  for (const id of ['a1', 'a2', 'a3']) {
    rt.selectArticle(id);
    assert.equal(rt.applyMessage({ type: 'GetArticleResponseMessage', result: 0, article: `Body ${id}` }), true);
  }
  assert.equal(rt.getSnapshot().articlesCount, 2);
  assert.equal(rt.selectArticle('a1'), true);
  assert.equal(rt.getSnapshot().selectedArticle, null);
  assert.equal(rt.selectArticle('a3'), true);
  assert.equal(rt.getSnapshot().selectedArticle.body, 'Body a3');

  // Bounded pending creates at maxPendingRequests=2
  rt.buildCreateTicket({ category: 1, details: 'd1' });
  rt.buildCreateTicket({ category: 1, details: 'd2' });
  rt.buildCreateTicket({ category: 1, details: 'd3' });
  assert.equal(rt.getSnapshot().pending.creates.length, 2);
  assert.equal(rt.getSnapshot().pending.creates[0].details, 'd2');

  // Bounded search results at maxSearchResults=2
  assert.equal(rt.applyMessage({
    type: 'SearchKnowledgeBaseResponseMessage',
    result: 0,
    searchResults: [
      { id: 'r1', title: 'One', matchPercent: 90 },
      { id: 'r2', title: 'Two', matchPercent: 80 },
      { id: 'r3', title: 'Three', matchPercent: 70 },
    ],
  }), true);
  assert.equal(rt.getSnapshot().searchResults.length, 2);
  assert.ok(SUPPORT_KB_LIMITS.maxTickets > 0);
});

test('mountSupportKbBrowserPanel renders tabs, handles interactions, enforces XSS safety, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const sentPackets = [];

  const rt = createSupportKbBrowserRuntime({ characterName: 'Chewie', language: 'en', stationId: 99 });
  const panel = mountSupportKbBrowserPanel(container, rt, {
    document: doc,
    characterName: 'Chewie',
    onSendPacket: (pkt) => sentPackets.push(pkt),
  });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'support-kb-browser');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'support-kb-browser');
  assert.equal(container.children.length, 1);

  // Feed XSS payloads across every user/server string field
  const xss = '<img src=x onerror=alert(1)><script>evil()</script>';
  rt.applyPacket(rt.buildHeartBeat());
  rt.applyPacket(encodeCategoriesResponse(0, [
    {
      categoryId: 10,
      categoryName: `Bug ${xss}`,
      isBugType: true,
      isServiceType: false,
      subCategories: [
        { categoryId: 101, categoryName: `Sub ${xss}`, isBugType: true, isServiceType: false, subCategories: [] },
      ],
    },
  ]));
  rt.applyPacket(encodeGetTicketsResponse(0, 1, [
    {
      categoryId: 10,
      subCategoryId: 101,
      characterName: xss,
      details: `Help ${xss}`,
      language: 'en',
      ticketId: 404,
      modifiedDate: 5000n,
      read: false,
      closed: false,
    },
  ]));
  rt.applyPacket(encodeGetCommentsResponse(0, [
    { ticketId: 404, commentId: 1, fromCsr: true, comment: `Reply ${xss}`, commentorName: `CSR ${xss}` },
  ]));
  rt.applyPacket(encodeSearchKbResponse(0, [
    { id: 'kb-xss', title: `Title ${xss}`, matchPercent: 88 },
  ]));
  rt.selectArticle('kb-xss');
  rt.applyPacket(encodeGetArticleResponse(0, `Article ${xss}`));

  // Zero <script> or <img> elements must exist anywhere in the DOM tree
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Tab switching
  const ticketsPanel = panel.el.findOne((n) => n.dataset.panel === 'tickets');
  const createPanel = panel.el.findOne((n) => n.dataset.panel === 'create');
  const kbPanel = panel.el.findOne((n) => n.dataset.panel === 'kb');
  assert.equal(ticketsPanel.hidden, false);
  assert.equal(createPanel.hidden, true);
  assert.equal(kbPanel.hidden, true);

  panel.el.findOne((n) => n.dataset.tab === 'create').dispatchEvent('click');
  assert.equal(ticketsPanel.hidden, true);
  assert.equal(createPanel.hidden, false);

  // Create Ticket form submit emits encoded CreateTicketMessage
  const detailsInput = panel.el.findOne((n) => n.dataset.field === 'details');
  detailsInput.value = 'Lost speeder on Tatooine';
  panel.el.findOne((n) => n.dataset.role === 'create-form').dispatchEvent('submit');
  assert.equal(parseCreateTicketMessage(sentPackets.at(-1)).details, 'Lost speeder on Tatooine');

  // Switch to KB tab, search & select article
  panel.el.findOne((n) => n.dataset.tab === 'kb').dispatchEvent('click');
  assert.equal(kbPanel.hidden, false);
  panel.el.findOne((n) => n.dataset.role === 'kb-search-input').value = 'speeder';
  panel.el.findOne((n) => n.dataset.role === 'kb-search-form').dispatchEvent('submit');
  assert.equal(parseSearchKnowledgeBaseMessage(sentPackets.at(-1)).searchString, 'speeder');
  panel.el.findOne((n) => n.dataset.action === 'select-article').dispatchEvent('click');
  assert.equal(parseGetArticleMessage(sentPackets.at(-1)).id, 'kb-xss');
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'kb-article-body').textContent.includes(xss));

  // Switch back to My Tickets, select ticket, comment & cancel
  panel.el.findOne((n) => n.dataset.tab === 'tickets').dispatchEvent('click');
  panel.el.findOne((n) => n.dataset.action === 'select-ticket').dispatchEvent('click');
  assert.equal(parseGetCommentsMessage(sentPackets.at(-1)).ticketId, 404);
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'detail-body').textContent.includes(xss));
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'comment-list').textContent.includes('[CSR]'));

  panel.el.findOne((n) => n.dataset.field === 'comment').value = 'Any ETA?';
  panel.el.findOne((n) => n.dataset.role === 'comment-form').dispatchEvent('submit');
  assert.equal(parseAppendCommentMessage(sentPackets.at(-1)).comment, 'Any ETA?');

  panel.el.findOne((n) => n.dataset.action === 'cancel-ticket').dispatchEvent('click');
  assert.equal(parseCancelTicketMessage(sentPackets.at(-1)).ticketId, 404);

  // CSR badge & heartbeat updated
  assert.equal(panel.el.findOne((n) => n.dataset.role === 'csr-status').textContent, 'CSR Online');
  assert.equal(panel.el.findOne((n) => n.dataset.role === 'heartbeat').textContent, 'HB: 1');

  // Idempotent destroy removes listeners and detaches element
  assert.ok(panel.el.countListeners() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.countListeners(), 0);
  assert.equal(container.children.length, 0);

  // Update & runtime mutation after destroy are safe no-ops
  rt.applyPacket(rt.buildHeartBeat());
  panel.update(rt.getSnapshot());
  assert.equal(panel.el.findOne((n) => n.dataset.role === 'heartbeat').textContent, 'HB: 1');
});

test('static hygiene audit: zero unsafe sinks, zero Node built-ins or Buffer, zero host paths', () => {
  const runtimeSrc = readFileSync(new URL('../lib/parity/live-support-kb-browser.js', import.meta.url), 'utf8');
  const uiSrc = readFileSync(new URL('../public/parity-support-kb-browser.js', import.meta.url), 'utf8');
  const testSrc = readFileSync(new URL('./parity-live-support-kb-browser.test.js', import.meta.url), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public/parity-support-kb-browser.js must not contain unsafe sinks');

  const nodeDepRe = /['"]node:|(?:\bBuffer\b)|\brequire\s*\(|\bprocess\.(?:env|cwd|argv)\b/;
  assert.equal(nodeDepRe.test(runtimeSrc), false, 'lib/parity/live-support-kb-browser.js must have zero Node deps or Buffer');
  assert.equal(nodeDepRe.test(uiSrc), false, 'public/parity-support-kb-browser.js must have zero Node deps or Buffer');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(runtimeSrc), false);
  assert.equal(hostPathRe.test(uiSrc), false);
  assert.equal(hostPathRe.test(testSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(runtimeSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(uiSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false);
});

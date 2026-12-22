import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { opcode } from '../lib/login.js';
import { parseParityMessage } from '../lib/parity/index.js';
import {
  MAX_PERSISTENT_MESSAGE_SIZE,
  parseChatPersistentMessageToServer,
  parseChatRequestPersistentMessage,
} from '../lib/parity/mail-misc-messages.js';
import { parseChatDeletePersistentMessage } from '../lib/parity/crafting-buff-messages.js';
import {
  createMailBrowserRuntime,
  summarizeMailOob,
} from '../lib/parity/live-mail-browser.js';
import { mountMailBrowserPanel } from '../public/parity-mail-browser.js';

// --- Deterministic binary wire writer matching Archive / AutoByteStream (LE) ---
class WireWriter {
  #parts = [];

  u8(v) {
    this.#parts.push(Buffer.from([v & 0xff]));
    return this;
  }

  i8(v) {
    const b = Buffer.alloc(1);
    b.writeInt8(v, 0);
    this.#parts.push(b);
    return this;
  }

  bool(v) {
    return this.u8(v ? 1 : 0);
  }

  u16(v) {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  u32(v) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0, 0);
    this.#parts.push(b);
    return this;
  }

  i32(v) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v | 0, 0);
    this.#parts.push(b);
    return this;
  }

  f32(v) {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v, 0);
    this.#parts.push(b);
    return this;
  }

  id(v) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(v), 0);
    this.#parts.push(b);
    return this;
  }

  text(s = '') {
    const raw = Buffer.from(String(s), 'utf8');
    this.u16(raw.length);
    this.#parts.push(raw);
    return this;
  }

  wide(s = '') {
    const str = String(s);
    this.u32(str.length);
    if (str.length > 0) this.#parts.push(Buffer.from(str, 'utf16le'));
    return this;
  }

  build() {
    return Buffer.concat(this.#parts);
  }
}

function wireMessage(name, memberCount, writeBody) {
  const w = new WireWriter().u16(memberCount).u32(opcode(name));
  if (writeBody) writeBody(w);
  return w.build();
}

function packOobRecord(typeId, position, payloadBuf) {
  const body = new WireWriter().u8(typeId).i32(position).build();
  const combined = Buffer.concat([body, payloadBuf]);
  const skipRemainder = combined.length % 2;
  const padded = skipRemainder
    ? Buffer.concat([combined, Buffer.alloc(skipRemainder, 0)])
    : combined;
  const header = new WireWriter().u16(skipRemainder).build();
  return Buffer.concat([header, padded]).toString('utf16le');
}

function buildWaypointOob({
  name = 'Mos Eisley',
  x = 3528,
  y = 5,
  z = -4804,
  cell = 0n,
  sceneIdCrc = 0x11223344,
  appearanceNameCrc = 0x01020304,
  color = 1,
  active = true,
  position = 0,
} = {}) {
  const payload = new WireWriter()
    .u32(appearanceNameCrc)
    .f32(x)
    .f32(y)
    .f32(z)
    .id(cell)
    .u32(sceneIdCrc)
    .wide(name)
    .id(0n) // hackNetworkId
    .u8(color)
    .bool(active)
    .build();
  return packOobRecord(4, position, payload);
}

function buildProseOob({
  table = 'ui_mail',
  key = 'bounty_notice',
  actor = 'Jabba',
  target = 'Han',
  digitInteger = 25000,
  digitFloat = 1.5,
  position = 1,
} = {}) {
  const w = new WireWriter()
    .text(table)
    .u32(0)
    .text(key)
    .id(100n).text('').u32(0).text('').wide(actor)
    .id(200n).text('').u32(0).text('').wide(target)
    .id(0n).text('').u32(0).text('').wide('')
    .i32(digitInteger)
    .f32(digitFloat)
    .bool(false);
  return packOobRecord(1, position, w.build());
}

function encodePersistentMailToClient({
  fromCharacterName = 'Leia',
  fromGameCode = 'SWG',
  fromServerCode = 'tatooine',
  id = 1,
  isHeader = true,
  message = '',
  subject = 'Hello',
  outOfBand = '',
  status = 'N'.charCodeAt(0),
  timeStamp = 1700000000,
} = {}) {
  return wireMessage('ChatPersistentMessageToClient', 2, (w) => {
    w.text(fromCharacterName)
      .text(fromGameCode)
      .text(fromServerCode)
      .u32(id)
      .bool(isHeader)
      .wide(message)
      .wide(subject)
      .wide(outOfBand)
      .i8(status)
      .u32(timeStamp);
  });
}

function encodeOnSendPersistent({ result = 0, sequence = 1 } = {}) {
  return wireMessage('ChatOnSendPersistentMessage', 3, (w) => {
    w.u32(result).u32(sequence);
  });
}

// --- Minimal pure-JS mock DOM for node:test ---
function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.disabled = false;
      this.dataset = {};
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

    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }

    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }

    addEventListener(event, handler) {
      let set = this.listeners.get(event);
      if (!set) {
        set = new Set();
        this.listeners.set(event, set);
      }
      set.add(handler);
    }

    removeEventListener(event, handler) {
      this.listeners.get(event)?.delete(handler);
    }

    dispatch(event, ev = {}) {
      const payload = {
        type: event,
        preventDefault() {},
        ...ev,
      };
      for (const fn of [...(this.listeners.get(event) ?? [])]) {
        fn(payload);
      }
    }

    listenerCount() {
      let total = 0;
      for (const set of this.listeners.values()) total += set.size;
      return total;
    }
  }

  return {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function findOne(root, predicate) {
  return findAll(root, predicate)[0] ?? null;
}

function collectText(node) {
  const parts = [];
  if (node.textContent) parts.push(node.textContent);
  for (const child of node.children ?? []) parts.push(collectText(child));
  return parts.join('\n');
}

function totalListeners(node) {
  let sum = typeof node.listenerCount === 'function' ? node.listenerCount() : 0;
  for (const child of node.children ?? []) sum += totalListeners(child);
  return sum;
}

test('binary ChatPersistentMessageToClient header, fetch, body, and unread transitions', () => {
  const rt = createMailBrowserRuntime({ cluster: 'tatooine' });
  const events = [];
  const unsub = rt.subscribe((snap) => events.push(snap.unreadCount));

  // Header 101 (New 'N') + Header 102 (Unread 'U') + Header 103 (Read 'R')
  assert.equal(rt.applyPacket(encodePersistentMailToClient({
    id: 101,
    fromCharacterName: 'Luke',
    subject: 'Tosche Station',
    isHeader: true,
    status: 'N'.charCodeAt(0),
    timeStamp: 1700000100,
  })), true);
  assert.equal(rt.applyPacket(encodePersistentMailToClient({
    id: 102,
    fromCharacterName: 'Han',
    subject: 'Kessel Run',
    isHeader: true,
    status: 'U'.charCodeAt(0),
    timeStamp: 1700000200,
  })), true);
  assert.equal(rt.applyPacket(encodePersistentMailToClient({
    id: 103,
    fromCharacterName: 'Obi-Wan',
    subject: 'Old Message',
    isHeader: true,
    status: 'R'.charCodeAt(0),
    timeStamp: 1700000050,
  })), true);

  let snap = rt.getSnapshot();
  assert.equal(snap.totalCount, 3);
  assert.equal(snap.unreadCount, 2);
  assert.deepEqual(snap.messages.map((m) => m.id), [102, 101, 103]);

  // Select header 101 -> still needs fetch, remains unread until body arrives.
  const sel = rt.selectMessage(101);
  assert.equal(sel.ok, true);
  assert.equal(sel.needsFetch, true);
  assert.equal(rt.getSnapshot().unreadCount, 2);

  // Build ChatRequestPersistentMessage and round-trip through wire decoders.
  const fetchBytes = rt.buildFetchBody(101);
  const parsedFetch = parseChatRequestPersistentMessage(fetchBytes);
  assert.equal(parsedFetch.type, 'ChatRequestPersistentMessage');
  assert.equal(parsedFetch.messageId, 101);
  assert.equal(parsedFetch.sequence, 1);
  assert.deepEqual(parseParityMessage(fetchBytes), parsedFetch);
  assert.deepEqual(rt.getSnapshot().pendingFetchIds, [101]);

  // Full body arrives for 101 -> auto-marks read, unread transitions 2 -> 1.
  assert.equal(rt.applyPacket(encodePersistentMailToClient({
    id: 101,
    fromCharacterName: 'Luke',
    subject: 'Tosche Station',
    isHeader: false,
    message: 'Pick up some power converters.',
    status: 'N'.charCodeAt(0),
    timeStamp: 1700000100,
  })), true);

  snap = rt.getSnapshot();
  assert.equal(snap.unreadCount, 1);
  assert.deepEqual(snap.pendingFetchIds, []);
  assert.equal(snap.selectedMessage.hasBody, true);
  assert.equal(snap.selectedMessage.body, 'Pick up some power converters.');
  assert.equal(snap.selectedMessage.read, true);
  assert.equal(snap.selectedMessage.statusChar, 'R');

  // Re-applying header replay with 'N' does not revert already-read message.
  rt.applyPacket(encodePersistentMailToClient({
    id: 101,
    fromCharacterName: 'Luke',
    subject: 'Tosche Station',
    isHeader: true,
    status: 'N'.charCodeAt(0),
    timeStamp: 1700000100,
  }));
  assert.equal(rt.getSnapshot().unreadCount, 1);

  // Body arrives for unselected/unfetched 102 -> stays unread until selected.
  rt.applyPacket(encodePersistentMailToClient({
    id: 102,
    fromCharacterName: 'Han',
    subject: 'Kessel Run',
    isHeader: false,
    message: 'Under 12 parsecs.',
    status: 'U'.charCodeAt(0),
    timeStamp: 1700000200,
  }));
  assert.equal(rt.getSnapshot().unreadCount, 1);
  const sel102 = rt.selectMessage(102);
  assert.equal(sel102.needsFetch, false);
  assert.equal(rt.getSnapshot().unreadCount, 0);

  // Snapshot immutability check.
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.messages), true);
  assert.equal(Object.isFrozen(snap.selectedMessage), true);
  assert.ok(events.length >= 6);

  unsub();
  const countBefore = events.length;
  rt.reset();
  assert.equal(events.length, countBefore);
  assert.equal(rt.getSnapshot().totalCount, 0);
  assert.equal(rt.getSnapshot().unreadCount, 0);
});

test('binary ChatPersistentMessageToServer, reply formatting, and ChatDeletePersistentMessage round-trips', () => {
  const rt = createMailBrowserRuntime({ gameCode: 'SWG', cluster: 'corbantis' });
  const oobWp = buildWaypointOob({ name: 'Cantina', x: 3440, y: 5, z: -4800, color: 2 });

  const sendBytes = rt.buildSendMail('Chewbacca', 'Repairs', 'Check the hyperdrive.', oobWp);
  const decodedSend = parseChatPersistentMessageToServer(sendBytes);
  assert.equal(decodedSend.type, 'ChatPersistentMessageToServer');
  assert.deepEqual(decodedSend.toCharacterName, {
    gameCode: 'SWG',
    cluster: 'corbantis',
    name: 'Chewbacca',
  });
  assert.equal(decodedSend.subject, 'Repairs');
  assert.equal(decodedSend.message, 'Check the hyperdrive.');
  assert.equal(decodedSend.outOfBand, oobWp);
  assert.deepEqual(parseParityMessage(sendBytes), decodedSend);

  // Server confirms send ok.
  assert.equal(rt.applyPacket(encodeOnSendPersistent({ result: 0, sequence: decodedSend.sequence })), true);
  assert.equal(rt.getSnapshot().stats.sentCount, 1);
  assert.equal(rt.getSnapshot().lastSendResult.ok, true);
  assert.equal(rt.getSnapshot().lastSendResult.to, 'Chewbacca');

  // Seed incoming message for reply & delete.
  rt.applyPacket(encodePersistentMailToClient({
    id: 201,
    fromCharacterName: 'Wedge',
    fromGameCode: 'SWG',
    fromServerCode: 'corbantis',
    subject: 'Squadron Briefing',
    isHeader: false,
    message: 'Meet in hangar bay 9.\nBring your flight suit.',
    status: 'N'.charCodeAt(0),
    timeStamp: 1700000500,
  }));

  const replyBytes = rt.buildReply(201, 'On my way!');
  const decodedReply = parseChatPersistentMessageToServer(replyBytes);
  assert.equal(decodedReply.toCharacterName.name, 'Wedge');
  assert.equal(decodedReply.subject, 'Re: Squadron Briefing');
  assert.match(decodedReply.message, /^On my way!/);
  assert.match(decodedReply.message, /--- Original Message ---/);
  assert.match(decodedReply.message, /> Meet in hangar bay 9\./);
  assert.ok(decodedReply.message.length <= MAX_PERSISTENT_MESSAGE_SIZE);

  // Reply to a message whose subject already begins with Re: must not double-prefix.
  rt.applyPacket(encodePersistentMailToClient({
    id: 202,
    fromCharacterName: 'Wedge',
    subject: 'Re: Squadron Briefing',
    isHeader: false,
    message: 'See you there.',
    status: 'R'.charCodeAt(0),
    timeStamp: 1700000600,
  }));
  const reply2 = parseChatPersistentMessageToServer(rt.buildReply(202, 'Copy.'));
  assert.equal(reply2.subject, 'Re: Squadron Briefing');

  // Delete unread message 201 -> decrements unread and emits valid wire packet.
  assert.equal(rt.getSnapshot().unreadCount, 1);
  rt.selectMessage(202);
  const delBytes = rt.buildDeleteMail(201);
  const decodedDel = parseChatDeletePersistentMessage(delBytes);
  assert.deepEqual(decodedDel, { type: 'ChatDeletePersistentMessage', messageId: 201 });
  assert.deepEqual(parseParityMessage(delBytes), decodedDel);
  assert.equal(rt.getSnapshot().totalCount, 1);
  assert.equal(rt.getSnapshot().unreadCount, 0);

  // Applying delete packet removes selected message 202 and clears selectedId.
  assert.equal(rt.applyPacket(rt.buildDeleteMail(202)), true);
  assert.equal(rt.getSnapshot().totalCount, 0);
  assert.equal(rt.getSnapshot().selectedId, null);

  // Rejects unknown id on reply and oversize draft body.
  assert.throws(() => rt.buildReply(9999, 'hi'), RangeError);
  assert.throws(() => rt.buildSendMail('Luke', 'Big', 'x'.repeat(MAX_PERSISTENT_MESSAGE_SIZE + 1)), TypeError);
});

test('OOB waypoint and prose attachment summary and chat-social status integration', () => {
  const oob = buildWaypointOob({
    name: 'Bestine Starport',
    x: -1290,
    y: 12,
    z: -3590,
    color: 1,
    active: true,
    position: 0,
  }) + buildProseOob({
    table: 'ui_mail',
    key: 'bounty_notice',
    actor: 'Jabba',
    target: 'Han',
    digitInteger: 25000,
    digitFloat: 1.5,
    position: 1,
  });

  const summary = summarizeMailOob(oob);
  assert.equal(summary.hasOob, true);
  assert.equal(summary.waypoints.length, 1);
  assert.equal(summary.waypoints[0].name, 'Bestine Starport');
  assert.equal(summary.waypoints[0].x, -1290);
  assert.equal(summary.waypoints[0].z, -3590);
  assert.equal(summary.waypoints[0].color, 'blue');
  assert.equal(summary.prose.length, 1);
  assert.equal(summary.prose[0].label, '@ui_mail:bounty_notice');
  assert.equal(summary.prose[0].digitInteger, 25000);

  // Malformed OOB does not throw.
  const bad = summarizeMailOob('\u0005\u00ff\u0001');
  assert.equal(bad.hasOob, true);
  assert.equal(bad.waypoints.length, 0);

  const rt = createMailBrowserRuntime();
  assert.equal(rt.applyPacket(wireMessage('ChatOnConnectAvatar', 1)), true);
  assert.equal(rt.applyPacket(wireMessage('ChatServerStatus', 2, (w) => w.bool(true))), true);
  assert.equal(rt.getSnapshot().chatConnected, true);
  assert.equal(rt.getSnapshot().chatServerOnline, true);

  rt.applyPacket(encodePersistentMailToClient({
    id: 301,
    fromCharacterName: 'Boba',
    subject: 'Target Coords',
    isHeader: false,
    message: 'See attached waypoint.',
    outOfBand: oob,
    status: 'N'.charCodeAt(0),
    timeStamp: 1700001000,
  }));
  const msg = rt.getSnapshot().messages[0];
  assert.equal(msg.hasAttachment, true);
  assert.equal(msg.waypoints.length, 1);
  assert.equal(msg.prose.length, 1);
  assert.match(msg.waypoints[0].summary, /Bestine Starport \(-1290, 12, -3590\) \[blue\]/);

  // Invalid / truncated packet increments packetsInvalid cleanly.
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])), false);
  assert.equal(rt.getSnapshot().stats.packetsInvalid, 1);
});

test('mock-DOM mountMailBrowserPanel lifecycle, XSS-safe textContent, and interactive actions', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const sentPackets = [];
  const rt = createMailBrowserRuntime({ cluster: 'live' });

  const panel = mountMailBrowserPanel(container, rt, {
    document: doc,
    onSendPacket: (pkt) => sentPackets.push(pkt),
  });

  assert.equal(panel.el.dataset.parityFeature, 'mail-browser');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'mail-browser');
  assert.equal(container.children.length, 1);

  const xssSender = '<img src=x onerror=alert(1)>';
  const xssSubject = '<script>alert("xss")</script>';
  const xssBody = '<b>bold</b> & <svg onload=alert(2)>';
  const wpOob = buildWaypointOob({
    name: '<script>wp</script>',
    x: 10,
    y: 0,
    z: -20,
    color: 3,
  });

  rt.applyPacket(encodePersistentMailToClient({
    id: 401,
    fromCharacterName: xssSender,
    subject: xssSubject,
    isHeader: true,
    outOfBand: wpOob,
    status: 'N'.charCodeAt(0),
    timeStamp: 1700002000,
  }));

  const badge = findOne(panel.el, (n) => n.dataset?.role === 'unread-badge');
  assert.equal(badge.textContent, '1 unread');

  // Verify raw HTML strings stay plain textContent and no <script>/<img>/<iframe> nodes exist.
  const injectedTags = findAll(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(n.tagName));
  assert.equal(injectedTags.length, 0);
  const allText = collectText(panel.el);
  assert.ok(allText.includes(xssSubject));
  assert.ok(allText.includes(xssSender));

  // Click inbox row -> selects and emits ChatRequestPersistentMessage.
  const rowBtn = findOne(panel.el, (n) => n.className === 'pmb-inbox-row');
  assert.ok(rowBtn);
  rowBtn.dispatch('click');
  assert.equal(sentPackets.length, 1);
  assert.equal(parseChatRequestPersistentMessage(sentPackets[0]).messageId, 401);

  // Full body arrives -> unread drops to 0, body & waypoint summary render safely.
  rt.applyPacket(encodePersistentMailToClient({
    id: 401,
    fromCharacterName: xssSender,
    subject: xssSubject,
    isHeader: false,
    message: xssBody,
    outOfBand: wpOob,
    status: 'N'.charCodeAt(0),
    timeStamp: 1700002000,
  }));
  assert.equal(badge.textContent, '0 unread');
  const bodyEl = findOne(panel.el, (n) => n.dataset?.role === 'message-body');
  assert.equal(bodyEl.textContent, xssBody);
  const wpEl = findOne(panel.el, (n) => n.dataset?.attachmentKind === 'waypoint');
  assert.ok(wpEl);
  assert.ok(wpEl.textContent.includes('<script>wp</script>'));
  assert.equal(findAll(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(n.tagName)).length, 0);

  // Click Reply on XSS sender -> safely populates inputs, and PersistentMailModel
  // rejects unsafe recipient characters on submit (defense-in-depth).
  const replyBtn = findOne(panel.el, (n) => n.dataset?.action === 'reply');
  const composeForm = findOne(panel.el, (n) => n.dataset?.role === 'compose-form');
  const composeStatus = findOne(panel.el, (n) => n.dataset?.role === 'compose-status');
  const toInput = findOne(panel.el, (n) => n.dataset?.field === 'to');
  const subjectInput = findOne(panel.el, (n) => n.dataset?.field === 'subject');
  const bodyInput = findOne(panel.el, (n) => n.dataset?.field === 'body');
  replyBtn.dispatch('click');
  assert.equal(toInput.value, xssSender);
  assert.equal(subjectInput.value, `Re: ${xssSubject}`);
  bodyInput.value = 'Blocked unsafe recipient.';
  composeForm.dispatch('submit');
  assert.equal(sentPackets.length, 1);
  assert.match(composeStatus.textContent, /unsafe characters/i);

  // Add a normal message to verify Reply -> Send -> Delete happy path via panel.
  rt.applyPacket(encodePersistentMailToClient({
    id: 402,
    fromCharacterName: 'Leia',
    subject: 'Briefing',
    isHeader: false,
    message: 'Meet at docking bay.',
    status: 'N'.charCodeAt(0),
    timeStamp: 1700002100,
  }));
  assert.equal(badge.textContent, '1 unread');
  const rowButtons = findAll(panel.el, (n) => n.className === 'pmb-inbox-row');
  rowButtons[0].dispatch('click');
  assert.equal(badge.textContent, '0 unread');
  replyBtn.dispatch('click');
  assert.equal(toInput.value, 'Leia');
  assert.equal(subjectInput.value, 'Re: Briefing');
  bodyInput.value = 'On my way.';
  composeForm.dispatch('submit');
  assert.equal(sentPackets.length, 2);
  const replyDecoded = parseChatPersistentMessageToServer(sentPackets[1]);
  assert.equal(replyDecoded.toCharacterName.name, 'Leia');
  assert.equal(replyDecoded.subject, 'Re: Briefing');
  assert.match(replyDecoded.message, /^On my way\./);

  // Direct compose send.
  toInput.value = 'Lando';
  subjectInput.value = 'Cloud City';
  bodyInput.value = 'Clear skies.';
  composeForm.dispatch('submit');
  assert.equal(sentPackets.length, 3);
  const sendDecoded = parseChatPersistentMessageToServer(sentPackets[2]);
  assert.equal(sendDecoded.toCharacterName.name, 'Lando');
  assert.equal(sendDecoded.subject, 'Cloud City');

  // Delete selected message 402.
  const deleteBtn = findOne(panel.el, (n) => n.dataset?.action === 'delete');
  deleteBtn.dispatch('click');
  assert.equal(sentPackets.length, 4);
  assert.deepEqual(parseChatDeletePersistentMessage(sentPackets[3]), {
    type: 'ChatDeletePersistentMessage',
    messageId: 402,
  });
  assert.equal(rt.getSnapshot().totalCount, 1);

  // Destroy detaches element and removes all listeners.
  assert.ok(totalListeners(panel.el) > 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(totalListeners(panel.el), 0);
});

test('static security sink check for mail browser runtime and panel modules', () => {
  const forbidden = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const rel of [
    '../lib/parity/live-mail-browser.js',
    '../public/parity-mail-browser.js',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const re of forbidden) {
      assert.equal(re.test(src), false, `${rel} matched forbidden sink ${re}`);
    }
  }
  const panelSrc = readFileSync(new URL('../public/parity-mail-browser.js', import.meta.url), 'utf8');
  assert.equal(/\bimport\s+/.test(panelSrc), false, 'public/parity-mail-browser.js must have zero external imports');
});

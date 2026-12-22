import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  encodeStfTable,
} from '../lib/parity/iff-format-helpers.js';
import {
  CM_FLAGS,
  OBJ_CONTROLLER_MESSAGE_OPCODE,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  encodeNpcConversationMessage,
  encodeNpcConversationResponses,
  encodeStartNpcConversation,
  encodeStopNpcConversation,
} from '../lib/parity/controller-wave2.js';
import {
  encodeForwardNpcConversationMessage,
  encodeNpcConversationSelect,
} from '../lib/parity/controller-wave7.js';
import {
  DEFAULT_NPC_CONVERSATION_LIMITS,
  NPC_CONVERSATION_CM_CODES,
  createNpcConversationRuntime,
} from '../lib/parity/live-npc-conversation.js';
import { mountNpcConversationPanel } from '../public/parity-npc-conversation.js';

function makeControllerPacket(code, payloadBytes, target = 1001n, value = 0, flags = CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT) {
  return encodeObjControllerMessage({
    flags,
    code,
    target,
    value,
    rawPayload: payloadBytes,
  });
}

function emptyStringId() {
  return { table: '', index: 0, name: '' };
}

function emptyParticipant() {
  return { id: 0n, stringId: emptyStringId(), str: '' };
}

function assertDeepFrozen(obj, seen = new Set()) {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
  seen.add(obj);
  assert.equal(Object.isFrozen(obj), true, 'Expected object to be frozen');
  for (const val of Object.values(obj)) {
    assertDeepFrozen(val, seen);
  }
}

// --- Minimal deterministic mock DOM ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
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
    return this.attributes.has(name) ? this.attributes.get(name) : null;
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

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  addEventListener(type, handler) {
    let list = this.listeners.get(type);
    if (!list) {
      list = [];
      this.listeners.set(type, list);
    }
    list.push(handler);
  }

  removeEventListener(type, handler) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(type, ev = {}) {
    const eventObj = {
      type,
      target: ev.target ?? this,
      key: ev.key ?? '',
      ctrlKey: Boolean(ev.ctrlKey),
      metaKey: Boolean(ev.metaKey),
      altKey: Boolean(ev.altKey),
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
    };
    const list = this.listeners.get(type) ?? [];
    for (const handler of [...list]) {
      handler(eventObj);
    }
    return eventObj;
  }

  findAllByClass(cls, out = []) {
    const classes = this.className.split(/\s+/).filter(Boolean);
    if (classes.includes(cls)) out.push(this);
    for (const c of this.children) c.findAllByClass(cls, out);
    return out;
  }

  findByClass(cls) {
    return this.findAllByClass(cls)[0] ?? null;
  }

  collectText() {
    let text = this.textContent ?? '';
    for (const c of this.children) text += ` ${c.collectText()}`;
    return text.trim();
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

test('createNpcConversationRuntime exposes frozen API and deeply frozen snapshots', () => {
  const runtime = createNpcConversationRuntime();
  assert.equal(Object.isFrozen(runtime), true);
  assert.equal(Object.isFrozen(NPC_CONVERSATION_CM_CODES), true);
  assert.equal(Object.isFrozen(DEFAULT_NPC_CONVERSATION_LIMITS), true);
  assert.deepEqual(
    Object.values(NPC_CONVERSATION_CM_CODES).sort((a, b) => a - b),
    [221, 222, 223, 224, 225, 357],
  );

  for (const method of [
    'applyPacket',
    'applyMessage',
    'startConversation',
    'selectResponse',
    'stopConversation',
    'registerStfTable',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof runtime[method], 'function');
  }

  const snap = runtime.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.active, false);
  assert.equal(snap.state, 'idle');
  assert.equal(snap.speaker.id, null);
  assert.equal(snap.currentMessage, '');
  assert.deepEqual(snap.responses, []);
  assert.deepEqual(snap.history, []);
  assert.equal(snap.stfTableCount, 0);
  assert.equal(snap.packetCount, 0);
  assert.equal(snap.rejectedCount, 0);
});

test('handles real binary round-trips for all 6 conversation CM_* codes (221-225, 357)', () => {
  const runtime = createNpcConversationRuntime();
  runtime.registerStfTable('conversation/greeter', {
    s_greet: 'Welcome to Mos Eisley, %TT! Take %DI credits.',
    s_bye: 'Safe travels, %TU.',
    s_stop: 'Farewell from the cantina.',
    r_yes: 'Yes, tell me more.',
    r_no: 'No thanks.',
  });

  // Start opening with speaker metadata
  const openRes = runtime.startConversation('5001', {
    name: 'Mos Eisley Greeter',
    title: 'Guide',
    range: 2,
    now: 100,
  });
  assert.equal(openRes.ok, true);
  assert.equal(openRes.state, 'opening');

  // 221: CM_npcConversationStart
  const pkt221 = makeControllerPacket(
    221,
    encodeStartNpcConversation({
      npcId: 5001n,
      starter: 1,
      conversationName: 'conversation/greeter',
      appearanceOverrideTemplateCrc: 0x12345678,
    }),
    5001n,
  );
  const res221 = runtime.applyPacket(pkt221, { now: 110 });
  assert.equal(res221.ok, true);
  assert.equal(res221.code, 221);
  assert.equal(res221.owner, 'controller-wave2');
  assert.equal(res221.state, 'waiting');
  assert.equal(runtime.getSnapshot().speaker.conversationName, 'conversation/greeter');
  assert.equal(runtime.getSnapshot().speaker.appearanceOverrideTemplateCrc, 0x12345678);

  // 223: CM_npcConversationMessage
  const pkt223 = makeControllerPacket(
    223,
    encodeNpcConversationMessage({ message: 'Need work around the spaceport?' }),
    5001n,
  );
  const res223 = runtime.applyPacket(pkt223, { now: 120 });
  assert.equal(res223.ok, true);
  assert.equal(res223.code, 223);
  assert.equal(res223.owner, 'controller-wave2');
  assert.equal(runtime.getSnapshot().currentMessage, 'Need work around the spaceport?');

  // 224: CM_npcConversationResponses (with STF tokens)
  const pkt224 = makeControllerPacket(
    224,
    encodeNpcConversationResponses({
      responses: ['@conversation/greeter:r_yes', '@conversation/greeter:r_no'],
    }),
    5001n,
  );
  const res224 = runtime.applyPacket(pkt224, { now: 130 });
  assert.equal(res224.ok, true);
  assert.equal(res224.code, 224);
  assert.equal(res224.owner, 'controller-wave2');
  assert.equal(res224.responseCount, 2);

  const after224 = runtime.getSnapshot();
  assert.deepEqual(
    after224.responses.map((r) => [r.index, r.key, r.text, r.rawText]),
    [
      [0, '1', 'Yes, tell me more.', '@conversation/greeter:r_yes'],
      [1, '2', 'No thanks.', '@conversation/greeter:r_no'],
    ],
  );

  // 225: CM_npcConversationSelect (incoming binary envelope carrying index in float32 value)
  const pkt225 = makeControllerPacket(
    225,
    encodeNpcConversationSelect({}),
    5001n,
    0,
  );
  const res225 = runtime.applyPacket(pkt225, { now: 140 });
  assert.equal(res225.ok, true);
  assert.equal(res225.code, 225);
  assert.equal(res225.index, 0);
  assert.equal(res225.text, 'Yes, tell me more.');
  assert.equal(runtime.getSnapshot().state, 'waiting');
  assert.equal(res225.packet instanceof Uint8Array, true);

  // Verify outgoing packet header from selectResponse has opcode + CM 225 + target + index
  const view = new DataView(res225.packet.buffer, res225.packet.byteOffset, res225.packet.byteLength);
  assert.equal(view.getUint16(0, true), 5);
  assert.equal(view.getUint32(2, true), OBJ_CONTROLLER_MESSAGE_OPCODE);
  assert.equal(view.getInt32(10, true), 225);
  assert.equal(view.getBigInt64(14, true), 5001n);
  assert.equal(view.getFloat32(22, true), 0);

  // 357: CM_forwardNpcConversationMessage with ProsePackage substitution
  const pkt357 = makeControllerPacket(
    357,
    encodeForwardNpcConversationMessage({
      stringId: emptyStringId(),
      prosePackage: {
        stringId: { table: 'conversation/greeter', index: 1, name: 's_greet' },
        actor: { id: 5001n, stringId: emptyStringId(), str: 'Greeter' },
        target: { id: 9001n, stringId: emptyStringId(), str: 'Luke' },
        other: emptyParticipant(),
        digitInteger: 500,
        digitFloat: 2.5,
        complexGrammar: false,
      },
      text: 'Fallback text',
    }),
    5001n,
  );
  const res357 = runtime.applyPacket(pkt357, { now: 150 });
  assert.equal(res357.ok, true);
  assert.equal(res357.code, 357);
  assert.equal(res357.owner, 'controller-wave7');
  assert.equal(runtime.getSnapshot().currentMessage, 'Welcome to Mos Eisley, Luke! Take 500 credits.');

  // 222: CM_npcConversationStop with final StringId and response label
  const pkt222 = makeControllerPacket(
    222,
    encodeStopNpcConversation({
      npcId: 5001n,
      finalMessageId: { table: 'conversation/greeter', index: 2, name: 's_stop' },
      finalMessageProse: '',
      finalResponse: '@conversation/greeter:r_no',
    }),
    5001n,
  );
  const res222 = runtime.applyPacket(pkt222, { now: 160 });
  assert.equal(res222.ok, true);
  assert.equal(res222.code, 222);
  assert.equal(res222.owner, 'controller-wave2');
  assert.equal(res222.state, 'final');

  const finalSnap = runtime.getSnapshot();
  assertDeepFrozen(finalSnap);
  assert.equal(finalSnap.currentMessage, 'Farewell from the cantina.');
  assert.equal(finalSnap.endLabel, 'No thanks.');
  assert.equal(finalSnap.responses.length, 0);
  assert.equal(finalSnap.packetCount, 6);
  assert.equal(finalSnap.history.length, 4);

  // Can restart a fresh conversation after final state
  const restart = runtime.startConversation('5002', { name: 'Cantina Tender', now: 200 });
  assert.equal(restart.ok, true);
  assert.equal(restart.state, 'opening');
});

test('STF resolution supports binary .stf tables, inline tokens, HTML entity unescaping, and fallbacks', () => {
  const runtime = createNpcConversationRuntime();
  const stfBytes = encodeStfTable([
    { id: 1, key: 'greet', value: "You're welcome, %TT & friends! <tag>" },
    { id: 2, key: 'inline', value: 'Corellia' },
  ]);
  const regRes = runtime.registerStfTable('Conversation/Binary', new Uint8Array(stfBytes));
  assert.equal(regRes.ok, true);
  assert.equal(regRes.tableName, 'conversation/binary');
  assert.equal(regRes.entryCount, 2);

  runtime.registerStfTable('npc_map', new Map([
    ['loc', 'Meet at {place} for {count} credits'],
  ]));

  runtime.applyMessage({ code: 221, npcId: '77', conversationName: 'binary' }, { now: 10 });
  runtime.applyMessage(
    {
      code: 223,
      message: '@conversation/binary:greet',
      proseArgs: { TT: 'Han' },
    },
    { now: 20 },
  );
  assert.equal(runtime.getSnapshot().currentMessage, "You're welcome, Han & friends! <tag>");

  // Inline token resolution
  runtime.applyMessage({ code: 223, message: 'Bound for @conversation/binary:inline soon.' }, { now: 30 });
  assert.equal(runtime.getSnapshot().currentMessage, 'Bound for Corellia soon.');

  // Missing token stays intact safely
  runtime.applyMessage({ code: 223, message: '@missing/table:no_such_key' }, { now: 40 });
  assert.equal(runtime.getSnapshot().currentMessage, '@missing/table:no_such_key');

  // Named prose placeholder
  runtime.applyMessage(
    {
      code: 223,
      message: '@npc_map:loc',
      proseArgs: { place: 'Bestine', count: 250 },
    },
    { now: 50 },
  );
  assert.equal(runtime.getSnapshot().currentMessage, 'Meet at Bestine for 250 credits');

  // CM_forwardNpcConversationMessage literal fallback when StringId missing
  runtime.applyMessage(
    {
      code: 357,
      stringId: { table: 'missing', index: 0, name: 'gone' },
      prosePackage: {
        stringId: emptyStringId(),
        actor: emptyParticipant(),
        target: emptyParticipant(),
        other: emptyParticipant(),
        digitInteger: 0,
        digitFloat: 0,
        complexGrammar: false,
      },
      text: 'Literal fallback line',
    },
    { now: 60 },
  );
  assert.equal(runtime.getSnapshot().currentMessage, 'Literal fallback line');
});

test('enforces prototype-key guards, non-finite guards, malformed packet handling, and bounded caps', () => {
  const runtime = createNpcConversationRuntime({
    maxHistory: 4,
    maxResponses: 12,
    maxStfTables: 2,
    maxStfEntriesPerTable: 2,
  });

  // Prototype-key rejection on table names
  for (const badTable of ['__proto__', 'constructor', 'prototype', '']) {
    const res = runtime.registerStfTable(badTable, { a: '1' });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'invalidTableName');
  }

  // Prototype keys skipped inside entries object & maxStfEntriesPerTable cap
  const tricky = Object.create(null);
  tricky.__proto__ = 'bad';
  tricky.constructor = 'bad';
  tricky.prototype = 'bad';
  tricky.first = 'ok1';
  tricky.second = 'ok2';
  tricky.third = 'dropped';
  assert.equal(runtime.registerStfTable('t1', tricky).entryCount, 2);
  assert.equal(runtime.registerStfTable('t2', { x: '1' }).ok, true);
  assert.equal(runtime.registerStfTable('t3', { y: '2' }).reason, 'maxStfTablesExceeded');

  // Malformed / detached / wrong-opcode / unsupported-code packets
  assert.equal(runtime.applyPacket('not-bytes').ok, false);
  assert.equal(runtime.applyPacket(new Uint8Array(4)).reason, 'truncatedPacket');
  assert.equal(runtime.applyPacket(new Uint8Array(26)).reason, 'invalidEnvelope');

  const detached = new Uint8Array(30);
  detached.buffer.transfer();
  assert.equal(runtime.applyPacket(detached).reason, 'invalidPacket');

  const nonFinitePkt = new Uint8Array(makeControllerPacket(225, encodeNpcConversationSelect({}), 100n, 0));
  new DataView(nonFinitePkt.buffer, nonFinitePkt.byteOffset, nonFinitePkt.byteLength).setFloat32(22, NaN, true);
  assert.equal(runtime.applyPacket(nonFinitePkt).reason, 'nonFiniteEnvelopeValue');

  const unsupportedCodePkt = makeControllerPacket(999, new Uint8Array(0), 100n, 0);
  assert.equal(runtime.applyPacket(unsupportedCodePkt).reason, 'unsupportedCode');

  const truncatedPayload = new Uint8Array(26 + 2);
  truncatedPayload.set(makeControllerPacket(221, encodeStartNpcConversation({
    npcId: 1n, starter: 0, conversationName: 'c', appearanceOverrideTemplateCrc: 0,
  })).subarray(0, 28));
  assert.equal(runtime.applyPacket(truncatedPayload).reason, 'protocolError');

  // Non-finite arguments
  assert.equal(runtime.startConversation('100', { range: Infinity }).reason, 'nonFiniteRange');
  assert.equal(runtime.startConversation('100', { now: NaN }).reason, 'nonFiniteTime');
  assert.equal(runtime.selectResponse(NaN).reason, 'invalidChoice');

  // Bounded history ring buffer + keyboard shortcut hints 1..9 only
  runtime.applyMessage({ code: 221, npcId: '88' }, { now: 1 });
  for (let i = 1; i <= 6; i += 1) {
    runtime.applyMessage({ code: 223, message: `Line ${i}` }, { now: 1 + i });
  }
  const snapHist = runtime.getSnapshot();
  assert.equal(snapHist.history.length, 4);
  assert.deepEqual(snapHist.history.map((h) => h.text), ['Line 3', 'Line 4', 'Line 5', 'Line 6']);

  // 14 responses clamped to maxResponses=12, shortcuts 1..9 only on first 9
  const many = Array.from({ length: 14 }, (_, i) => `Option ${i + 1}`);
  runtime.applyMessage({ code: 224, responses: many }, { now: 20 });
  const snapResp = runtime.getSnapshot();
  assert.equal(snapResp.responses.length, 12);
  assert.equal(snapResp.responses[0].key, '1');
  assert.equal(snapResp.responses[8].key, '9');
  assert.equal(snapResp.responses[9].key, null);
  assert.equal(snapResp.responses[11].key, null);

  // Control characters and bidi overrides stripped
  runtime.applyMessage({ code: 223, message: 'Hi\u0000\u0007\u202E world' }, { now: 30 });
  assert.equal(runtime.getSnapshot().currentMessage, 'Hi world');

  // Non-finite prose values rejected
  const nfProse = runtime.applyMessage({
    code: 357,
    stringId: emptyStringId(),
    prosePackage: { digitFloat: Infinity, digitInteger: 0 },
    text: 'ignored',
  });
  assert.equal(nfProse.reason, 'nonFiniteProseValue');
});

test('subscribe notifies deterministically, unsubscribe is idempotent, and reset clears state', () => {
  const runtime = createNpcConversationRuntime();
  const seen = [];
  const unsub = runtime.subscribe((snap) => seen.push(snap.state));

  runtime.startConversation('12', { name: 'Scout' });
  runtime.applyMessage({ code: 221, npcId: '12' });
  runtime.applyMessage({ code: 223, message: 'Hello' });
  unsub();
  unsub(); // idempotent
  runtime.applyMessage({ code: 224, responses: ['Hi'] });

  assert.deepEqual(seen, ['opening', 'waiting', 'active']);

  const resetSnap = runtime.reset();
  assertDeepFrozen(resetSnap);
  assert.equal(resetSnap.active, false);
  assert.equal(resetSnap.state, 'idle');
  assert.equal(resetSnap.history.length, 0);
  assert.equal(resetSnap.packetCount, 0);
  assert.equal(resetSnap.rejectedCount, 0);
  assert.equal(resetSnap.stfTableCount, 0);
});

test('mountNpcConversationPanel renders pure DOM, handles 1..9 keyboard shortcuts, XSS, close, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const runtime = createNpcConversationRuntime();
  const sent = [];
  const closed = [];

  const panel = mountNpcConversationPanel(container, runtime, {
    document: doc,
    onSendPacket: (pkt) => sent.push(pkt),
    onClose: (res) => closed.push(res),
  });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'npc-conversation');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'npc-conversation');
  assert.equal(container.children.length, 1);

  runtime.startConversation('404', { name: 'Watto <script>alert(1)</script>', title: 'Junk Dealer' });
  runtime.applyMessage({ code: 221, npcId: '404', conversationName: 'watto_shop' });
  runtime.applyMessage({ code: 223, message: '<img src=x onerror=alert(1)> Credits are no good.' });
  runtime.applyMessage({ code: 224, responses: ['Buy parts', 'Haggle', 'Leave'] });

  // Speaker header & XSS-safe textContent (no injected HTML elements)
  assert.equal(panel.el.findByClass('pnc-speaker-name').textContent, 'Watto <script>alert(1)</script>');
  assert.equal(panel.el.findByClass('pnc-state-badge').textContent, 'active');
  assert.equal(panel.el.findByClass('pnc-message').textContent, '<img src=x onerror=alert(1)> Credits are no good.');
  assert.equal(panel.el.findByClass('pnc-message').children.length, 0);

  const buttons = panel.el.findAllByClass('pnc-response-btn');
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].dataset.key, '1');
  assert.equal(buttons[1].dataset.key, '2');
  assert.equal(buttons[2].dataset.key, '3');

  // Modifier keys and editable input targets are ignored
  const inputTarget = doc.createElement('input');
  panel.el.dispatchEvent('keydown', { key: '1', ctrlKey: true });
  panel.el.dispatchEvent('keydown', { key: '1', target: inputTarget });
  assert.equal(sent.length, 0);
  assert.equal(runtime.getSnapshot().state, 'active');

  // Out-of-range numeric key ignored
  panel.el.dispatchEvent('keydown', { key: '9' });
  assert.equal(sent.length, 0);

  // Numeric key '2' selects index 1 and sends CM_npcConversationSelect packet
  const keyEv = panel.el.dispatchEvent('keydown', { key: '2' });
  assert.equal(keyEv.defaultPrevented, true);
  assert.equal(sent.length, 1);
  assert.equal(runtime.getSnapshot().state, 'waiting');
  assert.equal(runtime.getSnapshot().history.at(-1).text, 'Haggle');

  // Next NPC reply & click selection
  runtime.applyMessage({ code: 223, message: 'Still haggling?' });
  runtime.applyMessage({ code: 224, responses: ['Deal'] });
  const dealBtn = panel.el.findAllByClass('pnc-response-btn')[0];
  dealBtn.dispatchEvent('click');
  assert.equal(sent.length, 2);
  assert.equal(runtime.getSnapshot().history.at(-1).text, 'Deal');

  // Close button stops conversation
  const closeBtn = panel.el.findByClass('pnc-close-btn');
  closeBtn.dispatchEvent('click');
  assert.equal(closed.length, 1);
  assert.equal(runtime.getSnapshot().state, 'idle');
  assert.equal(closeBtn.disabled, true);

  // Escape closes an active conversation
  runtime.applyMessage({ code: 221, npcId: '404' });
  panel.el.dispatchEvent('keydown', { key: 'Escape' });
  assert.equal(closed.length, 2);
  assert.equal(runtime.getSnapshot().state, 'idle');

  // Destroy is idempotent, removes element, detaches listeners, ignores subsequent updates
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.listeners.get('keydown')?.length ?? 0, 0);
  assert.equal(closeBtn.listeners.get('click')?.length ?? 0, 0);

  const before = panel.el.collectText();
  panel.update({ state: 'active', currentMessage: 'Should not render', responses: [{ index: 0, key: '1', text: 'Nope' }] });
  assert.equal(panel.el.collectText(), before);
});

test('static hygiene checks: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths', () => {
  const runtimeSrc = readFileSync(new URL('../lib/parity/live-npc-conversation.js', import.meta.url), 'utf8');
  const uiSrc = readFileSync(new URL('../public/parity-npc-conversation.js', import.meta.url), 'utf8');
  const testSrc = readFileSync(new URL('../test/parity-live-npc-conversation.test.js', import.meta.url), 'utf8');

  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(uiSrc), false, `Unsafe sink matched in public/parity-npc-conversation.js: ${re}`);
  }

  for (const [name, src] of [
    ['lib/parity/live-npc-conversation.js', runtimeSrc],
    ['public/parity-npc-conversation.js', uiSrc],
  ]) {
    assert.equal(/['"]node:/.test(src), false, `${name} must not import node:* modules`);
    assert.equal(/\bBuffer\b/.test(src), false, `${name} must not reference Buffer`);
  }

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const mathRandRe = new RegExp(`\\b${'Math'}\\.${'random'}\\s*\\(`);
  for (const [name, src] of [
    ['lib/parity/live-npc-conversation.js', runtimeSrc],
    ['public/parity-npc-conversation.js', uiSrc],
    ['test/parity-live-npc-conversation.test.js', testSrc],
  ]) {
    assert.equal(hostPathRe.test(src), false, `${name} contains a host path`);
    assert.equal(mathRandRe.test(src), false, `${name} must stay deterministic`);
  }
});

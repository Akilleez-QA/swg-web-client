import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { opcode } from '../lib/login.js';
import { parseParityMessage } from '../lib/parity/index.js';
import {
  parseChatEnterRoom,
  parseChatEnterRoomById,
  parseChatSendToRoom,
} from '../lib/parity/chat-room-messages.js';
import {
  parseChatChangeFriendStatus,
  parseChatChangeIgnoreStatus,
  parseChatRemoveAvatarFromRoom,
} from '../lib/parity/chat-social-messages.js';
import { parseChatInstantMessageToCharacter } from '../lib/parity/mail-misc-messages.js';
import {
  CM_CODES,
  CM_FLAGS,
  encodeObjControllerMessage,
  parseObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  CHAT_CHANNELS,
  createChatTabsRuntime,
  parseChatInput,
} from '../lib/parity/live-chat-tabs.js';
import { mountChatTabsPanel } from '../public/parity-chat-tabs.js';

// --- Deterministic binary wire writer matching Archive / AutoByteStream (LE) ---
class WireWriter {
  #parts = [];

  u8(v) {
    this.#parts.push(Buffer.from([v & 0xff]));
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

  avatar(gameCode, cluster, name) {
    return this.text(gameCode).text(cluster).text(name);
  }

  roomData(rd) {
    this.u32(rd.id)
      .u32(rd.roomType ?? 0)
      .u8(rd.moderated ? 1 : 0)
      .text(rd.path)
      .avatar(rd.owner.gameCode, rd.owner.cluster, rd.owner.name)
      .avatar(rd.creator.gameCode, rd.creator.cluster, rd.creator.name)
      .wide(rd.title ?? '');
    const mods = rd.moderators ?? [];
    this.i32(mods.length);
    for (const m of mods) this.avatar(m.gameCode, m.cluster, m.name);
    const inv = rd.invitees ?? [];
    this.i32(inv.length);
    for (const m of inv) this.avatar(m.gameCode, m.cluster, m.name);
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

// --- Minimal deterministic mock DOM ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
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
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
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

  addEventListener(event, handler) {
    let list = this.listeners.get(event);
    if (!list) {
      list = [];
      this.listeners.set(event, list);
    }
    list.push(handler);
  }

  removeEventListener(event, handler) {
    const list = this.listeners.get(event);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx !== -1) list.splice(idx, 1);
  }

  dispatchEvent(eventName) {
    const list = this.listeners.get(eventName) ?? [];
    const ev = { type: eventName, preventDefault() {} };
    for (const fn of [...list]) fn(ev);
  }

  findByClass(cls) {
    const classes = this.className.split(/\s+/).filter(Boolean);
    if (classes.includes(cls)) return this;
    for (const c of this.children) {
      const hit = c.findByClass(cls);
      if (hit) return hit;
    }
    return null;
  }

  findAllByClass(cls, out = []) {
    const classes = this.className.split(/\s+/).filter(Boolean);
    if (classes.includes(cls)) out.push(this);
    for (const c of this.children) c.findAllByClass(cls, out);
    return out;
  }

  collectText() {
    let out = this.textContent || '';
    for (const c of this.children) out += c.collectText();
    return out;
  }
}

function createMockDocument() {
  return {
    createElement(tag) {
      return new MockElement(tag, this);
    },
  };
}

test('CHAT_CHANNELS exposes all SWG channel keys and parseChatInput covers all slash commands', () => {
  assert.deepEqual(
    Object.values(CHAT_CHANNELS),
    ['spatial', 'group', 'guild', 'tell', 'planet', 'auction', 'combat', 'system', 'custom'],
  );

  // Plain text uses activeChannel
  const plain = parseChatInput('Hello Mos Eisley', { activeChannel: 'planet' });
  assert.equal(plain.ok, true);
  assert.equal(plain.kind, 'message');
  assert.equal(plain.channel, 'planet');
  assert.equal(plain.text, 'Hello Mos Eisley');

  // /tell & /t
  const tell = parseChatInput('/tell Luke Meet at the cantina');
  assert.equal(tell.ok, true);
  assert.equal(tell.kind, 'tell');
  assert.equal(tell.command, 'tell');
  assert.equal(tell.target, 'Luke');
  assert.equal(tell.text, 'Meet at the cantina');

  const tShort = parseChatInput('/t Leia Copy that');
  assert.equal(tShort.ok, true);
  assert.equal(tShort.kind, 'tell');
  assert.equal(tShort.alias, 't');
  assert.equal(tShort.target, 'Leia');
  assert.equal(tShort.text, 'Copy that');

  // /r & /reply
  assert.equal(parseChatInput('/r hello').error, 'no_reply_target');
  const replyShort = parseChatInput('/r On my way', { lastTellSender: 'Luke' });
  assert.equal(replyShort.ok, true);
  assert.equal(replyShort.command, 'reply');
  assert.equal(replyShort.target, 'Luke');
  assert.equal(replyShort.text, 'On my way');

  const replyLong = parseChatInput('/reply Stand by', { lastTellSender: 'Han' });
  assert.equal(replyLong.ok, true);
  assert.equal(replyLong.command, 'reply');
  assert.equal(replyLong.target, 'Han');
  assert.equal(replyLong.text, 'Stand by');

  // /g & /guild
  const grp = parseChatInput('/g Pull left');
  assert.equal(grp.ok, true);
  assert.equal(grp.channel, 'group');
  assert.equal(grp.text, 'Pull left');

  const gld = parseChatInput('/guild Raid in 5');
  assert.equal(gld.ok, true);
  assert.equal(gld.channel, 'guild');
  assert.equal(gld.text, 'Raid in 5');

  // /say & /spatial
  const say = parseChatInput('/say Greetings');
  assert.equal(say.ok, true);
  assert.equal(say.channel, 'spatial');
  assert.equal(say.text, 'Greetings');

  const spatial = parseChatInput('/spatial Looking for dancer');
  assert.equal(spatial.ok, true);
  assert.equal(spatial.channel, 'spatial');
  assert.equal(spatial.text, 'Looking for dancer');

  // /who, /friend, /ignore, /join, /leave
  const whoAll = parseChatInput('/who');
  assert.equal(whoAll.ok, true);
  assert.equal(whoAll.kind, 'who');
  assert.equal(whoAll.query, '');

  const whoFilt = parseChatInput('/who tatooine');
  assert.equal(whoFilt.ok, true);
  assert.equal(whoFilt.query, 'tatooine');

  const friend = parseChatInput('/friend Chewie');
  assert.equal(friend.ok, true);
  assert.equal(friend.kind, 'friend');
  assert.equal(friend.target, 'Chewie');

  const ignore = parseChatInput('/ignore Spammer');
  assert.equal(ignore.ok, true);
  assert.equal(ignore.kind, 'ignore');
  assert.equal(ignore.target, 'Spammer');

  const join = parseChatInput('/join SWG.tatooine.Trade');
  assert.equal(join.ok, true);
  assert.equal(join.kind, 'join');
  assert.equal(join.roomName, 'SWG.tatooine.Trade');
  assert.equal(join.channel, 'trade');

  const leaveExplicit = parseChatInput('/leave SWG.tatooine.Trade');
  assert.equal(leaveExplicit.ok, true);
  assert.equal(leaveExplicit.kind, 'leave');
  assert.equal(leaveExplicit.roomName, 'SWG.tatooine.Trade');
  assert.equal(leaveExplicit.channel, 'trade');

  const leaveActive = parseChatInput('/leave', { activeChannel: 'trade' });
  assert.equal(leaveActive.ok, true);
  assert.equal(leaveActive.kind, 'leave');
  assert.equal(leaveActive.channel, 'trade');

  // Errors & sanitization
  assert.equal(parseChatInput('').error, 'empty_input');
  assert.equal(parseChatInput('   \n\t  ').error, 'empty_input');
  assert.equal(parseChatInput(null).error, 'empty_input');
  assert.equal(parseChatInput('/tell').error, 'missing_target');
  assert.equal(parseChatInput('/tell Luke').error, 'missing_message');
  assert.equal(parseChatInput('/reply', { lastTellSender: 'Luke' }).error, 'missing_message');
  assert.equal(parseChatInput('/g').error, 'missing_message');
  assert.equal(parseChatInput('/guild').error, 'missing_message');
  assert.equal(parseChatInput('/say').error, 'missing_message');
  assert.equal(parseChatInput('/spatial').error, 'missing_message');
  assert.equal(parseChatInput('/friend').error, 'missing_target');
  assert.equal(parseChatInput('/ignore').error, 'missing_target');
  assert.equal(parseChatInput('/join').error, 'missing_channel');
  assert.equal(parseChatInput('/leave').error, 'missing_channel');
  assert.equal(parseChatInput('/unknowncmd hi').error, 'unknown_command');

  const sanitized = parseChatInput('/say hi\u0000\u202Ethere');
  assert.equal(sanitized.ok, true);
  assert.equal(sanitized.text, 'hithere');

  const capped = parseChatInput('/say 1234567890', { maxMessageLength: 10 });
  assert.equal(capped.ok, true);
  assert.equal(capped.text, '12345');
});

test('runtime processes real binary chat room, tell, system, social, and spatial packets', () => {
  let tick = 100;
  const runtime = createChatTabsRuntime({
    playerId: '77001',
    playerName: 'Alden',
    cluster: 'tatooine',
    clock: () => {
      tick += 10;
      return tick;
    },
  });

  // 1. ChatOnCreateRoom
  const me = { gameCode: 'SWG', cluster: 'tatooine', name: 'Alden' };
  const createRoomPkt = wireMessage('ChatOnCreateRoom', 4, (w) => {
    w.u32(0)
      .roomData({ id: 42, path: 'SWG.tatooine.Trade', owner: me, creator: me, title: 'Trade' })
      .u32(1);
  });
  assert.equal(runtime.applyPacket(createRoomPkt), true);
  assert.ok(runtime.getSnapshot().customChannels.includes('trade'));
  assert.equal(runtime.getSnapshot().rooms.length, 1);

  // Create custom tab for 'trade'
  const tabRes = runtime.createTab('Trade', ['trade']);
  assert.equal(tabRes.ok, true);

  // 2. ChatOnEnteredRoom
  const enteredPkt = wireMessage('ChatOnEnteredRoom', 5, (w) => {
    w.avatar('SWG', 'tatooine', 'Alden').u32(0).u32(42).u32(2);
  });
  assert.equal(runtime.applyPacket(enteredPkt), true);
  assert.ok(runtime.getSnapshot().joinedRooms.includes('SWG.tatooine.Trade'));

  // 3. ChatRoomMessage
  const roomMsgPkt = wireMessage('ChatRoomMessage', 5, (w) => {
    w.avatar('SWG', 'tatooine', 'Watto')
      .u32(42)
      .wide('WTS hyperdrive motivator')
      .wide('');
  });
  assert.equal(runtime.applyPacket(roomMsgPkt), true);

  // 4. ChatInstantMessageToClient (tell)
  const tellPkt = wireMessage('ChatInstantMessageToClient', 4, (w) => {
    w.avatar('SWG', 'tatooine', 'Mara')
      .wide('Meet at Bestine starport')
      .wide('');
  });
  assert.equal(runtime.applyPacket(tellPkt), true);
  assert.equal(runtime.getSnapshot().lastTellSender, 'Mara');

  // 5. ChatSystemMessage
  const sysPkt = wireMessage('ChatSystemMessage', 4, (w) => {
    w.u8(0x01)
      .wide('Server restart in 30 minutes.')
      .wide('');
  });
  assert.equal(runtime.applyPacket(sysPkt), true);

  // 6. ObjControllerMessage CM_spatialChatReceive
  const spatialPkt = encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.DEST_AUTH_CLIENT,
    code: CM_CODES.CM_spatialChatReceive,
    target: '77001',
    value: 0,
    payload: {
      sourceId: '88002',
      targetId: '0',
      text: 'Anyone seen Obi-Wan?',
      flags: 0,
      volume: 0,
      chatType: 0,
      moodType: 0,
      language: 0,
      outOfBand: '',
      sourceName: 'Jawa',
    },
  });
  assert.equal(runtime.applyPacket(spatialPkt), true);

  // 7. ChatOnChangeFriendStatus & ChatOnChangeIgnoreStatus
  const friendPkt = wireMessage('ChatOnChangeFriendStatus', 6, (w) => {
    w.id('77001')
      .avatar('SWG', 'tatooine', 'Biggs')
      .u32(3)
      .bool(true)
      .u32(0);
  });
  const ignorePkt = wireMessage('ChatOnChangeIgnoreStatus', 6, (w) => {
    w.id('77001')
      .avatar('SWG', 'tatooine', 'Griefer')
      .u32(4)
      .bool(true)
      .u32(0);
  });
  assert.equal(runtime.applyPacket(friendPkt), true);
  assert.equal(runtime.applyPacket(ignorePkt), true);

  // Ignored sender packet is dropped from visible history
  const ignoredTell = wireMessage('ChatInstantMessageToClient', 4, (w) => {
    w.avatar('SWG', 'tatooine', 'Griefer').wide('spam').wide('');
  });
  assert.equal(runtime.applyPacket(ignoredTell), true);
  assert.equal(runtime.getSnapshot().stats.ignoredDropped, 1);

  // Invalid / truncated packets never throw
  assert.equal(runtime.applyPacket(null), false);
  assert.equal(runtime.applyPacket(new Uint8Array([0, 1, 2])), false);
  assert.equal(runtime.getSnapshot().stats.packetsInvalid, 2);

  // Verify channel filtering per tab
  assert.equal(runtime.selectTab(tabRes.id), true);
  const tradeMsgs = runtime.getSnapshot().messages;
  assert.equal(tradeMsgs.length, 1);
  assert.equal(tradeMsgs[0].sender, 'Watto');
  assert.equal(tradeMsgs[0].text, 'WTS hyperdrive motivator');

  assert.equal(runtime.selectTab('tells'), true);
  const tellMsgs = runtime.getSnapshot().messages;
  assert.equal(tellMsgs.length, 1);
  assert.equal(tellMsgs[0].sender, 'Mara');

  assert.equal(runtime.selectTab('main'), true);
  const mainTexts = runtime.getSnapshot().messages.map((m) => m.text);
  assert.ok(mainTexts.includes('Anyone seen Obi-Wan?'));
  assert.ok(mainTexts.includes('Server restart in 30 minutes.'));
  assert.equal(mainTexts.includes('spam'), false);

  // 8. ChatOnLeaveRoom
  const leavePkt = wireMessage('ChatOnLeaveRoom', 5, (w) => {
    w.avatar('SWG', 'tatooine', 'Alden').u32(0).u32(42).u32(5);
  });
  assert.equal(runtime.applyPacket(leavePkt), true);
  assert.equal(runtime.getSnapshot().joinedRooms.includes('SWG.tatooine.Trade'), false);
});

test('runtime submitInput emits valid binary SWG packets for every slash command', () => {
  const emitted = [];
  const runtime = createChatTabsRuntime({
    playerId: '99123',
    playerName: 'Alden',
    cluster: 'naboo',
    clock: () => 1000,
    onSendPacket: (pkt) => emitted.push(pkt),
  });

  // Seed incoming tell so /r works
  runtime.applyPacket(wireMessage('ChatInstantMessageToClient', 4, (w) => {
    w.avatar('SWG', 'naboo', 'Padme').wide('Ping').wide('');
  }));

  const sayRes = runtime.submitInput('/say Hello Theed');
  assert.equal(sayRes.ok, true);
  const parsedSay = parseObjControllerMessage(sayRes.packet);
  assert.equal(parsedSay.code, CM_CODES.CM_spatialChatSend);
  assert.equal(parsedSay.payload.text, 'Hello Theed');

  const tellRes = runtime.submitInput('/tell Sabe Ready');
  assert.equal(tellRes.ok, true);
  const parsedTell = parseChatInstantMessageToCharacter(tellRes.packet);
  assert.equal(parsedTell.characterName.name, 'Sabe');
  assert.equal(parsedTell.message, 'Ready');
  assert.equal(parseParityMessage(tellRes.packet).type, 'ChatInstantMessageToCharacter');

  const replyRes = runtime.submitInput('/r Copy');
  assert.equal(replyRes.ok, true);
  const parsedReply = parseChatInstantMessageToCharacter(replyRes.packet);
  assert.equal(parsedReply.characterName.name, 'Padme');
  assert.equal(parsedReply.message, 'Copy');

  const grpRes = runtime.submitInput('/g Move up');
  assert.equal(grpRes.ok, true);
  assert.equal(parseChatSendToRoom(grpRes.packet).message, 'Move up');

  const gldRes = runtime.submitInput('/guild Defend base');
  assert.equal(gldRes.ok, true);
  assert.equal(parseChatSendToRoom(gldRes.packet).message, 'Defend base');

  const whoRes = runtime.submitInput('/who naboo');
  assert.equal(whoRes.ok, true);
  const parsedWho = parseObjControllerMessage(whoRes.packet);
  assert.equal(parsedWho.code, CM_CODES.CM_commandQueueEnqueue);
  assert.equal(parsedWho.payload.commandHash, opcode('who'));
  assert.equal(parsedWho.payload.params, 'naboo');

  const friendRes = runtime.submitInput('/friend Panaka');
  assert.equal(friendRes.ok, true);
  assert.equal(parseChatChangeFriendStatus(friendRes.packet).friendName.name, 'Panaka');
  assert.equal(parseChatChangeFriendStatus(friendRes.packet).add, true);

  const ignoreRes = runtime.submitInput('/ignore Troll');
  assert.equal(ignoreRes.ok, true);
  assert.equal(parseChatChangeIgnoreStatus(ignoreRes.packet).friendName.name, 'Troll');
  assert.equal(parseChatChangeIgnoreStatus(ignoreRes.packet).ignore, true);

  const joinRes = runtime.submitInput('/join SWG.naboo.Craft');
  assert.equal(joinRes.ok, true);
  assert.equal(parseChatEnterRoom(joinRes.packet).roomName, 'SWG.naboo.Craft');
  assert.ok(runtime.getSnapshot().customChannels.includes('craft'));

  // Joining a room already mapped by id emits ChatEnterRoomById
  const me = { gameCode: 'SWG', cluster: 'naboo', name: 'Alden' };
  runtime.applyPacket(wireMessage('ChatOnCreateRoom', 4, (w) => {
    w.u32(0).roomData({ id: 55, path: 'SWG.naboo.Cantina', owner: me, creator: me, title: 'Cantina' }).u32(1);
  }));
  const joinByIdRes = runtime.submitInput('/join SWG.naboo.Cantina');
  assert.equal(parseChatEnterRoomById(joinByIdRes.packet).roomId, 55);

  const leaveRes = runtime.submitInput('/leave SWG.naboo.Craft');
  assert.equal(leaveRes.ok, true);
  assert.equal(parseChatRemoveAvatarFromRoom(leaveRes.packet).roomName, 'SWG.naboo.Craft');

  assert.equal(emitted.length, 11);

  runtime.reset();
  const after = runtime.getSnapshot();
  assert.equal(after.history.length, 0);
  assert.equal(after.lastTellSender, null);
  assert.equal(after.lastWhoQuery, null);
  assert.equal(after.friends.length, 0);
  assert.equal(after.ignored.length, 0);
  assert.equal(after.stats.packetsApplied, 0);
});

test('runtime enforces bounded ring buffer and notifies subscribers cleanly', () => {
  const runtime = createChatTabsRuntime({ maxHistory: 5, clock: () => 42 });
  let notifications = 0;
  const unsub = runtime.subscribe(() => {
    notifications += 1;
  });

  for (let i = 1; i <= 12; i += 1) {
    runtime.applyMessage({
      channel: 'spatial',
      sender: `User${i}`,
      text: `msg-${i}`,
    });
  }

  const snap = runtime.getSnapshot();
  assert.equal(snap.history.length, 5);
  assert.equal(snap.historyCount, 5);
  assert.equal(snap.maxHistory, 5);
  assert.deepEqual(snap.history.map((m) => m.text), ['msg-8', 'msg-9', 'msg-10', 'msg-11', 'msg-12']);
  assert.equal(snap.messages.length, 5);
  assert.equal(notifications, 12);

  unsub();
  runtime.applyMessage({ channel: 'spatial', sender: 'User13', text: 'msg-13' });
  assert.equal(notifications, 12);
});

test('static sink check: pure DOM only and zero unsafe sinks or node-only imports', () => {
  const uiSrc = readFileSync(new URL('../public/parity-chat-tabs.js', import.meta.url), 'utf8');
  const rtSrc = readFileSync(new URL('../lib/parity/live-chat-tabs.js', import.meta.url), 'utf8');
  const badSinkRe = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\b/;

  assert.equal(badSinkRe.test(uiSrc), false, 'public/parity-chat-tabs.js contains unsafe sink');
  assert.equal(badSinkRe.test(rtSrc), false, 'lib/parity/live-chat-tabs.js contains unsafe sink');
  assert.equal(/from\s+['"]node:|require\s*\(/.test(uiSrc), false);
  assert.equal(/from\s+['"]node:|require\s*\(/.test(rtSrc), false);
});

test('mountChatTabsPanel supports mount, tab switching, XSS-safe rendering, submit bar, update, and destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const runtime = createChatTabsRuntime({ playerId: '501', playerName: 'Tester', clock: () => 1 });
  const sent = [];

  const panel = mountChatTabsPanel(container, runtime, {
    document: doc,
    onSendPacket: (pkt) => sent.push(pkt),
  });

  assert.equal(panel.el.dataset.parityFeature, 'chat-tabs');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'chat-tabs');
  assert.equal(container.children.length, 1);

  runtime.applyMessage({ channel: 'spatial', sender: 'Eve', text: '<img src=x onerror=alert(1)>' });
  runtime.applyMessage({ channel: 'combat', sender: 'Combat', text: 'Hit stormtrooper for 120' });
  runtime.applyMessage({ channel: 'tell', sender: 'Zed', text: 'Secret whisper' });

  // Main tab has spatial & tell, not combat
  const mainText = panel.el.collectText();
  assert.match(mainText, /<img src=x onerror=alert\(1\)>/);
  assert.match(mainText, /Secret whisper/);
  assert.doesNotMatch(mainText, /Hit stormtrooper/);

  // Unread badge visible on inactive combat tab
  const tabs = panel.el.findAllByClass('pct-tab');
  const combatTab = tabs.find((b) => b.dataset.tabId === 'combat');
  assert.ok(combatTab);
  assert.match(combatTab.textContent, /\(1\)/);

  // Switch tab via DOM click
  combatTab.dispatchEvent('click');
  const combatText = panel.el.collectText();
  assert.match(combatText, /Hit stormtrooper for 120/);
  assert.doesNotMatch(combatText, /Secret whisper/);
  assert.equal(panel.el.findByClass('pct-active-channel').textContent, '#combat');

  // Submit invalid input shows status error without clearing input
  const input = panel.el.findByClass('pct-input');
  const form = panel.el.findByClass('pct-input-form');
  input.value = '/bogus test';
  form.dispatchEvent('submit');
  assert.match(panel.el.findByClass('pct-status').textContent, /unknown_command/);
  assert.equal(input.value, '/bogus test');

  // Submit valid input sends packet and clears input
  input.value = '/tell Zed Roger that';
  form.dispatchEvent('submit');
  assert.equal(input.value, '');
  assert.equal(sent.length, 1);
  assert.equal(parseChatInstantMessageToCharacter(sent[0]).characterName.name, 'Zed');
  assert.equal(panel.el.findByClass('pct-active-channel').textContent, '#tell');

  // Destroy removes element and detaches listeners
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(form.listeners.get('submit')?.length ?? 0, 0);

  const before = panel.el.collectText();
  panel.update(runtime.getSnapshot());
  assert.equal(panel.el.collectText(), before);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { opcode } from '../lib/login.js';
import {
  CONTROLLER_WAVE7_CODES,
  encodeCharacterMatchRetrieved,
} from '../lib/parity/controller-wave7.js';
import { CommunitySocialModel } from '../lib/parity/ui-mediators-tier6.js';
import {
  LFG_COMMUNITY_LIMITS,
  LFG_ROLES,
  createLfgCommunitySearchRuntime,
} from '../lib/parity/live-lfg-community-search.js';
import { mountLfgCommunitySearchPanel } from '../public/parity-lfg-community-search.js';

// --- Deterministic binary writer for SWG wire packets ---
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

  avatar(name, cluster = 'testcluster', gameCode = 'SWG') {
    return this.text(gameCode).text(cluster).text(name);
  }

  build() {
    const total = Buffer.concat(this.#parts);
    return new Uint8Array(total.buffer, total.byteOffset, total.byteLength);
  }
}

function buildChatOnChangeFriendStatus({ friendName, add, resultCode = 0, sequence = 1, character = 100n }) {
  return new WireWriter()
    .u16(6)
    .u32(opcode('ChatOnChangeFriendStatus'))
    .id(character)
    .avatar(friendName)
    .u32(sequence)
    .bool(add)
    .u32(resultCode)
    .build();
}

function buildChatOnChangeIgnoreStatus({ ignoreName, ignore, resultCode = 0, sequence = 2, character = 100n }) {
  return new WireWriter()
    .u16(6)
    .u32(opcode('ChatOnChangeIgnoreStatus'))
    .id(character)
    .avatar(ignoreName)
    .u32(sequence)
    .bool(ignore)
    .u32(resultCode)
    .build();
}

function buildChatFriendsListUpdate({ characterName, isOnline }) {
  return new WireWriter()
    .u16(3)
    .u32(opcode('ChatFriendsListUpdate'))
    .avatar(characterName)
    .bool(isOnline)
    .build();
}

function buildChatOnGetFriendsList(names, character = 100n) {
  const w = new WireWriter()
    .u16(3)
    .u32(opcode('ChatOnGetFriendsList'))
    .id(character)
    .u32(names.length);
  for (const name of names) w.avatar(name);
  return w.build();
}

function buildChatOnGetIgnoreList(names, character = 100n) {
  const w = new WireWriter()
    .u16(3)
    .u32(opcode('ChatOnGetIgnoreList'))
    .id(character)
    .u32(names.length);
  for (const name of names) w.avatar(name);
  return w.build();
}

function buildObjControllerPacket(code, payloadBuf, target = 100n) {
  const header = new WireWriter()
    .u16(5)
    .u32(opcode('ObjControllerMessage'))
    .u32(0x18)
    .i32(code)
    .id(target)
    .f32(0)
    .build();
  const out = new Uint8Array(header.length + payloadBuf.length);
  out.set(header, 0);
  out.set(payloadBuf, header.length);
  return out;
}

function makeClock(start = 1000) {
  let now = start;
  return {
    tick(delta = 10) {
      now += delta;
      return now;
    },
    fn() {
      return now;
    },
  };
}

// --- Pure mock DOM for panel tests ---
class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.checked = false;
    this.selected = false;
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

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(handler);
  }

  removeEventListener(event, handler) {
    const list = this.listeners.get(event);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatch(event, payload = {}) {
    const list = this.listeners.get(event);
    if (!list) return;
    const evt = {
      type: event,
      target: this,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...payload,
    };
    for (const fn of [...list]) fn(evt);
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

function findAll(root, pred, out = []) {
  if (pred(root)) out.push(root);
  for (const child of root.children) findAll(child, pred, out);
  return out;
}

function findOne(root, pred) {
  return findAll(root, pred)[0] ?? null;
}

function countListeners(root) {
  let total = 0;
  for (const list of root.listeners.values()) total += list.length;
  for (const child of root.children) total += countListeners(child);
  return total;
}

test('CommunitySocialModel integration and friend/ignore mutual exclusion', () => {
  // Confirm upstream CommunitySocialModel behavior directly
  const model = new CommunitySocialModel({ maxListSize: 10 });
  assert.equal(model.addFriend('Mara', { online: true, planet: 'naboo', note: 'scout' }).ok, true);
  assert.equal(model.addIgnore('Mara').ok, true);
  assert.equal(model.getFriends().length, 0);
  assert.equal(model.isIgnored('mara'), true);
  assert.equal(model.addFriend('mara').code, 'is_ignored');

  // Now verify runtime mutual exclusion & deep-frozen snapshots
  const clock = makeClock(500);
  const rt = createLfgCommunitySearchRuntime({ clock: clock.fn, maxListSize: 5 });

  assert.equal(rt.addFriend('Luke', 'pilot').ok, true);
  assert.equal(rt.addFriend('Han', { online: true, planet: 'tatooine', note: 'smuggler' }).ok, true);
  assert.equal(rt.addIgnore('Vader').ok, true);

  // Adding ignored player as friend must fail (case-insensitive)
  const blocked = rt.addFriend('vader', 'nope');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'is_ignored');

  // Ignoring an existing friend removes them from friends list
  const ignRes = rt.addIgnore('luke');
  assert.equal(ignRes.ok, true);
  assert.equal(ignRes.removedFromFriends, true);

  const snap = rt.getSnapshot();
  assert.deepEqual(snap.friends.map((f) => f.name), ['Han']);
  assert.equal(snap.onlineFriendsCount, 1);
  assert.deepEqual(snap.ignored.map((i) => i.name), ['luke', 'Vader']);
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.friends), true);
  assert.equal(Object.isFrozen(snap.friends[0]), true);
  assert.equal(Object.isFrozen(snap.lfgFlags), true);
  assert.equal(Object.isFrozen(snap.lfgFlags.activities), true);
  assert.throws(() => { snap.friends.push({ name: 'X' }); }, TypeError);
  assert.throws(() => { snap.friends[0].note = 'tampered'; }, TypeError);

  assert.equal(rt.removeIgnore('Luke').removed, true);
  assert.equal(rt.addFriend('Luke', 're-added').ok, true);
  assert.equal(rt.removeFriend('Han').removed, true);
  assert.deepEqual(rt.getSnapshot().friends.map((f) => f.name), ['Luke']);
});

test('wire packet ingestion for chat social messages and CM_characterMatchRetrieved', () => {
  const clock = makeClock(1000);
  const rt = createLfgCommunitySearchRuntime({ clock: clock.fn });

  // Friends/Ignore wire lifecycle
  assert.equal(rt.applyPacket(buildChatOnGetFriendsList(['Leia', 'Chewie'])).ok, true);
  assert.equal(rt.applyPacket(buildChatOnGetIgnoreList(['Jabba'])).ok, true);
  assert.equal(rt.applyPacket(buildChatFriendsListUpdate({ characterName: 'Leia', isOnline: true })).ok, true);
  assert.equal(rt.applyPacket(buildChatOnChangeFriendStatus({ friendName: 'Jabba', add: true })).ok, true);
  assert.equal(rt.applyPacket(buildChatOnChangeFriendStatus({ friendName: 'Lando', add: true })).ok, true);
  assert.equal(rt.applyPacket(buildChatOnChangeFriendStatus({ friendName: 'BlockedFail', add: true, resultCode: 4 })).ok, true);
  assert.equal(rt.applyPacket(buildChatOnChangeIgnoreStatus({ ignoreName: 'Greedo', ignore: true })).ok, true);

  // CM_characterMatchRetrieved (487) inside ObjControllerMessage
  const matchPayload = encodeCharacterMatchRetrieved({
    matchingCharacterData: [
      {
        characterId: 1001n,
        characterName: 'Ahsoka',
        species: 2,
        profession: 7, // medic
        level: 85,
        faction: 1,
        guildName: 'Fulcrum',
        guildAbbrev: 'FLC',
        groupId: 9001n,
        locationPlanet: 'Naboo',
        locationRegion: 'Theed',
        locationPlayerCity: '',
        ctsSourceGalaxy: ['Corellia'],
        characterInterests: { numInUseBytes: 1, numInUseBits: 4, bytes: [0b00000011] }, // helper + roleplay
      },
      {
        characterId: 1002n,
        characterName: 'Greedo', // ignored -> must be excluded from searchResults
        species: 5,
        profession: 1, // bounty_hunter
        level: 80,
        faction: 2,
        guildName: 'Cantina',
        guildAbbrev: 'CNT',
        groupId: 0n,
        locationPlanet: 'Tatooine',
        locationRegion: 'Mos Eisley',
        locationPlayerCity: '',
        ctsSourceGalaxy: [],
        characterInterests: { numInUseBytes: 1, numInUseBits: 4, bytes: [0b00000100] }, // pvp
      },
      {
        characterId: 1003n,
        characterName: 'ShadowScout',
        species: 1,
        profession: 11, // spy
        level: 90,
        faction: 0,
        guildName: 'Hidden',
        guildAbbrev: 'HDN',
        groupId: 0n,
        locationPlanet: 'Corellia',
        locationRegion: 'Coronet',
        locationPlayerCity: '',
        ctsSourceGalaxy: [],
        characterInterests: { numInUseBytes: 1, numInUseBits: 4, bytes: [0b00001000] }, // anonymous
      },
    ],
    matchingCharacterBiography: [
      { characterId: 1001n, biography: 'Friendly healer looking for instances.' },
    ],
    matchingCharacterGroup: [
      {
        characterId: 1001n,
        members: [
          { groupMemberId: 1001n, groupMemberName: 'Ahsoka', groupMemberLevel: 85, groupMemberProfession: 7 },
          { groupMemberId: 1009n, groupMemberName: 'Rex', groupMemberLevel: 84, groupMemberProfession: 2 },
        ],
      },
    ],
    hasMoreMatches: true,
  });

  const controllerPkt = buildObjControllerPacket(CONTROLLER_WAVE7_CODES.CM_characterMatchRetrieved, matchPayload);
  const res = rt.applyPacket(controllerPkt);
  assert.equal(res.ok, true);
  assert.equal(res.applied, true);
  assert.equal(res.type, 'CM_characterMatchRetrieved');

  let snap = rt.getSnapshot();
  assert.equal(snap.friends.some((f) => f.name === 'Jabba'), false);
  assert.equal(snap.friends.some((f) => f.name === 'BlockedFail'), false);
  assert.equal(snap.friends.find((f) => f.name === 'Leia').online, true);
  assert.equal(snap.onlineFriendsCount, 1);
  assert.equal(snap.hasMoreMatches, true);
  assert.equal(snap.matches.length, 3);
  // Default search excludes ignored (Greedo) and anonymous (ShadowScout)
  assert.deepEqual(snap.searchResults.map((m) => m.characterName), ['Ahsoka']);
  assert.equal(snap.searchResults[0].profession, 'medic');
  assert.equal(snap.searchResults[0].helper, true);
  assert.equal(snap.searchResults[0].roleplay, true);
  assert.equal(snap.searchResults[0].biography, 'Friendly healer looking for instances.');
  assert.equal(snap.searchResults[0].groupMembers.length, 2);

  // Include anonymous players in search
  assert.equal(rt.setSearchCriteria({ includeAnonymous: true }).ok, true);
  snap = rt.getSnapshot();
  assert.deepEqual(snap.searchResults.map((m) => m.characterName), ['ShadowScout', 'Ahsoka']);

  // Narrow by planet + helper flag
  assert.equal(rt.setSearchCriteria({ planet: 'Naboo', helperOnly: true, minLevel: 80, maxLevel: 90 }).ok, true);
  snap = rt.getSnapshot();
  assert.deepEqual(snap.searchResults.map((m) => m.characterName), ['Ahsoka']);

  // Malformed/truncated/non-Uint8Array packets are rejected safely without throwing
  assert.equal(rt.applyPacket(null).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  assert.equal(rt.applyPacket(buildObjControllerPacket(487, new Uint8Array([1, 2]))).ok, false);
  assert.ok(rt.getSnapshot().stats.packetsInvalid >= 3);
});

test('LFG flags, prototype-key guards, non-finite guards, and history ring buffer', () => {
  const clock = makeClock(2000);
  const rt = createLfgCommunitySearchRuntime({
    clock: clock.fn,
    maxHistoryEntries: 3,
    maxListSize: 2,
    maxMatches: 2,
  });

  // LFG flags valid update
  assert.equal(LFG_ROLES.includes('healer'), true);
  assert.equal(rt.setLfgFlags({
    active: true,
    role: 'healer',
    minLevel: 40,
    maxLevel: 90,
    helper: true,
    roleplay: true,
    pvp: false,
    anonymous: false,
    planet: 'Naboo',
    activities: ['Instance', 'Quest'],
  }).ok, true);
  const flags = rt.getSnapshot().lfgFlags;
  assert.equal(flags.active, true);
  assert.equal(flags.role, 'healer');
  assert.equal(flags.planet, 'naboo');
  assert.deepEqual(flags.activities, ['instance', 'quest']);

  // Prototype-key guards
  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.addFriend(badKey).ok, false);
    assert.equal(rt.removeFriend(badKey).ok, false);
    assert.equal(rt.addIgnore(badKey).ok, false);
    assert.equal(rt.removeIgnore(badKey).ok, false);
    assert.equal(rt.recordPlayerHistory({ playerName: badKey, action: 'tell' }).ok, false);
    const evilObj = JSON.parse(`{"${badKey}":{"polluted":true}}`);
    assert.equal(rt.setLfgFlags(evilObj).code, 'forbidden_key');
    assert.equal(rt.setSearchCriteria(evilObj).code, 'forbidden_key');
    assert.equal(rt.recordPlayerHistory(evilObj).code, 'forbidden_key');
    assert.equal(rt.applyMessage(evilObj).ok, false);
  }
  assert.equal(({}).polluted, undefined);

  // Non-finite numeric guards & inverted range
  for (const badNum of [NaN, Infinity, -Infinity]) {
    assert.equal(rt.setLfgFlags({ minLevel: badNum }).code, 'invalid_number');
    assert.equal(rt.setLfgFlags({ maxLevel: badNum }).code, 'invalid_number');
    assert.equal(rt.setSearchCriteria({ minLevel: badNum }).code, 'invalid_number');
    assert.equal(rt.setSearchCriteria({ maxLevel: badNum }).code, 'invalid_number');
    assert.equal(rt.recordPlayerHistory({ playerName: 'Wedge', action: 'trade', timestampMs: badNum }).code, 'invalid_timestamp');
  }
  assert.equal(rt.setLfgFlags({ minLevel: 80, maxLevel: 20 }).code, 'invalid_level_range');
  assert.equal(rt.setSearchCriteria({ minLevel: 70, maxLevel: 30 }).code, 'invalid_level_range');

  // Bounded list cap
  assert.equal(rt.addFriend('One').ok, true);
  assert.equal(rt.addFriend('Two').ok, true);
  assert.equal(rt.addFriend('Three').code, 'list_full');

  // Ring buffer history eviction (maxHistoryEntries = 3)
  rt.recordPlayerHistory({ playerName: 'P1', action: 'group', detail: 'd1', timestampMs: clock.tick(10) });
  rt.recordPlayerHistory({ playerName: 'P2', action: 'trade', detail: 'd2', timestampMs: clock.tick(10) });
  rt.recordPlayerHistory({ playerName: 'P3', action: 'tell', detail: 'd3', timestampMs: clock.tick(10) });
  rt.recordPlayerHistory({ playerName: 'P4', action: 'buff', detail: 'd4', timestampMs: clock.tick(10) });
  const snap = rt.getSnapshot();
  assert.equal(snap.history.length, 3);
  assert.deepEqual(snap.history.map((h) => h.playerName), ['P2', 'P3', 'P4']);
  assert.ok(snap.stats.historyEvicted >= 1);

  // Bounded matches cap (maxMatches = 2)
  assert.equal(rt.applyMessage({
    type: 'CM_characterMatchRetrieved',
    matchingCharacterData: [
      { characterId: 1n, characterName: 'M1', level: 10, profession: 1 },
      { characterId: 2n, characterName: 'M2', level: 20, profession: 2 },
      { characterId: 3n, characterName: 'M3', level: 30, profession: 3 },
    ],
    matchingCharacterBiography: [],
    matchingCharacterGroup: [],
    hasMoreMatches: false,
  }).ok, true);
  assert.equal(rt.getSnapshot().matches.length, 2);
  assert.deepEqual(rt.getSnapshot().matches.map((m) => m.characterName), ['M3', 'M2']);

  // Limits exposed & subscribe/reset work
  assert.equal(LFG_COMMUNITY_LIMITS.maxLevel, 90);
  let notifications = 0;
  const unsub = rt.subscribe(() => { notifications += 1; });
  rt.reset();
  assert.equal(notifications, 1);
  assert.equal(rt.getSnapshot().friends.length, 0);
  assert.equal(rt.getSnapshot().matches.length, 0);
  assert.equal(rt.getSnapshot().history.length, 0);
  unsub();
  rt.addFriend('AfterUnsub');
  assert.equal(notifications, 1);
});

test('mountLfgCommunitySearchPanel renders tabs, handles interactions, escapes XSS, and destroys idempotently', () => {
  const clock = makeClock(3000);
  const rt = createLfgCommunitySearchRuntime({ clock: clock.fn });
  const doc = createMockDocument();
  const container = doc.createElement('div');

  const panel = mountLfgCommunitySearchPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'lfg-community-search');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'lfg-community-search');

  const tabBtns = findAll(panel.el, (n) => n.dataset?.tab);
  assert.deepEqual(tabBtns.map((b) => b.dataset.tab), ['friends', 'ignore', 'lfg', 'history']);

  // Add friend with XSS payload via form
  const xssName = '<script>alert(1)</script>';
  const xssNote = '<img src=x onerror=evil()>';
  const friendNameInput = findOne(panel.el, (n) => n.dataset?.field === 'friend-name');
  const friendNoteInput = findOne(panel.el, (n) => n.dataset?.field === 'friend-note');
  const friendForm = findOne(panel.el, (n) => n.dataset?.role === 'add-friend-form');
  friendNameInput.value = xssName;
  friendNoteInput.value = xssNote;
  friendForm.dispatch('submit');

  const friendsList = findOne(panel.el, (n) => n.dataset?.role === 'friends-list');
  assert.equal(friendsList.children.length, 1);
  const renderedName = findOne(friendsList, (n) => n.className === 'plcs-name');
  assert.equal(renderedName.textContent, xssName);
  assert.equal(findAll(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(n.tagName)).length, 0);

  // Switch to Ignore tab and ignore the XSS player (auto-removes from friends)
  tabBtns.find((b) => b.dataset.tab === 'ignore').dispatch('click');
  assert.equal(findOne(panel.el, (n) => n.dataset?.pane === 'ignore').hidden, false);
  const ignoreInput = findOne(panel.el, (n) => n.dataset?.field === 'ignore-name');
  const ignoreForm = findOne(panel.el, (n) => n.dataset?.role === 'add-ignore-form');
  ignoreInput.value = xssName;
  ignoreForm.dispatch('submit');
  assert.equal(rt.getSnapshot().friends.length, 0);
  assert.equal(rt.getSnapshot().ignored.length, 1);

  // Attempting to re-add ignored player as friend surfaces error status
  friendNameInput.value = xssName;
  friendForm.dispatch('submit');
  const statusEl = findOne(panel.el, (n) => n.dataset?.role === 'status');
  assert.match(statusEl.textContent, /ignored/i);

  // Populate match and test LFG & Search tab
  rt.applyMessage({
    type: 'CM_characterMatchRetrieved',
    matchingCharacterData: [
      {
        characterId: 77n,
        characterName: 'ObiWan',
        species: 0,
        profession: 5,
        level: 88,
        faction: 1,
        guildName: 'Order',
        guildAbbrev: 'ORD',
        groupId: 0n,
        locationPlanet: 'tatooine',
        locationRegion: 'Anchorhead',
        locationPlayerCity: '',
        ctsSourceGalaxy: [],
        characterInterests: { numInUseBytes: 1, numInUseBits: 4, bytes: [0b00000001] },
      },
    ],
    matchingCharacterBiography: [{ characterId: 77n, biography: '<b>Hello there</b>' }],
    matchingCharacterGroup: [],
    hasMoreMatches: true,
  });

  tabBtns.find((b) => b.dataset.tab === 'lfg').dispatch('click');
  const matchesList = findOne(panel.el, (n) => n.dataset?.role === 'matches-list');
  assert.equal(matchesList.children.length, 1);
  const bioEl = findOne(matchesList, (n) => n.className === 'plcs-match-bio');
  assert.equal(bioEl.textContent, '<b>Hello there</b>');
  assert.match(findOne(panel.el, (n) => n.dataset?.role === 'more-matches').textContent, /More matches/i);

  // Update LFG flags & search via forms
  const lfgActive = findOne(panel.el, (n) => n.dataset?.field === 'lfg-active');
  const lfgRole = findOne(panel.el, (n) => n.dataset?.field === 'lfg-role');
  lfgActive.checked = true;
  lfgRole.value = 'support';
  findOne(panel.el, (n) => n.dataset?.role === 'lfg-flags-form').dispatch('submit');
  assert.equal(rt.getSnapshot().lfgFlags.active, true);
  assert.equal(rt.getSnapshot().lfgFlags.role, 'support');

  const searchPlanet = findOne(panel.el, (n) => n.dataset?.field === 'search-planet');
  searchPlanet.value = 'naboo';
  findOne(panel.el, (n) => n.dataset?.role === 'search-form').dispatch('submit');
  assert.equal(rt.getSnapshot().searchResults.length, 0);

  // History tab renders entries
  tabBtns.find((b) => b.dataset.tab === 'history').dispatch('click');
  const historyList = findOne(panel.el, (n) => n.dataset?.role === 'history-list');
  assert.ok(historyList.children.length >= 2);

  // Idempotent destroy cleans up listeners & detaches DOM node
  assert.ok(countListeners(panel.el) > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(countListeners(panel.el), 0);
  assert.doesNotThrow(() => panel.update(rt.getSnapshot()));
});

test('static security, zero-Node-dep, zero-unsafe-sink, and branding hygiene checks', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  const nodeDeps = [
    /from\s+['"]node:/,
    /\brequire\s*\(/,
    /\bBuffer\b/,
    /\bprocess\.env\b/,
    /\bprocess\.cwd\b/,
  ];
  const forbiddenBrand = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  const files = [
    '../lib/parity/live-lfg-community-search.js',
    '../public/parity-lfg-community-search.js',
    './parity-live-lfg-community-search.test.js',
  ];

  for (const rel of files) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.equal(forbiddenBrand.test(src), false, `${rel} contains forbidden brand term`);
    assert.equal(hostPathRe.test(src), false, `${rel} contains hardcoded host path`);
    assert.equal(new RegExp('\\bMath\\.ran' + 'dom\\s*\\(').test(src), false, `${rel} uses non-deterministic RNG`);
  }

  for (const rel of [
    '../lib/parity/live-lfg-community-search.js',
    '../public/parity-lfg-community-search.js',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden sink ${re}`);
    }
    for (const re of nodeDeps) {
      assert.equal(re.test(src), false, `${rel} matched Node-only token ${re}`);
    }
  }

  const panelSrc = readFileSync(new URL('../public/parity-lfg-community-search.js', import.meta.url), 'utf8');
  assert.equal(/\bimport\s+/.test(panelSrc), false, 'public/parity-lfg-community-search.js must have zero imports');
});

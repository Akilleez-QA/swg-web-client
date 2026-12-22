import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { opcode } from '../lib/login.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';
import {
  getParityWireOwner,
  getParityControllerOwner,
} from '../lib/parity/index.js';
import {
  encodeVoiceChatInvite,
  encodeVoiceChatKick,
} from '../lib/parity/chat-voice-messages.js';
import {
  CM_CODES,
  SOCIAL_FLAGS,
  encodeSocial,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import { encodeChangeRoleIconChoice } from '../lib/parity/controller-wave3.js';
import { encodeCharacterMatchRetrieved } from '../lib/parity/controller-wave7.js';
import {
  createVoiceChatSocialRuntime,
  REDACTED_TOKEN,
  VOICE_CHANNEL_FLAGS,
  VOICE_GET_ACCOUNT_RESULT,
  VOICE_STATUS_CODES,
  VOICE_CHAT_SOCIAL_MESSAGE_NAMES,
  VOICE_CHAT_SOCIAL_CM_CODES,
} from '../lib/parity/live-voice-chat-social.js';
import { mountVoiceChatSocialPanel } from '../public/parity-voice-chat-social.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

// --- Binary encoding helpers for SWG wire messages ---
function u8(v) {
  return Buffer.from([v & 0xff]);
}
function u16(v) {
  const b = Buffer.allocUnsafe(2);
  b.writeUInt16LE(v >>> 0, 0);
  return b;
}
function u32(v) {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32LE(v >>> 0, 0);
  return b;
}
function str(value) {
  const body = Buffer.from(value, 'utf8');
  if (body.length < 65535) return Buffer.concat([u16(body.length), body]);
  return Buffer.concat([u16(65535), u32(body.length), body]);
}
function wide(value) {
  const body = Buffer.from(value, 'utf16le');
  return Buffer.concat([u32(body.length / 2), body]);
}
function wireMsg(name, memberCount, ...parts) {
  return Buffer.concat([u16(memberCount), u32(opcode(name)), ...parts]);
}
function makeVCBroadcastPacket(text) {
  return wireMsg('VCBroadcastMessage', 2, str(text));
}
function makeVoiceChatChannelInfoPacket({
  flags = 0,
  channelName,
  displayName = '',
  channelUri = '',
  channelPassword = '',
  announceText = '',
}) {
  return wireMsg(
    'VoiceChatChannelInfo',
    7,
    u32(flags),
    str(channelName),
    str(displayName),
    str(channelUri),
    str(channelPassword),
    str(announceText),
  );
}
function makeVoiceChatOnGetAccountPacket({
  result = VOICE_GET_ACCOUNT_RESULT.GAR_SUCCESS,
  loginName = '',
  password = '',
  connectionServerAddress = '',
}) {
  return wireMsg(
    'VoiceChatOnGetAccount',
    5,
    u32(result),
    str(loginName),
    str(password),
    str(connectionServerAddress),
  );
}
function makeVoiceChatOnGetChannelPacket({
  roomName,
  uri = '',
  password = '',
  isPublic = false,
  persistent = false,
  success = true,
}) {
  return wireMsg(
    'VoiceChatOnGetChannel',
    7,
    str(roomName),
    str(uri),
    str(password),
    u8(isPublic ? 1 : 0),
    u8(persistent ? 1 : 0),
    u8(success ? 1 : 0),
  );
}
function makeVoiceChatStatusPacket(status) {
  return wireMsg('VoiceChatStatus', 2, u32(status));
}
function makeWhoListPacket(lines) {
  return wireMsg(
    'WhoListMessage::MESSAGE_TYPE',
    2,
    u32(lines.length),
    ...lines.map((line) => wide(line)),
  );
}

// --- Minimal mock DOM for testing pure DOM rendering & XSS safety ---
function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.hidden = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(name, value) {
      this.attributes.set(String(name), String(value));
    }
    getAttribute(name) {
      return this.attributes.get(String(name)) ?? null;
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
      for (const ch of this.children) ch.parentNode = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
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
    dispatchEvent(event) {
      const list = [...(this.listeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    }
    click() {
      this.dispatchEvent({ type: 'click', target: this });
    }
    listenerCount(event) {
      if (event) return (this.listeners.get(event) ?? []).length;
      let total = 0;
      for (const list of this.listeners.values()) total += list.length;
      return total;
    }
    queryAll(predicate, acc = []) {
      if (predicate(this)) acc.push(this);
      for (const ch of this.children) ch.queryAll(predicate, acc);
      return acc;
    }
    queryOne(predicate) {
      return this.queryAll(predicate)[0] ?? null;
    }
    collectText() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const ch of this.children) {
        const inner = ch.collectText();
        if (inner) parts.push(inner);
      }
      return parts.join(' ');
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  return { doc, container: new MockElement('div') };
}

test('parity index owns all 8 wire messages and 3 CM_* codes wired by live-voice-chat-social', () => {
  assert.equal(VOICE_CHAT_SOCIAL_MESSAGE_NAMES.length, 8);
  for (const name of VOICE_CHAT_SOCIAL_MESSAGE_NAMES) {
    const owner = getParityWireOwner(name);
    assert.ok(owner, `Missing wire owner for ${name}`);
    if (name === 'WhoListMessage::MESSAGE_TYPE') {
      assert.equal(owner, 'galaxy-messages');
    } else {
      assert.equal(owner, 'chat-voice-messages');
    }
  }
  assert.equal(VOICE_CHAT_SOCIAL_CM_CODES.CM_socialReceive, 302);
  assert.equal(VOICE_CHAT_SOCIAL_CM_CODES.CM_characterMatchRetrieved, 487);
  assert.equal(VOICE_CHAT_SOCIAL_CM_CODES.CM_changeRoleIconChoice, 1101);
  assert.equal(getParityControllerOwner(302), 'controller-messages');
  assert.equal(getParityControllerOwner(487), 'controller-wave7');
  assert.equal(getParityControllerOwner(1101), 'controller-wave3');
});

test('real binary round-trips for all 8 unwired wire messages', () => {
  const rt = createVoiceChatSocialRuntime();

  // 1. VoiceChatStatus
  assert.equal(rt.applyPacket(makeVoiceChatStatusPacket(VOICE_STATUS_CODES.SC_VoiceEnabled)), true);
  assert.equal(rt.getSnapshot().voice.status.statusName, 'SC_VoiceEnabled');
  assert.equal(rt.getSnapshot().voice.status.enabled, true);

  // 2. VoiceChatOnGetAccount (password redacted)
  assert.equal(
    rt.applyPacket(
      makeVoiceChatOnGetAccountPacket({
        result: VOICE_GET_ACCOUNT_RESULT.GAR_SUCCESS,
        loginName: 'pilot_one',
        password: 'super-secret-voice-password',
        connectionServerAddress: 'voice.example.invalid:5060',
      }),
    ),
    true,
  );
  const acc = rt.getSnapshot().voice.account;
  assert.equal(acc.ok, true);
  assert.equal(acc.loginName, 'pilot_one');
  assert.equal(acc.password, REDACTED_TOKEN);
  assert.equal(acc.hasPassword, true);
  assert.equal(acc.tokenRedacted, true);
  assert.equal(acc.connectionServerAddress, 'voice.example.invalid:5060');

  // 3. VoiceChatChannelInfo (auto-join, moderator, password + URI token redacted)
  assert.equal(
    rt.applyPacket(
      makeVoiceChatChannelInfoPacket({
        flags: VOICE_CHANNEL_FLAGS.CIF_AutoJoin | VOICE_CHANNEL_FLAGS.CIF_TargetModerator,
        channelName: 'guild.main',
        displayName: 'Guild Main',
        channelUri: 'sip:user:pass123@voice.example.invalid?token=abc999',
        channelPassword: 'chan-secret-password',
        announceText: 'Welcome to Guild Main',
      }),
    ),
    true,
  );
  let snap = rt.getSnapshot();
  assert.equal(snap.voice.selectedChannel, 'guild.main');
  assert.equal(snap.voice.channels.length, 1);
  assert.equal(snap.voice.channels[0].password, REDACTED_TOKEN);
  assert.equal(snap.voice.channels[0].hasPassword, true);
  assert.equal(snap.voice.channels[0].isModerator, true);
  assert.equal(snap.voice.channels[0].autoJoin, true);
  assert.equal(snap.voice.channels[0].uri.includes('pass123'), false);
  assert.equal(snap.voice.channels[0].uri.includes('abc999'), false);
  assert.equal(snap.voice.channels[0].uri.includes(REDACTED_TOKEN), true);

  // 4. VoiceChatOnGetChannel (password redacted)
  assert.equal(
    rt.applyPacket(
      makeVoiceChatOnGetChannelPacket({
        roomName: 'personal.pilot',
        uri: 'sip:personal@voice.example.invalid?auth_token=xyz777',
        password: 'owned-room-password',
        isPublic: false,
        persistent: true,
        success: true,
      }),
    ),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.voice.ownedChannels.length, 1);
  assert.equal(snap.voice.ownedChannels[0].password, REDACTED_TOKEN);
  assert.equal(snap.voice.ownedChannels[0].persistent, true);
  assert.equal(snap.voice.ownedChannels[0].uri.includes('xyz777'), false);

  // 5. VoiceChatInvite
  assert.equal(
    rt.applyPacket(
      encodeVoiceChatInvite({
        requester: 1001n,
        channelName: 'guild.main',
        inviteeId: 2002n,
        inviteeName: 'Han',
        channelUri: 'sip:guild@voice.example.invalid?secret=invSecret',
      }),
    ),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.voice.invites.length, 1);
  assert.equal(snap.voice.invites[0].requester, '1001');
  assert.equal(snap.voice.invites[0].inviteeId, '2002');
  assert.equal(snap.voice.invites[0].inviteeName, 'Han');
  assert.equal(snap.voice.invites[0].channelUri.includes('invSecret'), false);
  assert.equal(snap.voice.invites[0].tokenRedacted, true);

  // 6. VoiceChatKick (also clears active speaker)
  assert.equal(rt.setSpeaking('2002', true), true);
  assert.equal(rt.getSnapshot().voice.activeSpeakers.length, 1);
  assert.equal(
    rt.applyPacket(
      encodeVoiceChatKick({
        requester: 1001n,
        channelName: 'guild.main',
        kickeeId: 2002n,
        kickeeName: 'Han',
      }),
    ),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.voice.kicks.length, 1);
  assert.equal(snap.voice.kicks[0].kickeeName, 'Han');
  assert.equal(snap.voice.activeSpeakers.length, 0);

  // 7. VCBroadcastMessage (also redacts inline bearer/key-value secrets)
  assert.equal(
    rt.applyPacket(makeVCBroadcastPacket('Maintenance in 5m; token=rawLeak123')),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.voice.broadcasts.length, 1);
  assert.equal(snap.voice.broadcasts[0].includes('rawLeak123'), false);
  assert.equal(snap.voice.broadcasts[0].includes(REDACTED_TOKEN), true);

  // 8. WhoListMessage::MESSAGE_TYPE
  assert.equal(
    rt.applyPacket(
      makeWhoListPacket([
        'Luke|tatooine|jedi|LFG',
        'Leia|naboo|officer',
        'name=Chewie;planet=kashyyyk;profession=bounty_hunter;lfg=true',
        'PlainName',
      ]),
    ),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.who.totalWhoCount, 4);
  assert.equal(snap.who.raw.length, 4);
  assert.equal(snap.who.entries[0].lfg, true);
  assert.equal(snap.who.entries[2].planet, 'kashyyyk');
  assert.equal(snap.who.entries[3].name, 'PlainName');

  // Leave channel clears selectedChannel
  assert.equal(
    rt.applyPacket(
      makeVoiceChatChannelInfoPacket({
        flags: VOICE_CHANNEL_FLAGS.CIF_LeaveChannel,
        channelName: 'guild.main',
      }),
    ),
    true,
  );
  assert.equal(rt.getSnapshot().voice.channels.length, 0);
  assert.equal(rt.getSnapshot().voice.selectedChannel, null);

  // Failure VoiceChatOnGetAccount clears previous account
  assert.equal(
    rt.applyPacket(
      makeVoiceChatOnGetAccountPacket({
        result: VOICE_GET_ACCOUNT_RESULT.GAR_FAILURE,
        loginName: 'should-clear',
        password: 'should-clear-password',
        connectionServerAddress: 'bad.example.invalid',
      }),
    ),
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.voice.account.ok, false);
  assert.equal(snap.voice.account.loginName, '');
  assert.equal(snap.voice.account.password, '');
  assert.equal(snap.stats.packetsApplied, 10);
});

test('real binary round-trips for all 3 CM_* payloads (302, 487, 1101)', () => {
  const rt = createVoiceChatSocialRuntime();

  // CM_socialReceive (302)
  const socialPkt = encodeObjControllerMessage({
    code: CM_CODES.CM_socialReceive,
    target: 500n,
    value: 0,
    rawPayload: encodeSocial({
      sourceId: 111n,
      targetId: 222n,
      socialType: 42,
      flags: SOCIAL_FLAGS.F_animationOk | SOCIAL_FLAGS.F_textOk,
    }),
  });
  assert.equal(rt.applyPacket(socialPkt), true);
  let snap = rt.getSnapshot();
  assert.equal(snap.social.events.length, 1);
  assert.equal(snap.social.events[0].sourceId, '111');
  assert.equal(snap.social.events[0].targetId, '222');
  assert.equal(snap.social.events[0].socialType, 42);
  assert.equal(snap.social.events[0].animationOk, true);
  assert.equal(snap.social.events[0].textOk, true);

  // CM_characterMatchRetrieved (487)
  const matchPkt = encodeObjControllerMessage({
    code: CM_CODES.CM_characterMatchRetrieved,
    target: 500n,
    value: 0,
    rawPayload: encodeCharacterMatchRetrieved({
      matchingCharacterData: [
        {
          characterId: 901n,
          characterName: 'Ahsoka',
          species: 1,
          profession: 4,
          level: 90,
          faction: 2,
          guildName: 'Fulcrum',
          guildAbbrev: 'FLC',
          groupId: 777n,
          locationPlanet: 'corellia',
          locationRegion: 'coronet',
          locationPlayerCity: 'Starport',
          ctsSourceGalaxy: ['chimera'],
          characterInterests: { numInUseBytes: 1, numInUseBits: 8, bytes: [0x01] },
        },
        {
          characterId: 902n,
          characterName: 'Boba',
          species: 0,
          profession: 7,
          level: 85,
          faction: 0,
          guildName: 'Hunters',
          guildAbbrev: 'BH',
          groupId: 0n,
          locationPlanet: 'tatooine',
          locationRegion: 'mos_eisley',
          locationPlayerCity: '',
          ctsSourceGalaxy: [],
          characterInterests: { numInUseBytes: 1, numInUseBits: 8, bytes: [0x00] },
        },
      ],
      matchingCharacterBiography: [
        { characterId: 901n, biography: 'Ready for heroics' },
      ],
      matchingCharacterGroup: [
        {
          characterId: 901n,
          members: [
            {
              groupMemberId: 903n,
              groupMemberName: 'Rex',
              groupMemberLevel: 90,
              groupMemberProfession: 2,
            },
          ],
        },
      ],
      hasMoreMatches: true,
    }),
  });
  assert.equal(rt.applyPacket(matchPkt), true);
  snap = rt.getSnapshot();
  assert.equal(snap.who.totalMatchesCount, 2);
  assert.equal(snap.who.hasMoreMatches, true);
  assert.equal(snap.who.matches[0].characterName, 'Ahsoka');
  assert.equal(snap.who.matches[0].biography, 'Ready for heroics');
  assert.equal(snap.who.matches[0].lfg, true);
  assert.equal(snap.who.matches[0].groupMembers.length, 1);
  assert.equal(snap.who.matches[0].groupMembers[0].groupMemberName, 'Rex');
  assert.equal(snap.who.matches[1].lfg, false);

  // CM_changeRoleIconChoice (1101)
  const rolePkt = encodeObjControllerMessage({
    code: CM_CODES.CM_changeRoleIconChoice,
    target: 500n,
    value: 0,
    rawPayload: encodeChangeRoleIconChoice({
      roleIconChoice: 3,
      sequenceId: 19,
    }),
  });
  assert.equal(rt.applyPacket(rolePkt), true);
  snap = rt.getSnapshot();
  assert.deepEqual(snap.social.roleIcon, {
    code: 1101,
    type: 'CM_changeRoleIconChoice',
    roleIconChoice: 3,
    sequenceId: 19,
  });
});

test('controls, filtering, token redaction, prototype/non-finite guards, bounded caps, immutability, and reset', () => {
  const rt = createVoiceChatSocialRuntime({
    maxVoiceEvents: 2,
    maxSpeakers: 2,
    maxVoiceChannels: 2,
    maxWhoList: 3,
    maxSocialEvents: 2,
  });

  const events = [];
  const unsub = rt.subscribe((s) => events.push(s));

  // Mute / deafen / effectiveMuted
  assert.equal(rt.setMuted('yes'), false);
  assert.equal(rt.setDeafened(1), false);
  assert.equal(rt.setMuted(true), true);
  assert.equal(rt.getSnapshot().voice.muted, true);
  assert.equal(rt.getSnapshot().voice.effectiveMuted, true);
  assert.equal(rt.setMuted(false), true);
  assert.equal(rt.setDeafened(true), true);
  assert.equal(rt.getSnapshot().voice.effectiveMuted, true);

  // Channels & prototype-key guards
  assert.equal(rt.selectChannel('__proto__'), false);
  assert.equal(rt.selectChannel('constructor'), false);
  assert.equal(rt.selectChannel('missing.chan'), false);
  assert.equal(rt.applyMessage({ type: 'VoiceChatChannelInfo', channelName: '__proto__', flags: 0 }), false);
  assert.equal(rt.applyMessage({ type: 'VoiceChatChannelInfo', channelName: 'alpha', flags: 0, authToken: 'secret-tok' }), true);
  assert.equal(rt.applyMessage({ type: 'VoiceChatChannelInfo', channelName: 'beta', flags: 0 }), true);
  assert.equal(rt.applyMessage({ type: 'VoiceChatChannelInfo', channelName: 'gamma', flags: 0 }), true);
  assert.equal(rt.getSnapshot().voice.channels.length, 2); // bounded cap
  assert.equal(rt.selectChannel('beta'), true);
  assert.equal(rt.getSnapshot().voice.selectedChannel, 'beta');
  assert.equal(rt.selectChannel(null), true);
  assert.equal(rt.getSnapshot().voice.selectedChannel, null);

  // Active speakers bounded cap & prototype guard
  assert.equal(rt.setSpeaking('prototype', true), false);
  assert.equal(rt.setSpeaking('s1', true), true);
  assert.equal(rt.setSpeaking('s2', true), true);
  assert.equal(rt.setSpeaking('s3', true), true);
  assert.equal(rt.getSnapshot().voice.activeSpeakers.length, 2);
  assert.deepEqual(rt.getSnapshot().voice.activeSpeakers.map((s) => s.speakerId), ['s2', 's3']);

  // Non-finite guards
  assert.equal(rt.applyMessage({ type: 'VoiceChatStatus', status: NaN }), false);
  assert.equal(rt.applyMessage({ type: 'VoiceChatStatus', status: Infinity }), false);
  assert.equal(rt.applyMessage({ type: 'CM_changeRoleIconChoice', roleIconChoice: NaN, sequenceId: 1 }), false);
  assert.equal(rt.applyMessage({ type: 'CM_socialReceive', sourceId: 1, targetId: 2, socialType: Infinity, flags: 1 }), false);
  assert.equal(rt.setWhoFilter({ __proto__: {} }), false);
  assert.equal(rt.setWhoFilter({ profession: NaN }), false);

  // Malformed / invalid packets
  assert.equal(rt.applyPacket(null), false);
  assert.equal(rt.applyPacket(new Uint8Array(2)), false);
  assert.equal(rt.applyPacket(makeVoiceChatStatusPacket(0).subarray(0, 7)), false);

  // Broadcast cap + no secret leakage in JSON snapshot
  rt.applyMessage({ type: 'VCBroadcastMessage', text: 'first' });
  rt.applyMessage({ type: 'VCBroadcastMessage', text: 'second' });
  rt.applyMessage({ type: 'VCBroadcastMessage', text: 'third eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signatureVal' });
  const jsonSnap = JSON.stringify(rt.getSnapshot());
  assert.equal(jsonSnap.includes('secret-tok'), false);
  assert.equal(jsonSnap.includes('signatureVal'), false);
  assert.equal(rt.getSnapshot().voice.broadcasts.length, 2);

  // Who filter
  rt.applyMessage({
    type: 'WhoListMessage::MESSAGE_TYPE',
    data: [
      'Luke|tatooine|jedi|LFG',
      'Leia|naboo|officer',
      'Mara|tatooine|smuggler|LFG',
      'Overflow|hoth|medic|LFG',
    ],
  });
  assert.equal(rt.getSnapshot().who.totalWhoCount, 3); // bounded cap
  assert.equal(rt.setWhoFilter({ planet: 'tatooine', lfgOnly: true }), true);
  assert.equal(rt.getSnapshot().who.filteredWhoCount, 2);
  assert.equal(rt.setWhoFilter({ name: 'mara', profession: 'smug' }), true);
  assert.equal(rt.getSnapshot().who.filteredWhoCount, 1);
  assert.equal(rt.getSnapshot().who.filtered[0].name, 'Mara');

  // Deep-frozen immutable snapshot
  const frozen = rt.getSnapshot();
  assert.equal(Object.isFrozen(frozen), true);
  assert.equal(Object.isFrozen(frozen.voice), true);
  assert.equal(Object.isFrozen(frozen.voice.channels), true);
  assert.equal(Object.isFrozen(frozen.who.filtered), true);
  assert.throws(() => {
    frozen.voice.muted = !frozen.voice.muted;
  }, TypeError);

  // Unsubscribe & reset
  const countBefore = events.length;
  unsub();
  unsub(); // idempotent
  rt.reset();
  assert.equal(events.length, countBefore);
  assert.equal(rt.getSnapshot().voice.channels.length, 0);
  assert.equal(rt.getSnapshot().who.totalWhoCount, 0);
  assert.equal(rt.getSnapshot().voice.muted, false);
  assert.equal(rt.getSnapshot().voice.deafened, false);
});

test('mountVoiceChatSocialPanel renders 3 tabs, handles interactions, prevents XSS, and destroys idempotently', () => {
  const rt = createVoiceChatSocialRuntime();
  rt.applyMessage({ type: 'VoiceChatStatus', status: VOICE_STATUS_CODES.SC_VoiceEnabled });
  rt.applyMessage({
    type: 'VoiceChatOnGetAccount',
    result: VOICE_GET_ACCOUNT_RESULT.GAR_SUCCESS,
    loginName: 'pilot',
    password: 'raw-panel-secret-password',
    connectionServerAddress: 'voice.example.invalid',
  });
  const xss = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  rt.applyMessage({
    type: 'VoiceChatChannelInfo',
    flags: VOICE_CHANNEL_FLAGS.CIF_AutoJoin,
    channelName: 'chan.alpha',
    displayName: xss,
    announceText: xss,
  });
  rt.applyMessage({
    type: 'VCBroadcastMessage',
    text: `Alert ${xss}`,
  });
  rt.applyMessage({
    type: 'WhoListMessage::MESSAGE_TYPE',
    data: [`${xss}|tatooine|jedi|LFG`, 'NormalPlayer|naboo|medic'],
  });
  rt.setSpeaking('speaker_1', true);

  const { doc, container } = createMockDocument();
  const panel = mountVoiceChatSocialPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'voice-chat-social');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'voice-chat-social');
  assert.equal(container.children.length, 1);

  // Check XSS safety: no <script> or <img> elements created anywhere in DOM tree
  assert.equal(panel.el.queryOne((n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT'), null);
  assert.equal(panel.el.collectText().includes('raw-panel-secret-password'), false);
  assert.equal(panel.el.collectText().includes('<img src=x onerror=alert(1)>'), true);

  // Switch across all 3 tabs
  const tabs = panel.el.queryAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), [
    'Voice Channels',
    'Invites & Broadcasts',
    'Who List',
  ]);
  const channelsPanel = panel.el.queryOne((n) => n.dataset?.panel === 'channels');
  const eventsPanel = panel.el.queryOne((n) => n.dataset?.panel === 'events');
  const whoPanel = panel.el.queryOne((n) => n.dataset?.panel === 'who');
  assert.equal(channelsPanel.hidden, false);
  assert.equal(eventsPanel.hidden, true);
  assert.equal(whoPanel.hidden, true);

  tabs[1].click();
  assert.equal(eventsPanel.hidden, false);
  assert.equal(channelsPanel.hidden, true);

  tabs[2].click();
  assert.equal(whoPanel.hidden, false);

  // Filter inputs drive runtime.setWhoFilter
  const planetInput = panel.el.queryOne((n) => n.dataset?.filter === 'planet');
  const lfgCheck = panel.el.queryOne((n) => n.dataset?.filter === 'lfgOnly');
  planetInput.value = 'naboo';
  planetInput.dispatchEvent({ type: 'input', target: planetInput });
  assert.equal(rt.getSnapshot().who.filteredWhoCount, 1);
  assert.equal(rt.getSnapshot().who.filtered[0].name, 'NormalPlayer');

  lfgCheck.checked = true;
  lfgCheck.dispatchEvent({ type: 'change', target: lfgCheck });
  assert.equal(rt.getSnapshot().who.filteredWhoCount, 0);

  // Mute / deafen buttons drive runtime
  const muteBtn = panel.el.queryOne((n) => n.dataset?.action === 'toggle-mute');
  const deafenBtn = panel.el.queryOne((n) => n.dataset?.action === 'toggle-deafen');
  muteBtn.click();
  assert.equal(rt.getSnapshot().voice.muted, true);
  assert.equal(muteBtn.textContent, 'Unmute');
  deafenBtn.click();
  assert.equal(rt.getSnapshot().voice.deafened, true);
  assert.equal(deafenBtn.textContent, 'Undeafen');

  // Idempotent destroy cleans listeners and detaches DOM node
  panel.destroy();
  assert.equal(container.children.length, 0);
  const totalListeners = panel.el.queryAll(() => true).reduce((sum, n) => sum + n.listenerCount(), 0);
  assert.equal(totalListeners, 0);
  panel.update(rt.getSnapshot());
  panel.destroy();
});

test('static security hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-voice-chat-social.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-voice-chat-social.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-voice-chat-social.js contains unsafe sink');
  assert.equal(unsafeSinkRe.test(libSrc), false, 'lib/parity/live-voice-chat-social.js contains unsafe sink');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib/parity/live-voice-chat-social.js must not reference Buffer');
  assert.equal(/\bBuffer\b/.test(pubSrc), false, 'public/parity-voice-chat-social.js must not reference Buffer');
  assert.equal(/from\s+['"]node:/.test(libSrc), false, 'lib/parity/live-voice-chat-social.js must not import node:*');
  assert.equal(/from\s+['"]node:/.test(pubSrc), false, 'public/parity-voice-chat-social.js must not import node:*');
  assert.equal(hostPathRe.test(libSrc), false, 'lib/parity/live-voice-chat-social.js contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public/parity-voice-chat-social.js contains host path');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib/parity/live-voice-chat-social.js failed scanNodeOnlyUsage');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public/parity-voice-chat-social.js failed scanNodeOnlyUsage');
});

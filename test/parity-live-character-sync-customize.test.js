import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  CHARACTER_SYNC_CM_CODES,
  CHARACTER_SYNC_LIMITS,
  createCharacterSyncCustomizeRuntime,
  validatePlayerName,
} from '../lib/parity/live-character-sync-customize.js';
import {
  encodeExpertiseRequestMessage,
  encodeStomachRequestMessage,
  encodeVerifyPlayerNameMessage,
  parseVerifyPlayerNameMessage,
} from '../lib/parity/client-misc-messages.js';
import {
  CONTROLLER_WAVE5_CODES,
  encodeBiographyRetrieved,
  encodeOpenCustomizationWindow,
  encodeSetCurrentWorkingSkill,
  encodeSetProfessionTemplate,
} from '../lib/parity/controller-wave5.js';
import {
  CONTROLLER_WAVE7_CODES,
  encodeCustomizeFinished,
  encodeImageDesignerCancel,
} from '../lib/parity/controller-wave7.js';
import { BASELINE_PACKAGE_IDS, OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { parseParityControllerPayload } from '../lib/parity/index.js';
import { mountCharacterSyncCustomizePanel } from '../public/parity-character-sync-customize.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class BufWriter {
  chunks = [];
  u8(v) {
    this.chunks.push(Buffer.of(v & 0xff));
    return this;
  }
  i8(v) {
    const b = Buffer.allocUnsafe(1);
    b.writeInt8(v, 0);
    this.chunks.push(b);
    return this;
  }
  u16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16LE(v, 0);
    this.chunks.push(b);
    return this;
  }
  i16(v) {
    const b = Buffer.allocUnsafe(2);
    b.writeInt16LE(v, 0);
    this.chunks.push(b);
    return this;
  }
  u32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(v >>> 0, 0);
    this.chunks.push(b);
    return this;
  }
  i32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE(v, 0);
    this.chunks.push(b);
    return this;
  }
  f32(v) {
    const b = Buffer.allocUnsafe(4);
    b.writeFloatLE(v, 0);
    this.chunks.push(b);
    return this;
  }
  id(v) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(BigInt(v), 0);
    this.chunks.push(b);
    return this;
  }
  vec(x, y, z) {
    return this.f32(x).f32(y).f32(z);
  }
  tag(ascii) {
    this.chunks.push(Buffer.from(ascii, 'ascii'));
    return this;
  }
  text(s) {
    const raw = Buffer.from(s, 'utf8');
    this.u16(raw.length);
    this.chunks.push(raw);
    return this;
  }
  wide(s) {
    const raw = Buffer.from(s, 'utf16le');
    this.u32(raw.length / 2);
    this.chunks.push(raw);
    return this;
  }
  stringId(table, index, key) {
    return this.text(table).u32(index).text(key);
  }
  bitArray(bytes = []) {
    const raw = Buffer.from(bytes);
    return this.i32(raw.length).i32(raw.length * 8).bytes(raw);
  }
  bytes(buf) {
    this.chunks.push(Buffer.from(buf));
    return this;
  }
  header(name, memberCount) {
    return this.u16(memberCount).u32(opcode(name));
  }
  build() {
    return Buffer.concat(this.chunks);
  }
}

function wrapController(controllerId, receiverId, payload) {
  return Buffer.concat([
    new BufWriter()
      .header('ObjControllerMessage', 5)
      .u32(0x23)
      .u32(controllerId)
      .id(receiverId)
      .u32(0)
      .build(),
    payload,
  ]);
}

function buildBaselinesPacket(targetId, wireTag, packageId, payloadBuf) {
  return new BufWriter()
    .header('BaselinesMessage', 5)
    .id(targetId)
    .tag(wireTag)
    .u8(packageId)
    .u32(payloadBuf.length)
    .bytes(payloadBuf)
    .build();
}

function buildDeltasPacket(targetId, wireTag, packageId, payloadBuf) {
  return new BufWriter()
    .header('DeltasMessage', 5)
    .id(targetId)
    .tag(wireTag)
    .u8(packageId)
    .u32(payloadBuf.length)
    .bytes(payloadBuf)
    .build();
}

function makeMockDocument() {
  let listenerCount = 0;

  class MockNode {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.dataset = {};
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this._textContent = '';
      this.value = '';
      this.type = '';
      this.placeholder = '';
      this.disabled = false;
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v);
      if (this.children.length > 0) {
        for (const c of this.children) c.parentNode = null;
        this.children.length = 0;
      }
    }
    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx === -1) throw new Error('Child not found');
      this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
      listenerCount += 1;
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) {
        list.splice(idx, 1);
        listenerCount -= 1;
      }
    }
    dispatch(type, event = {}) {
      const list = [...(this.listeners.get(type) ?? [])];
      for (const fn of list) fn({ target: this, type, ...event });
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
    getListenerCount() {
      return listenerCount;
    },
  };
}

function collectNodes(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    collectNodes(child, predicate, out);
  }
  return out;
}

function collectText(node) {
  const parts = [];
  if (node._textContent) parts.push(node._textContent);
  for (const child of node.children ?? []) {
    parts.push(collectText(child));
  }
  return parts.join(' ');
}

function makeFixedClock(start = 1000) {
  let now = start;
  return () => {
    now += 10;
    return now;
  };
}

test('runtime API surface is frozen and initial snapshot is deeply immutable', () => {
  const rt = createCharacterSyncCustomizeRuntime({ clock: makeFixedClock(500) });
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(Object.keys(rt).sort(), [
    'applyMessage',
    'applyPacket',
    'buildBiographyRequest',
    'buildVerifyName',
    'getSnapshot',
    'reset',
    'setFactionStanding',
    'subscribe',
    'updateAppearanceVar',
  ]);
  assert.deepEqual(CHARACTER_SYNC_CM_CODES, {
    CM_biographyRetrieved: 475,
    CM_imageDesignerCancel: 569,
    CM_setCurrentWorkingSkill: 1115,
    CM_setProfessionTemplate: 1116,
    CM_customizeFinished: 1225,
    CM_openCustomizationWindow: 1226,
  });

  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.sheet), true);
  assert.equal(Object.isFrozen(snap.factions), true);
  assert.equal(Object.isFrozen(snap.factions.npc), true);
  assert.equal(Object.isFrozen(snap.appearance), true);
  assert.equal(Object.isFrozen(snap.appearance.diff), true);
  assert.equal(Object.isFrozen(snap.playObject), true);
  assert.equal(Object.isFrozen(snap.nameCheck), true);
  assert.throws(() => {
    snap.sheet.lotsUsed = 99;
  }, TypeError);
  assert.throws(() => {
    snap.factions.npc.push({ name: 'bad', value: 1 });
  }, TypeError);
});

test('all 5 character-messages.js wire packets + PlayerMoneyResponse round-trip cleanly', () => {
  const rt = createCharacterSyncCustomizeRuntime({ clock: makeFixedClock(100) });

  // 1. CharacterSheetResponseMessage (memberCount = 12)
  const sheetPkt = new BufWriter()
    .header('CharacterSheetResponseMessage', 12)
    .i32(20240101)
    .i32(36000)
    .vec(120.5, 12.25, -450.75)
    .text('tatooine')
    .vec(10, 20, 30)
    .text('naboo')
    .vec(100, 5, 200)
    .text('corellia')
    .text('Coronet')
    .wide('Mara Jade')
    .i32(4)
    .build();
  assert.equal(rt.applyPacket(sheetPkt).ok, true);

  // 2. CharacterSheetResponseResLoc (memberCount = 2)
  const resLocPkt = new BufWriter()
    .header('CharacterSheetResponseResLoc', 2)
    .text('talus 4250 16 -2300')
    .text('Dearic')
    .build();
  assert.equal(rt.applyPacket(resLocPkt).ok, true);

  // 3. EditAppearanceMessage (memberCount = 2)
  const editAppPkt = new BufWriter()
    .header('EditAppearanceMessage', 2)
    .id('100001')
    .build();
  assert.equal(rt.applyPacket(editAppPkt).ok, true);

  // 4. EditStatsMessage (memberCount = 2)
  const editStatsPkt = new BufWriter()
    .header('EditStatsMessage', 2)
    .id('100002')
    .build();
  assert.equal(rt.applyPacket(editStatsPkt).ok, true);

  // 5. FactionResponseMessage (memberCount = 6)
  const facPkt = new BufWriter()
    .header('FactionResponseMessage', 6)
    .i32(1500)
    .i32(-250)
    .i32(120)
    .u32(2).text('jabba').text('corsec')
    .u32(2).f32(750).f32(-400)
    .build();
  assert.equal(rt.applyPacket(facPkt).ok, true);

  // Bonus: PlayerMoneyResponse (memberCount = 3)
  const moneyPkt = new BufWriter()
    .header('PlayerMoneyResponse', 3)
    .i32(55000)
    .i32(1250000)
    .build();
  assert.equal(rt.applyPacket(moneyPkt).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.sheet.bornDate, 20240101);
  assert.equal(snap.sheet.played, 36000);
  assert.equal(snap.sheet.bind.planet, 'tatooine');
  assert.equal(snap.sheet.bind.loc.x, 120.5);
  assert.equal(snap.sheet.bank.planet, 'naboo');
  assert.equal(snap.sheet.home.planet, 'talus');
  assert.deepEqual(snap.sheet.home.loc, { x: 4250, y: 16, z: -2300 });
  assert.equal(snap.sheet.home.citizensOf, 'Dearic');
  assert.equal(snap.sheet.spouseName, 'Mara Jade');
  assert.equal(snap.sheet.lotsUsed, 4);
  assert.equal(snap.sheet.lotsRemaining, 6);
  assert.equal(snap.edits.appearanceTargetId, '100001');
  assert.equal(snap.edits.statsTargetId, '100002');
  assert.equal(snap.factions.rebel, 1500);
  assert.equal(snap.factions.imperial, -250);
  assert.equal(snap.factions.criminal, 120);
  assert.deepEqual(snap.factions.npc, [
    { name: 'corsec', value: -400 },
    { name: 'jabba', value: 750 },
  ]);
  assert.deepEqual(snap.credits, { cash: 55000, bank: 1250000, total: 1305000 });
  assert.equal(snap.counters.packetsApplied, 6);
});

test('PLAY tag baselines & deltas + CREO auxiliary baselines update live state and stat diffs', () => {
  const rt = createCharacterSyncCustomizeRuntime({ clock: makeFixedClock(200) });
  const playerId = '9000001';

  // PLAY SHARED baseline (all 20 fields in PLAYER_SHARED_FIELDS: 4 client + 16 player)
  const playSharedPayload = new BufWriter()
    .u16(20)
    .f32(1.0) // complexity
    .stringId('obj_n', 1, 'player') // nameStringId
    .wide('Luke Testwalker') // objectName
    .i32(1) // volume
    .i32(0) // count
    .i32(1).i32(5) // matchMakingCharacterProfileId
    .i32(0) // matchMakingPersonalProfileId
    .text('combat_brawler_master') // skillTitle
    .i32(20230504) // bornDate
    .u32(7200) // playedTime
    .i32(2) // roleIconChoice
    .text('bounty_hunter_1a') // skillTemplate
    .i32(3200) // currentGcwPoints
    .i32(12) // currentPvpKills
    .bytes((() => { const b = Buffer.alloc(8); b.writeBigInt64LE(45000n); return b; })()) // lifetimeGcwPoints
    .i32(88) // lifetimePvpKills
    .bitArray([0x0f, 0x01]) // collections
    .bitArray([0x03]) // collections2
    .u8(1) // showBackpack
    .u8(0) // showHelmet
    .build();
  assert.equal(
    rt.applyPacket(buildBaselinesPacket(playerId, OBJECT_TAGS.PLAY, BASELINE_PACKAGE_IDS.SHARED, playSharedPayload)).ok,
    true,
  );

  // PLAY SHARED_NP baseline (first 10 fields: 2 client_np + 8 player_np)
  const playSharedNpPayload = new BufWriter()
    .u16(10)
    .u32(101) // authServerProcessId
    .stringId('obj_d', 0, 'desc') // descriptionStringId
    .i8(1) // privledgedTitle
    .i32(7) // currentGcwRank
    .f32(0.45) // currentGcwRankProgress
    .i32(3) // maxGcwImperialRank
    .i32(9) // maxGcwRebelRank
    .i32(1700000000) // gcwRatingActualCalcTimeServerEpoch
    .text('Bestine') // citizenshipCity
    .i8(2) // citizenshipType
    .build();
  assert.equal(
    rt.applyPacket(buildBaselinesPacket(playerId, OBJECT_TAGS.PLAY, BASELINE_PACKAGE_IDS.SHARED_NP, playSharedNpPayload)).ok,
    true,
  );

  // PLAY SHARED delta updating skillTitle (idx 7) and currentGcwPoints (idx 12)
  const playDeltaPayload = new BufWriter()
    .u16(2)
    .u16(7).text('force_sensitive_master')
    .u16(12).i32(4100)
    .build();
  assert.equal(
    rt.applyPacket(buildDeltasPacket(playerId, OBJECT_TAGS.PLAY, BASELINE_PACKAGE_IDS.SHARED, playDeltaPayload)).ok,
    true,
  );

  // CREO CLIENT_SERVER baseline for credits + skills
  const creoCsPayload = new BufWriter()
    .u16(4)
    .i32(25000) // bankBalance
    .i32(3000) // cashBalance
    .u32(2).u32(1).i32(1000).i32(800) // unmodifiedMaxAttributes
    .u32(2).u32(1).text('combat_brawler_novice').text('combat_marksman_novice') // skills
    .build();
  assert.equal(
    rt.applyPacket(buildBaselinesPacket('8000001', OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.CLIENT_SERVER, creoCsPayload)).ok,
    true,
  );

  // CREO SHARED_NP delta for attributes SETALL (baseline) + SET (update) to produce stat diff
  // Field index 21: 2 client_np + 6 tangible_np + 13 creature_np fields before attributes.
  const creoAttrBase = new BufWriter()
    .u16(1)
    .u16(21).u32(3).u32(1).u8(3).u16(2).i32(1200).i32(900) // SETALL [1200, 900]
    .build();
  assert.equal(
    rt.applyPacket(buildDeltasPacket('8000001', OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED_NP, creoAttrBase)).ok,
    true,
  );
  const creoAttrDelta = new BufWriter()
    .u16(1)
    .u16(21).u32(1).u32(2).u8(2).u16(0).i32(1350) // SET index 0 -> 1350
    .build();
  assert.equal(
    rt.applyPacket(buildDeltasPacket('8000001', OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED_NP, creoAttrDelta)).ok,
    true,
  );

  const snap = rt.getSnapshot();
  assert.equal(snap.characterId, playerId);
  assert.equal(snap.playObject.id, playerId);
  assert.equal(snap.playObject.objectName, 'Luke Testwalker');
  assert.equal(snap.playObject.skillTitle, 'force_sensitive_master');
  assert.equal(snap.playObject.skillTemplate, 'bounty_hunter_1a');
  assert.equal(snap.playObject.currentGcwPoints, 4100);
  assert.equal(snap.playObject.lifetimeGcwPoints, '45000');
  assert.equal(snap.playObject.currentGcwRank, 7);
  assert.equal(snap.playObject.citizenshipCity, 'Bestine');
  assert.equal(snap.playObject.collectionsBytesCount, 2);
  assert.equal(snap.playObject.collections2BytesCount, 1);
  assert.equal(snap.playObject.showHelmet, false);
  assert.deepEqual(snap.titles.list, ['combat_brawler_master', 'force_sensitive_master', 'privileged_1']);
  assert.deepEqual(snap.credits, { cash: 3000, bank: 25000, total: 28000 });
  assert.equal(snap.skills.includes('combat_brawler_novice'), true);
  assert.deepEqual(snap.stats.diff, [{ index: 0, before: 1200, after: 1350, delta: 150 }]);
  assert.equal(snap.counters.playBaselinesApplied, 2);
  assert.equal(snap.counters.playDeltasApplied, 1);
});

test('all 6 CM_* controller packets (475, 569, 1115, 1116, 1225, 1226) round-trip cleanly', () => {
  const rt = createCharacterSyncCustomizeRuntime({
    characterId: '777',
    clock: makeFixedClock(300),
  });

  // 1. CM_biographyRetrieved (475)
  const bioPkt = wrapController(
    CONTROLLER_WAVE5_CODES.CM_biographyRetrieved,
    '777',
    encodeBiographyRetrieved({ characterId: '777', biography: 'Smuggler from Corellia.\nLoves sabacc.' }),
  );
  assert.equal(rt.applyPacket(bioPkt).ok, true);

  // 2. CM_setCurrentWorkingSkill (1115)
  const workSkillPkt = wrapController(
    CONTROLLER_WAVE5_CODES.CM_setCurrentWorkingSkill,
    '777',
    encodeSetCurrentWorkingSkill({ text: 'smuggler_pistols_02' }),
  );
  assert.equal(rt.applyPacket(workSkillPkt).ok, true);

  // 3. CM_setProfessionTemplate (1116)
  const profTmplPkt = wrapController(
    CONTROLLER_WAVE5_CODES.CM_setProfessionTemplate,
    '777',
    encodeSetProfessionTemplate({ text: 'smuggler_1a' }),
  );
  assert.equal(rt.applyPacket(profTmplPkt).ok, true);

  // 4. CM_openCustomizationWindow (1226)
  const openCustPkt = wrapController(
    CONTROLLER_WAVE5_CODES.CM_openCustomizationWindow,
    '777',
    encodeOpenCustomizationWindow({ targetId: '777', paletteName: '/private/index_color_skin' }),
  );
  assert.equal(rt.applyPacket(openCustPkt).ok, true);
  assert.equal(rt.getSnapshot().customization.open, true);

  // Edit appearance var before finishing -> shows in diff
  const editRes = rt.updateAppearanceVar('blend_jaw', 0.8);
  assert.equal(editRes.ok, true);
  assert.equal(rt.getSnapshot().appearance.diff.length, 1);

  // 5. CM_customizeFinished (1225) -> commits diff as new baseline
  const finishCustPkt = wrapController(
    CONTROLLER_WAVE7_CODES.CM_customizeFinished,
    '777',
    encodeCustomizeFinished({ targetId: '777', paletteName: '/private/index_color_skin' }),
  );
  assert.equal(rt.applyPacket(finishCustPkt).ok, true);
  assert.equal(rt.getSnapshot().customization.open, false);
  assert.equal(rt.getSnapshot().customization.lastFinished.diffCount, 1);
  assert.equal(rt.getSnapshot().appearance.diff.length, 0);
  assert.equal(rt.getSnapshot().appearance.baseline.blend_jaw, 0.8);

  // Make another edit then cancel via CM_imageDesignerCancel (569) -> reverts to baseline (0.8)
  rt.updateAppearanceVar('blend_jaw', 0.2);
  const cancelPkt = wrapController(
    CONTROLLER_WAVE7_CODES.CM_imageDesignerCancel,
    '777',
    encodeImageDesignerCancel({
      designerId: '5001',
      recipientId: '777',
      terminalId: '9001',
      newHairSet: true,
      newHairAsset: 'object/tangible/hair/human/shared_hair_01.iff',
      hairCustomizationData: '',
      designType: 1,
      startingTime: 100,
      designerRequiredCredits: 500,
      recipientPaidCredits: 500,
      accepted: false,
      origin: 0,
      bodySkillMod: 10,
      faceSkillMod: 12,
      markingsSkillMod: 5,
      hairSkillMod: 8,
      morphChanges: [{ name: 'blend_nose', value: 0.35 }],
      indexChanges: [{ name: 'index_color_hair', value: 4 }],
      holoEmote: 'sparkle',
    }),
  );
  assert.equal(rt.applyPacket(cancelPkt).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.biography.status, 'loaded');
  assert.equal(snap.biography.text, 'Smuggler from Corellia.\nLoves sabacc.');
  assert.equal(snap.currentWorkingSkill, 'smuggler_pistols_02');
  assert.equal(snap.professionTemplate, 'smuggler_1a');
  assert.equal(snap.appearance.vars.blend_jaw, 0.8);
  assert.equal(snap.appearance.diff.length, 0);
  assert.equal(snap.customization.lastCancel.designerId, '5001');
  assert.equal(snap.customization.lastCancel.holoEmote, 'sparkle');
  assert.deepEqual(snap.customization.lastCancel.morphChanges, [{ name: 'blend_nose', value: Math.fround(0.35) }]);
  assert.deepEqual(snap.customization.lastCancel.indexChanges, [{ name: 'index_color_hair', value: 4 }]);
  assert.equal(snap.customization.history.length, 3);
});

test('client-misc-messages.js codecs, buildVerifyName, and buildBiographyRequest round-trip', () => {
  const rt = createCharacterSyncCustomizeRuntime({
    characterId: '4242',
    clock: makeFixedClock(400),
  });

  // ExpertiseRequestMessage
  const expPkt = encodeExpertiseRequestMessage({
    addExpertisesList: ['exp_bh_ambush_1', 'exp_bh_armor_2'],
    clearAllExpertisesFirst: true,
  });
  assert.equal(rt.applyPacket(expPkt).ok, true);

  // StomachRequestMessage
  const stomachPkt = encodeStomachRequestMessage();
  assert.equal(rt.applyPacket(stomachPkt).ok, true);
  assert.equal(rt.applyMessage({ type: 'StomachUpdate', food: 45, drink: 70, maxFood: 100, maxDrink: 100 }).ok, true);

  // VerifyPlayerNameMessage wire packet
  const verifyPkt = encodeVerifyPlayerNameMessage({
    playerName: 'Corran Horn',
    sourceNetworkId: '4242',
  });
  assert.equal(rt.applyPacket(verifyPkt).ok, true);
  assert.equal(rt.getSnapshot().nameCheck.status, 'pending');

  // buildVerifyName produces valid round-trippable VerifyPlayerNameMessage
  const builtName = rt.buildVerifyName('Kyp Durron');
  assert.equal(builtName.ok, true);
  const parsedName = parseVerifyPlayerNameMessage(builtName.packet);
  assert.deepEqual(parsedName, {
    type: 'VerifyPlayerNameMessage',
    playerName: 'Kyp Durron',
    sourceNetworkId: '4242',
  });

  // Server validation response
  assert.equal(
    rt.applyMessage({ type: 'VerifyPlayerNameResponse', playerName: 'Kyp Durron', valid: true, reason: 'accepted' }).ok,
    true,
  );
  assert.equal(rt.getSnapshot().nameCheck.status, 'valid');

  // buildBiographyRequest produces valid ObjControllerMessage payload parseable by CM_475
  const bioReq = rt.buildBiographyRequest('4242');
  assert.equal(bioReq.ok, true);
  assert.equal(bioReq.controllerId, 475);
  const parsedBioPayload = parseParityControllerPayload(475, bioReq.packet.subarray(26));
  assert.deepEqual(parsedBioPayload, {
    code: 475,
    type: 'CM_biographyRetrieved',
    characterId: '4242',
    biography: '',
  });

  const snap = rt.getSnapshot();
  assert.equal(snap.expertise.requestedCount, 1);
  assert.equal(snap.expertise.lastClearFirst, true);
  assert.deepEqual(snap.skills, ['exp_bh_ambush_1', 'exp_bh_armor_2']);
  assert.equal(snap.stomach.requestCount, 1);
  assert.equal(snap.stomach.food, 45);
  assert.equal(snap.stomach.drink, 70);
  assert.equal(snap.biography.requestCount, 1);
  assert.equal(snap.biography.requestedObjectId, '4242');
});

test('guards reject prototype keys, non-finite numbers, invalid names, bad packets, and enforce caps', () => {
  const rt = createCharacterSyncCustomizeRuntime({
    maxFactions: 2,
    maxAppearanceVars: 2,
    clock: makeFixedClock(500),
  });

  // Prototype-key guards
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.updateAppearanceVar(key, 0.5).ok, false);
    assert.equal(rt.setFactionStanding(key, 100).ok, false);
  }

  // Non-finite guards
  for (const bad of [NaN, Infinity, -Infinity, '12', null, {}]) {
    assert.equal(rt.updateAppearanceVar('blend_jaw', bad).ok, false);
    assert.equal(rt.setFactionStanding('rebel', bad).ok, false);
  }
  assert.equal(rt.updateAppearanceVar('blend_jaw', 1e9).ok, false);
  assert.equal(rt.applyMessage({ type: 'FactionResponseMessage', rebel: NaN, imperial: 0, criminal: 0 }).ok, false);
  assert.equal(rt.applyMessage({ type: 'PlayerMoneyResponse', cash: Infinity, bank: 0 }).ok, false);
  assert.equal(rt.applyMessage({ type: 'StomachUpdate', food: NaN }).ok, false);

  // Faction clamping & capacity cap
  assert.equal(rt.setFactionStanding('rebel', 99999).value, CHARACTER_SYNC_LIMITS.maxFactionStanding);
  assert.equal(rt.setFactionStanding('imperial', -99999).value, CHARACTER_SYNC_LIMITS.minFactionStanding);
  assert.equal(rt.setFactionStanding('jabba', 100).ok, true);
  assert.equal(rt.setFactionStanding('hutt', 200).ok, true);
  assert.equal(rt.setFactionStanding('valarian', 300).code, 'capacity_exceeded');
  assert.equal(rt.setFactionStanding('jabba', 250).ok, true); // updating existing succeeds at cap

  // Appearance capacity cap
  assert.equal(rt.updateAppearanceVar('blend_a', 0.1).ok, true);
  assert.equal(rt.updateAppearanceVar('blend_b', 0.2).ok, true);
  assert.equal(rt.updateAppearanceVar('blend_c', 0.3).code, 'capacity_exceeded');

  // Name validation edge cases
  assert.equal(validatePlayerName('').valid, false);
  assert.equal(validatePlayerName('ab').valid, false);
  assert.equal(validatePlayerName('Admin').valid, false);
  assert.equal(validatePlayerName('Bad__Name').valid, false);
  assert.equal(validatePlayerName('A  B').valid, false);
  assert.equal(validatePlayerName("T'va Vos").valid, true);
  assert.equal(rt.buildVerifyName('admin').ok, false);
  assert.equal(rt.getSnapshot().nameCheck.status, 'invalid');

  // Invalid biography objectId
  assert.equal(rt.buildBiographyRequest('not-an-id').ok, false);

  // Invalid/truncated packets
  assert.equal(rt.applyPacket(null).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).ok, false);
  const badCtrl = new BufWriter().header('ObjControllerMessage', 5).u32(0).build();
  assert.equal(rt.applyPacket(badCtrl).ok, false);

  // Unknown opcode ignored cleanly
  const unknown = new BufWriter().u16(1).u32(0xdeadbeef).build();
  const ignRes = rt.applyPacket(unknown);
  assert.equal(ignRes.ok, true);
  assert.equal(ignRes.applied, false);

  // Subscriber error isolation + unsubscribe + reset
  let seen = 0;
  const unsub1 = rt.subscribe(() => { throw new Error('boom'); });
  const unsub2 = rt.subscribe(() => { seen += 1; });
  rt.reset();
  assert.equal(seen, 1);
  assert.equal(rt.getSnapshot().factions.rebel, 0);
  unsub1();
  unsub2();
  rt.setFactionStanding('rebel', 50);
  assert.equal(seen, 1);
});

test('mountCharacterSyncCustomizePanel renders all 4 tabs, prevents XSS, handles interactions and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createCharacterSyncCustomizeRuntime({
    characterId: '555',
    clock: makeFixedClock(600),
  });
  const xss = '<img src=x onerror=alert(1)>';
  rt.applyMessage({
    type: 'CharacterSheetResponseMessage',
    bornDate: 20250101,
    played: 1200,
    bindLoc: { x: 1, y: 2, z: 3 },
    bindPlanet: 'tatooine',
    bankLoc: { x: 4, y: 5, z: 6 },
    bankPlanet: 'naboo',
    residenceLoc: { x: 7, y: 8, z: 9 },
    residencePlanet: 'corellia',
    citizensOf: xss,
    spouseName: 'Safe Spouse',
    lotsUsed: 3,
  });
  rt.applyMessage({
    type: 'CM_biographyRetrieved',
    characterId: '555',
    biography: xss,
  });

  const panel = mountCharacterSyncCustomizePanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'character-sync-customize');
  assert.equal(container.children.length, 1);

  // XSS string rendered as literal textContent (no <img> nodes created)
  assert.equal(collectText(panel.el).includes(xss), true);
  assert.equal(collectNodes(panel.el, (n) => n.tagName === 'IMG').length, 0);

  // Click Request Biography button on Sheet tab
  const bioBtn = collectNodes(panel.el, (n) => n.className === 'pcsc-btn-bio-request')[0];
  bioBtn.dispatch('click');
  assert.equal(rt.getSnapshot().biography.requestCount, 1);

  // Switch to Faction & Lots tab and set standing
  collectNodes(panel.el, (n) => n.dataset?.tab === 'faction')[0].dispatch('click');
  const facKey = collectNodes(panel.el, (n) => n.className === 'pcsc-faction-key-input')[0];
  const facVal = collectNodes(panel.el, (n) => n.className === 'pcsc-faction-val-input')[0];
  facKey.value = 'rebel';
  facVal.value = '1234';
  collectNodes(panel.el, (n) => n.className === 'pcsc-btn-faction-apply')[0].dispatch('click');
  assert.equal(rt.getSnapshot().factions.rebel, 1234);
  assert.match(collectText(panel.el), /1234/);

  // Switch to Customize tab and apply appearance var
  collectNodes(panel.el, (n) => n.dataset?.tab === 'customize')[0].dispatch('click');
  const appKey = collectNodes(panel.el, (n) => n.className === 'pcsc-appear-key-input')[0];
  const appVal = collectNodes(panel.el, (n) => n.className === 'pcsc-appear-val-input')[0];
  appKey.value = 'blend_nose';
  appVal.value = '0.65';
  collectNodes(panel.el, (n) => n.className === 'pcsc-btn-appear-apply')[0].dispatch('click');
  assert.equal(rt.getSnapshot().appearance.vars.blend_nose, 0.65);
  assert.match(collectText(panel.el), /blend_nose/);
  assert.match(collectText(panel.el), /\+0\.65/);

  // Switch to Name Check tab and verify name
  collectNodes(panel.el, (n) => n.dataset?.tab === 'namecheck')[0].dispatch('click');
  const nameIn = collectNodes(panel.el, (n) => n.className === 'pcsc-name-input')[0];
  nameIn.value = 'Wedge Antilles';
  collectNodes(panel.el, (n) => n.className === 'pcsc-btn-name-check')[0].dispatch('click');
  assert.equal(rt.getSnapshot().nameCheck.name, 'Wedge Antilles');
  assert.equal(rt.getSnapshot().nameCheck.status, 'pending');
  assert.match(collectText(panel.el), /Wedge Antilles/);

  // Idempotent destroy cleans up DOM and listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(doc.getListenerCount(), 0);
  panel.update(rt.getSnapshot());
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-character-sync-customize.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-character-sync-customize.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new\s+Function)\b/;
  const nodeImportRe = /from\s+['"]node:[^'"]+['"]/;
  const bufferRe = /\bBuffer\b/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI module must have zero unsafe HTML/eval sinks');
  assert.equal(nodeImportRe.test(libSrc), false, 'Runtime module must have zero node:* imports');
  assert.equal(nodeImportRe.test(uiSrc), false, 'UI module must have zero node:* imports');
  assert.equal(bufferRe.test(libSrc), false, 'Runtime module must not reference Buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'UI module must not reference Buffer');
  assert.equal(hostPathRe.test(libSrc), false, 'Runtime module must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'UI module must not contain host paths');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { encodeMissionListResponse } from '../lib/parity/controller-wave2.js';
import { encodeForceActivateQuest } from '../lib/parity/controller-wave7.js';
import {
  FRS_RANK_THRESHOLDS,
  JEDI_CM_CODES,
  SABER_COLOR_CRYSTALS,
  SWG_JEDI_FORCE_DEFAULTS,
  classifyAlignment,
  createJediForceFrsRuntime,
  getFrsRankForXp,
} from '../lib/parity/live-jedi-force-frs.js';
import { mountJediForceFrsPanel } from '../public/parity-jedi-force-frs.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class ByteBuilder {
  #chunks = [];
  u8(v) {
    this.#chunks.push(Uint8Array.of(v & 0xff));
    return this;
  }
  u16(v) {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v & 0xffff, true);
    this.#chunks.push(b);
    return this;
  }
  u32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    this.#chunks.push(b);
    return this;
  }
  i32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0, true);
    this.#chunks.push(b);
    return this;
  }
  f32(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, true);
    this.#chunks.push(b);
    return this;
  }
  id(v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(v), true);
    this.#chunks.push(b);
    return this;
  }
  tag(ascii) {
    const b = new Uint8Array(ascii.length);
    for (let i = 0; i < ascii.length; i += 1) b[i] = ascii.charCodeAt(i);
    this.#chunks.push(b);
    return this;
  }
  text(str) {
    const enc = new TextEncoder().encode(str);
    this.u16(enc.length);
    this.#chunks.push(enc);
    return this;
  }
  wide(str) {
    const b = new Uint8Array(str.length * 2);
    const dv = new DataView(b.buffer);
    for (let i = 0; i < str.length; i += 1) dv.setUint16(i * 2, str.charCodeAt(i), true);
    this.u32(str.length);
    this.#chunks.push(b);
    return this;
  }
  bytes(arr) {
    this.#chunks.push(arr instanceof Uint8Array ? arr : Uint8Array.from(arr));
    return this;
  }
  header(name, memberCount) {
    return this.u16(memberCount).u32(opcode(name));
  }
  build() {
    let total = 0;
    for (const c of this.#chunks) total += c.byteLength;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of this.#chunks) {
      out.set(c, pos);
      pos += c.byteLength;
    }
    return out;
  }
}

function wrapController(controllerId, receiverId, payload) {
  return new ByteBuilder()
    .header('ObjControllerMessage', 5)
    .u32(0x23)
    .u32(controllerId)
    .id(receiverId)
    .u32(0)
    .bytes(payload)
    .build();
}

function buildPlaySharedBaseline(targetId, {
  skillTitle = 'jedi_knight_title',
  skillTemplate = 'force_sensitive_2a',
  currentGcwPoints = 450,
  currentPvpKills = 12,
  lifetimePvpKills = 99n,
  lifetimeGcwPoints = 12_345n,
} = {}) {
  // CLIENT_SHARED_FIELDS (4) + PLAYER_SHARED_FIELDS (16) = 20 fields, packageId = 3.
  const payload = new ByteBuilder()
    .u16(20) // AutoDeltaVariable baseline field count
    .f32(1.0) // complexity
    .text('player').u32(0).text('human') // nameStringId
    .wide('Aurelia') // objectName
    .i32(1) // volume
    .i32(0) // count
    .i32(0) // matchMakingCharacterProfileId (empty vector)
    .i32(0) // matchMakingPersonalProfileId (empty vector)
    .text(skillTitle)
    .i32(1_600_000_000) // bornDate
    .u32(3600) // playedTime
    .i32(1) // roleIconChoice
    .text(skillTemplate)
    .i32(currentGcwPoints)
    .i32(currentPvpKills)
    .bytes((() => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setBigInt64(0, lifetimeGcwPoints, true);
      return b;
    })())
    .i32(Number(lifetimePvpKills))
    .i32(0).i32(0) // collections bitarray (numInUseBytes, numInUseBits)
    .i32(0).i32(0) // collections2 bitarray (numInUseBytes, numInUseBits)
    .u8(1) // showBackpack
    .u8(0) // showHelmet
    .build();

  return new ByteBuilder()
    .header('BaselinesMessage', 5)
    .id(targetId)
    .tag(OBJECT_TAGS.PLAY)
    .u8(3)
    .u32(payload.byteLength)
    .bytes(payload)
    .build();
}

function createMockDocument() {
  const allListeners = [];

  function makeNode(tagName) {
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      textContent: '',
      type: '',
      disabled: false,
      value: '',
      style: {},
      dataset: {},
      attributes: new Map(),
      children: [],
      parentNode: null,
      _listeners: [],
      get firstChild() {
        return this.children[0] ?? null;
      },
      appendChild(child) {
        if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
          child.parentNode.removeChild(child);
        }
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
          this.children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      setAttribute(name, val) {
        this.attributes.set(name, String(val));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      addEventListener(type, fn) {
        const rec = { node: this, type, fn };
        this._listeners.push(rec);
        allListeners.push(rec);
      },
      removeEventListener(type, fn) {
        for (let i = this._listeners.length - 1; i >= 0; i -= 1) {
          if (this._listeners[i].type === type && this._listeners[i].fn === fn) {
            this._listeners.splice(i, 1);
          }
        }
        for (let i = allListeners.length - 1; i >= 0; i -= 1) {
          if (allListeners[i].node === this && allListeners[i].type === type && allListeners[i].fn === fn) {
            allListeners.splice(i, 1);
          }
        }
      },
      dispatch(type) {
        for (const rec of [...this._listeners]) {
          if (rec.type === type) rec.fn({ type, target: this });
        }
      },
    };
    return node;
  }

  return {
    createElement: makeNode,
    getListenerCount: () => allListeners.length,
  };
}

function collectNodes(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    collectNodes(child, predicate, out);
  }
  return out;
}

function collectText(root) {
  let text = root.textContent ?? '';
  for (const child of root.children ?? []) {
    text += ` ${collectText(child)}`;
  }
  return text;
}

function assertDeepFrozen(value, path = 'snapshot', seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  for (const k of Object.keys(value)) {
    assertDeepFrozen(value[k], `${path}.${k}`, seen);
  }
}

test('force power pool and deterministic nowMs regeneration', () => {
  let clockMs = 1000;
  const rt = createJediForceFrsRuntime({
    clock: () => clockMs,
    forcePower: 200,
    maxForcePower: 1000,
    forceRegenPerSec: 50,
  });

  // Projection via getSnapshot(nowMs) does not mutate committed state.
  const projected = rt.getSnapshot(5000);
  assert.equal(projected.force.current, 400);
  assert.equal(projected.force.percent, 40);
  assert.equal(rt.getSnapshot(1000).force.current, 200);

  // Committing via tick(nowMs) advances state and notifies subscribers.
  const seen = [];
  const unsub = rt.subscribe((snap) => seen.push(snap.force.current));
  const afterTick = rt.tick(11_000);
  assert.equal(afterTick.force.current, 700);
  assert.deepEqual(seen, [700]);

  // Backwards or non-finite nowMs is ignored safely.
  assert.equal(rt.tick(2000).force.current, 700);
  assert.equal(rt.tick(Number.NaN).force.current, 700);

  // Clamps at maxForcePower.
  assert.equal(rt.tick(50_000).force.current, 1000);
  assert.equal(rt.tick(50_000).force.isFull, true);

  // setForcePower clamps and validates max.
  assert.equal(rt.setForcePower(1500, 1200).ok, true);
  assert.equal(rt.getSnapshot().force.current, 1200);
  assert.equal(rt.getSnapshot().force.max, 1200);
  assert.equal(rt.setForcePower(100, 0).ok, false);
  assert.equal(rt.setForcePower(Number.POSITIVE_INFINITY, 1200).ok, false);

  assert.equal(unsub(), true);
  assert.equal(unsub(), false);
});

test('visibility thresholds, BH-terminal alerts, decay, and bounty listings', () => {
  const rt = createJediForceFrsRuntime({
    initialNowMs: 0,
    maxVisibility: 3000,
    visibilityThreshold: 1500,
    visibilityElevatedThreshold: 750,
    visibilityDecayPerSec: 100,
  });

  assert.equal(rt.getSnapshot().visibility.alertLevel, 'hidden');
  assert.equal(rt.getSnapshot().visibility.onBountyTerminal, false);

  rt.adjustVisibility(800);
  let snap = rt.getSnapshot();
  assert.equal(snap.visibility.alertLevel, 'elevated');
  assert.equal(snap.visibility.onBountyTerminal, false);
  assert.equal(snap.alerts.some((a) => a.kind === 'visibility_elevated'), true);

  rt.adjustVisibility(800);
  snap = rt.getSnapshot();
  assert.equal(snap.visibility.current, 1600);
  assert.equal(snap.visibility.alertLevel, 'hunted');
  assert.equal(snap.visibility.onBountyTerminal, true);
  assert.equal(snap.visibility.bountyTerminalActive, true);
  assert.equal(snap.alerts.some((a) => a.kind === 'visibility_threshold'), true);

  // Record bounty listing and verify sort by reward desc.
  rt.recordBountyListing({ id: 'b1', targetId: '1001', targetName: 'Kaelen', reward: 25_000, planet: 'tatooine', status: 'open' });
  rt.recordBountyListing({ id: 'b2', targetId: '1002', targetName: 'Voss', reward: 75_000, planet: 'naboo', status: 'accepted', hunterName: 'Dengar' });
  snap = rt.getSnapshot();
  assert.equal(snap.bounties.count, 2);
  assert.equal(snap.bounties.listings[0].id, 'b2');

  // Tick forward 16s -> visibility decays to 0 and clears threshold alert.
  snap = rt.tick(16_000);
  assert.equal(snap.visibility.current, 0);
  assert.equal(snap.visibility.alertLevel, 'hidden');
  assert.equal(snap.alerts.some((a) => a.kind === 'visibility_cleared'), true);
});

test('alignment classification and FRS rank 0..11 progression', () => {
  assert.equal(classifyAlignment('light').type, 'light');
  assert.equal(classifyAlignment('dark').type, 'dark');
  assert.equal(classifyAlignment(0).type, 'neutral');
  assert.equal(classifyAlignment(1500).type, 'light');
  assert.equal(classifyAlignment(-2000).type, 'dark');
  assert.equal(classifyAlignment(Number.NaN), null);
  assert.equal(FRS_RANK_THRESHOLDS.length, 12);

  const rt = createJediForceFrsRuntime({ initialNowMs: 0 });
  assert.equal(rt.setAlignment('light').ok, true);
  assert.equal(rt.getSnapshot().frs.rank, 0);

  // Walk across every threshold up to rank 11.
  for (let i = 1; i < FRS_RANK_THRESHOLDS.length; i += 1) {
    const targetXp = FRS_RANK_THRESHOLDS[i].minXp;
    const curXp = rt.getSnapshot().frs.xp;
    rt.adjustFrsXp(targetXp - curXp);
    const snap = rt.getSnapshot();
    assert.equal(snap.frs.rank, i);
    assert.equal(snap.frs.title, FRS_RANK_THRESHOLDS[i].lightTitle);
  }
  assert.equal(rt.getSnapshot().frs.maxRank, true);
  assert.equal(rt.getSnapshot().frs.progressPercent, 100);

  // Switch alignment to dark -> title updates to Dark Lord.
  rt.setAlignment('dark');
  assert.equal(rt.getSnapshot().frs.title, 'Dark Lord');

  // Drop XP back to rank 2.
  rt.adjustFrsXp(-82_500);
  assert.equal(rt.getSnapshot().frs.rank, 2);
  assert.equal(rt.getSnapshot().frs.title, 'Dark Marauder');
  assert.equal(getFrsRankForXp(-500, 'light').rank, 0);
});

test('council roster management, bounded cap eviction, and lightsaber tuning', () => {
  const rt = createJediForceFrsRuntime({ initialNowMs: 100, maxCouncilMembers: 3 });

  rt.upsertCouncilMember({ id: 'm1', name: 'Sera', alignment: 'light', rank: 9, seat: 2, planet: 'dantooine' });
  rt.tick(200);
  rt.upsertCouncilMember({ id: 'm2', name: 'Malakor', alignment: 'dark', rank: 11, seat: 1, planet: 'dathomir' });
  rt.tick(300);
  rt.upsertCouncilMember({ id: 'm3', name: 'Tarin', alignment: 'light', rank: 6, seat: 3, planet: 'naboo' });
  rt.tick(400);
  // Adding 4th evicts oldest (m1).
  rt.upsertCouncilMember({ id: 'm4', name: 'Nyx', alignment: 'dark', rank: 8, seat: 4, planet: 'corellia' });

  let snap = rt.getSnapshot();
  assert.equal(snap.council.totalSeats, 3);
  assert.equal(snap.council.lightSeats, 1);
  assert.equal(snap.council.darkSeats, 2);
  assert.deepEqual(snap.council.members.map((m) => m.id), ['m2', 'm4', 'm3']);

  // Lightsaber crystal/color tuning metadata.
  assert.equal(SABER_COLOR_CRYSTALS.length >= 6, true);
  rt.applyMessage({
    type: 'lightsaberTuning',
    crystalId: 'purple',
    bladeType: 'double',
    damageMin: 240,
    damageMax: 420,
    forceCostMod: -10,
    powerCrystals: ['Bnar Sacrifice', 'Sunrider Destiny'],
  });
  snap = rt.getSnapshot();
  assert.equal(snap.lightsaber.activeCrystalId, 'purple');
  assert.equal(snap.lightsaber.colorHex, '#a855f7');
  assert.equal(snap.lightsaber.bladeType, 'double');
  assert.equal(snap.lightsaber.powerCrystals.length, 2);
  // Invalid hex color must be ignored, preserving valid hex.
  rt.applyMessage({ type: 'lightsaberTuning', colorHex: 'javascript:alert(1)' });
  assert.equal(rt.getSnapshot().lightsaber.colorHex, '#a855f7');
});

test('wire packet decoding and PLAY baseline integration', () => {
  const rt = createJediForceFrsRuntime({ initialNowMs: 0, maxForcePower: 1000, forcePower: 500 });

  // PLAY shared baseline (tag YALP, packageId 3) via parseParityObjectMessage.
  const playPkt = buildPlaySharedBaseline(42n, {
    skillTitle: 'jedi_master_title',
    skillTemplate: 'force_sensitive_1a',
    currentGcwPoints: 777,
    currentPvpKills: 15,
    lifetimePvpKills: 88n,
  });
  assert.equal(rt.applyPacket(playPkt).ok, true);
  let snap = rt.getSnapshot();
  assert.equal(snap.playerId, '42');
  assert.equal(snap.play.skillTemplate, 'force_sensitive_1a');
  assert.equal(snap.play.skillTitle, 'jedi_master_title');
  assert.equal(snap.play.currentGcwPoints, 777);
  assert.equal(snap.play.currentPvpKills, 15);
  assert.equal(snap.play.lifetimePvpKills, 88);

  // Also test extended PLAY message object carrying forcePower & visibility.
  assert.equal(
    rt.applyMessage({
      type: 'PLAY',
      tag: OBJECT_TAGS.PLAY,
      fields: { forcePower: 350, maxForcePower: 1200, visibility: 900, frsXp: 5200, alignment: 'light' },
    }).ok,
    true,
  );
  snap = rt.getSnapshot();
  assert.equal(snap.force.current, 350);
  assert.equal(snap.force.max, 1200);
  assert.equal(snap.visibility.current, 900);
  assert.equal(snap.frs.rank, 3);

  // Controller packets for Force/Jedi CM_* codes.
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_setForcePower, 42n, new ByteBuilder().i32(600).i32(1500).build())).ok, true);
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_setForceRegenRate, 42n, new ByteBuilder().f32(45).build())).ok, true);
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_setJediState, 42n, new ByteBuilder().i32(3).build())).ok, true);
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_updateJediSpentJediSkillPoints, 42n, new ByteBuilder().i32(18).build())).ok, true);
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_updateJediFaction, 42n, new ByteBuilder().text('rebel').build())).ok, true);
  assert.equal(
    rt.applyPacket(wrapController(
      JEDI_CM_CODES.CM_addJedi,
      42n,
      new ByteBuilder().id(99n).text('Korr').text('light').i32(7).i32(400).text('endor').build(),
    )).ok,
    true,
  );
  assert.equal(
    rt.applyPacket(wrapController(JEDI_CM_CODES.CM_updateJediLocation, 42n, new ByteBuilder().id(99n).text('yavin4').build())).ok,
    true,
  );
  assert.equal(
    rt.applyPacket(wrapController(JEDI_CM_CODES.CM_setJediOffline, 42n, new ByteBuilder().id(99n).build())).ok,
    true,
  );
  assert.equal(
    rt.applyPacket(wrapController(
      JEDI_CM_CODES.CM_requestJediBounty,
      42n,
      new ByteBuilder().id(99n).text('Korr').i32(55_000).text('yavin4').build(),
    )).ok,
    true,
  );

  // Wave2 CM_missionListResponse bountyTerminal: true & Wave7 CM_forceActivateQuest.
  const missionPayload = encodeMissionListResponse({
    sequenceId: 7,
    bountyTerminal: true,
    entries: [],
  });
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_missionListResponse, 42n, missionPayload)).ok, true);
  const questPayload = encodeForceActivateQuest({ value: 0x1234 });
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_forceActivateQuest, 42n, questPayload)).ok, true);

  snap = rt.getSnapshot();
  assert.equal(snap.force.current, 600);
  assert.equal(snap.force.max, 1500);
  assert.equal(snap.force.regenPerSec, 45);
  assert.equal(snap.jedi.state, 3);
  assert.equal(snap.jedi.spentSkillPoints, 18);
  assert.equal(snap.jedi.faction, 'rebel');
  assert.equal(snap.council.members[0].planet, 'yavin4');
  assert.equal(snap.council.members[0].online, false);
  assert.equal(snap.bounties.count, 1);
  assert.equal(snap.alerts.some((a) => a.kind === 'force_quest'), true);

  // Cleanly reject malformed/truncated packets.
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])).ok, false);
  assert.equal(rt.applyPacket(null).ok, false);
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_setForceRegenRate, 42n, new ByteBuilder().f32(Number.NaN).build())).ok, false);
  assert.equal(rt.applyPacket(wrapController(JEDI_CM_CODES.CM_removeJediBounty, 42n, new ByteBuilder().id(99n).build())).ok, true);
  assert.equal(rt.getSnapshot().bounties.count, 0);
});

test('prototype-key guards, non-finite guards, deep-frozen snapshots, and reset', () => {
  const rt = createJediForceFrsRuntime({ initialNowMs: 0 });

  assert.equal(rt.upsertCouncilMember({ id: '__proto__', name: 'Bad' }).ok, false);
  assert.equal(rt.upsertCouncilMember({ id: 'constructor', name: 'Bad' }).ok, false);
  assert.equal(rt.upsertCouncilMember({ id: 'prototype', name: 'Bad' }).ok, false);
  const polluted = JSON.parse('{"id":"ok_id","__proto__":{"polluted":true}}');
  assert.equal(rt.upsertCouncilMember(polluted).ok, false);
  assert.equal(({}).polluted, undefined);

  assert.equal(rt.recordBountyListing({ id: '__proto__', reward: 500 }).ok, false);
  assert.equal(rt.applyMessage(JSON.parse('{"type":"lightsaberTuning","__proto__":{"x":1}}')).ok, false);

  assert.equal(rt.adjustVisibility(Number.NaN).ok, false);
  assert.equal(rt.adjustVisibility(Number.POSITIVE_INFINITY).ok, false);
  assert.equal(rt.adjustFrsXp(Number.NaN).ok, false);
  assert.equal(rt.setAlignment(Number.NaN).ok, false);
  assert.equal(rt.setForcePower(Number.NaN).ok, false);

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.council.totalSeats, 0);
  assert.equal(snap.bounties.count, 0);

  // Reset restores defaults cleanly.
  rt.adjustVisibility(2000);
  rt.adjustFrsXp(5000);
  rt.upsertCouncilMember({ id: 'm1', name: 'Oran', alignment: 'light', rank: 4 });
  const resetSnap = rt.reset();
  assert.equal(resetSnap.visibility.current, 0);
  assert.equal(resetSnap.frs.xp, 0);
  assert.equal(resetSnap.council.totalSeats, 0);
  assert.equal(resetSnap.force.max, SWG_JEDI_FORCE_DEFAULTS.maxForcePower);
});

test('mock-DOM mount, tab navigation, filters, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const xssPayload = '<img src=x onerror="alert(1)">';

  const rt = createJediForceFrsRuntime({
    initialNowMs: 0,
    forcePower: 400,
    maxForcePower: 1000,
    visibility: 1600,
    visibilityThreshold: 1500,
    frsXp: 13_500,
    alignment: 'light',
  });
  rt.upsertCouncilMember({ id: 'c1', name: xssPayload, alignment: 'light', rank: 6, seat: 1, planet: 'naboo' });
  rt.upsertCouncilMember({ id: 'c2', name: 'VaderX', alignment: 'dark', rank: 10, seat: 2, planet: 'mustafar' });
  rt.recordBountyListing({ id: 'b1', targetName: xssPayload, reward: 50_000, planet: 'tatooine', status: 'open' });

  const panel = mountJediForceFrsPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'jedi-force-frs');
  assert.equal(container.children.length, 1);

  // Force & Visibility tab active initially.
  const forceBar = collectNodes(panel.el, (n) => n.className === 'pjf-force-bar')[0];
  assert.equal(forceBar.getAttribute('role'), 'progressbar');
  assert.equal(forceBar.getAttribute('aria-valuenow'), '400');
  const visBar = collectNodes(panel.el, (n) => n.className === 'pjf-visibility-bar')[0];
  assert.equal(visBar.getAttribute('aria-valuenow'), '1600');
  assert.equal(collectText(panel.el).includes(xssPayload), true);
  assert.match(collectText(panel.el), /HUNTED/);

  // Switch to FRS Council tab and test Dark filter.
  collectNodes(panel.el, (n) => n.dataset?.tab === 'council')[0].dispatch('click');
  assert.equal(collectNodes(panel.el, (n) => n.className?.includes('pjf-council-item')).length, 2);
  collectNodes(panel.el, (n) => n.dataset?.filter === 'dark')[0].dispatch('click');
  const darkItems = collectNodes(panel.el, (n) => n.className?.includes('pjf-council-item'));
  assert.equal(darkItems.length, 1);
  assert.equal(darkItems[0].dataset.memberId, 'c2');

  // Switch to Alignment & Rank tab and toggle alignment to dark.
  collectNodes(panel.el, (n) => n.dataset?.tab === 'alignment')[0].dispatch('click');
  const frsBar = collectNodes(panel.el, (n) => n.className === 'pjf-frs-bar')[0];
  assert.equal(frsBar.getAttribute('role'), 'progressbar');
  collectNodes(panel.el, (n) => n.className === 'pjf-btn-alignment' && n.dataset?.alignment === 'dark')[0].dispatch('click');
  assert.equal(rt.getSnapshot().alignment.type, 'dark');
  assert.match(collectText(panel.el), /Dark Assassin/);

  // Idempotent destroy removes element and listeners.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(doc.getListenerCount(), 0);
  panel.update(rt.getSnapshot());
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths, zero forbidden brand terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-jedi-force-frs.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-jedi-force-frs.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-jedi-force-frs.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new\s+Function)\b/;
  const nodeImportRe = /from\s+['"]node:[^'"]+['"]/;
  const bufferRe = /\bBuffer\b/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`leg${'ends'}`, 'i');

  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI module must have zero unsafe HTML/eval sinks');
  assert.equal(nodeImportRe.test(libSrc), false, 'Runtime module must have zero node:* imports');
  assert.equal(nodeImportRe.test(uiSrc), false, 'UI module must have zero node:* imports');
  assert.equal(bufferRe.test(libSrc), false, 'Runtime module must not reference Buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'UI module must not reference Buffer');
  assert.equal(hostPathRe.test(libSrc), false, 'Runtime module must not contain host paths');
  assert.equal(hostPathRe.test(uiSrc), false, 'UI module must not contain host paths');
  assert.equal(forbiddenBrandRe.test(libSrc), false, 'Runtime module must not mention forbidden brand term');
  assert.equal(forbiddenBrandRe.test(uiSrc), false, 'UI module must not mention forbidden brand term');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'Test module must not mention forbidden brand term');
});

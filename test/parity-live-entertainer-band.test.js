import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode, LoginError } from '../lib/login.js';
import {
  ENTERTAINER_BAND_LIMITS,
  createEntertainerBandRuntime,
} from '../lib/parity/live-entertainer-band.js';
import { mountEntertainerBandPanel } from '../public/parity-entertainer-band.js';
import {
  CONTROLLER_WAVE5_CODES,
  encodeAnimationAction,
  encodeMusicFlourish,
} from '../lib/parity/controller-wave5.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makePlayMusicPacket({ musicName, sourceObjId = '1001', playType = 1, loop = true }) {
  const nameBytes = new TextEncoder().encode(musicName);
  const buf = new ArrayBuffer(6 + 2 + nameBytes.length + 8 + 4 + 1);
  const bytes = new Uint8Array(buf);
  const dv = new DataView(buf);
  dv.setUint16(0, 5, true);
  dv.setUint32(2, opcode('PlayMusicMessage'), true);
  dv.setUint16(6, nameBytes.length, true);
  bytes.set(nameBytes, 8);
  const idOffset = 8 + nameBytes.length;
  dv.setBigInt64(idOffset, BigInt(sourceObjId), true);
  dv.setUint32(idOffset + 8, playType >>> 0, true);
  dv.setUint8(idOffset + 12, loop ? 1 : 0);
  return bytes;
}

function wrapControllerPacket(controllerId, receiverId, payloadBytes) {
  const total = new Uint8Array(26 + payloadBytes.length);
  const dv = new DataView(total.buffer, total.byteOffset, total.byteLength);
  dv.setUint16(0, 5, true);
  dv.setUint32(2, opcode('ObjControllerMessage'), true);
  dv.setUint32(6, 0x23, true);
  dv.setUint32(10, controllerId >>> 0, true);
  dv.setBigInt64(14, BigInt(receiverId), true);
  dv.setUint32(22, 0, true);
  total.set(payloadBytes, 26);
  return total;
}

function makeMockDocument() {
  const createdTags = [];
  class MockNode {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.hidden = false;
      this.dataset = {};
      this.attrs = {};
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
      createdTags.push(this.tagName);
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(key, value) {
      this.attrs[key] = String(value);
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
    addEventListener(type, fn) {
      const list = this._listeners.get(type) ?? [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    click() {
      const list = [...(this._listeners.get('click') ?? [])];
      for (const fn of list) fn({ type: 'click', target: this });
    }
    listenerCount(type) {
      if (type) return (this._listeners.get(type) ?? []).length;
      let total = 0;
      for (const list of this._listeners.values()) total += list.length;
      return total;
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.children) child.findAll(pred, out);
      return out;
    }
    textAll() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const child of this.children) parts.push(child.textAll());
      return parts.join(' ');
    }
  }

  return {
    createElement(tag) {
      return new MockNode(tag);
    },
    createdTags,
    MockNode,
  };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected frozen object: ${JSON.stringify(value).slice(0, 80)}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

test('performance lifecycle starts music/dance, rejects invalid inputs, and stops cleanly', () => {
  let now = 1000;
  const rt = createEntertainerBandRuntime({ clock: () => now, venue: 'coronet_cantina' });

  assert.equal(rt.startPerformance('singing', 'ballad').ok, false);
  assert.equal(rt.startPerformance('music', '').ok, false);
  assert.equal(rt.startPerformance('music', '__proto__').ok, false);
  assert.equal(rt.startPerformance('dance', 'constructor').ok, false);

  const startedMusic = rt.startPerformance('music', 'starwars1');
  assert.equal(startedMusic.ok, true);
  assert.equal(startedMusic.performance.active, true);
  assert.equal(startedMusic.performance.type, 'music');
  assert.equal(startedMusic.performance.name, 'starwars1');
  assert.equal(startedMusic.performance.tempoBpm, 120);

  now += 500;
  const startedDance = rt.startPerformance('dance', 'exotic');
  assert.equal(startedDance.ok, true);
  assert.equal(startedDance.performance.type, 'dance');
  assert.equal(startedDance.performance.name, 'exotic');

  const stopped = rt.stopPerformance();
  assert.equal(stopped.ok, true);
  assert.equal(stopped.stopped, true);
  assert.equal(rt.stopPerformance().stopped, false);
  assert.equal(rt.getSnapshot().performance.active, false);
  assert.equal(rt.getSnapshot().venue, 'coronet_cantina');
});

test('flourish slots 1..8 enforce deterministic cooldowns, combo multiplier, and bounds', () => {
  let now = 10_000;
  const rt = createEntertainerBandRuntime({
    clock: () => now,
    flourishCooldownMs: 2500,
  });

  // Cannot flourish while idle.
  assert.equal(rt.triggerFlourish(1).code, 'not_performing');

  rt.startPerformance('music', 'jazz');

  // Invalid slots rejected.
  for (const bad of [0, 9, -1, 1.5, NaN, Infinity, -Infinity, '1', '__proto__', null]) {
    assert.equal(rt.triggerFlourish(bad).code, 'invalid_slot', `Expected invalid_slot for ${String(bad)}`);
  }

  // Trigger slot 1 -> combo 1 (1x), cooldown until 12500.
  const f1 = rt.triggerFlourish(1);
  assert.equal(f1.ok, true);
  assert.equal(f1.comboCount, 1);
  assert.equal(f1.bonusMultiplier, 1);
  assert.equal(f1.cooldownUntilMs, 12_500);

  // Repeating slot 1 at +1000ms is blocked with exact remainingMs.
  now = 11_000;
  const f1Blocked = rt.triggerFlourish(1);
  assert.equal(f1Blocked.ok, false);
  assert.equal(f1Blocked.code, 'cooldown');
  assert.equal(f1Blocked.remainingMs, 1500);

  // Slot 2 is independent and builds combo 2 (1.1x).
  const f2 = rt.triggerFlourish(2);
  assert.equal(f2.ok, true);
  assert.equal(f2.comboCount, 2);
  assert.equal(f2.bonusMultiplier, 1.1);

  // getSnapshot(nowMs) evaluates cooldown readiness without mutating internal clock.
  const futureSnap = rt.getSnapshot(12_500);
  assert.equal(futureSnap.flourishes[0].ready, true);
  assert.equal(futureSnap.flourishes[0].remainingMs, 0);
  assert.equal(rt.getSnapshot().flourishes[0].ready, false);

  // At exactly cooldownUntilMs, slot 1 is ready again.
  now = 12_500;
  const f1Again = rt.triggerFlourish(1);
  assert.equal(f1Again.ok, true);
  assert.equal(f1Again.comboCount, 3);
  assert.equal(f1Again.bonusMultiplier, 1.2);

  // Flourish history stays bounded.
  for (let i = 0; i < 40; i += 1) {
    now += 3000;
    rt.triggerFlourish((i % 8) + 1);
  }
  assert.equal(rt.getSnapshot().flourishHistory.length, ENTERTAINER_BAND_LIMITS.maxFlourishHistory);
});

test('band sync tracks leader promotion, instruments, caps, and prototype-key guards', () => {
  let now = 5000;
  const rt = createEntertainerBandRuntime({ clock: () => now, maxBandMembers: 3 });

  assert.equal(rt.upsertBandMember(null).ok, false);
  assert.equal(rt.upsertBandMember({ id: '__proto__', name: 'bad' }).code, 'invalid_id');
  assert.equal(rt.upsertBandMember({ id: 'constructor', name: 'bad' }).code, 'invalid_id');
  assert.equal(rt.upsertBandMember({ id: 'prototype', name: 'bad' }).code, 'invalid_id');
  assert.equal(rt.removeBandMember('__proto__').code, 'invalid_id');

  const m1 = rt.upsertBandMember({ id: 'lead_1', name: 'Ari', instrument: 'slitherhorn' });
  assert.equal(m1.ok, true);
  assert.equal(m1.member.isLeader, true);

  const m2 = rt.upsertBandMember({ id: 'horn_2', name: 'Boba', instrument: 'kloo_horn', synced: true, inRange: true });
  assert.equal(m2.ok, true);

  const m3 = rt.upsertBandMember({ id: 'keys_3', name: 'Cora', instrument: 'nalargon', synced: false, inRange: true });
  assert.equal(m3.ok, true);

  // Cap enforced.
  assert.equal(rt.upsertBandMember({ id: 'extra_4', name: 'Dex', instrument: 'bandfill' }).code, 'band_full');

  let band = rt.getSnapshot().band;
  assert.equal(band.leaderId, 'lead_1');
  assert.equal(band.memberCount, 3);
  assert.equal(band.syncedCount, 2);
  assert.equal(band.syncBonusMultiplier, 1.25);

  // Removing leader promotes next member.
  const rm = rt.removeBandMember('lead_1');
  assert.equal(rm.ok, true);
  assert.equal(rm.removed, true);
  assert.equal(rm.leaderId, 'horn_2');

  band = rt.getSnapshot().band;
  assert.equal(band.memberCount, 2);
  assert.equal(band.syncedCount, 1);
  assert.equal(band.syncBonusMultiplier, 1);
});

test('audience NGE inspiration buff ticks scale with band sync and flourish combo deterministically', () => {
  let now = 0;
  const rt = createEntertainerBandRuntime({
    clock: () => now,
    tickIntervalMs: 5000,
    buffStrengthPerTick: 10,
    inspirationDurationPerTickSec: 20,
    buffMax: 50,
    inspirationMaxDurationSec: 45,
    maxListeners: 2,
  });

  // Prototype keys and non-finite inputs rejected.
  assert.equal(rt.addListener('__proto__').code, 'invalid_id');
  assert.equal(rt.addListener({ id: 'p1', inspirationDurationSec: NaN }).code, 'invalid_duration');
  assert.equal(rt.addListener({ id: 'p1', inspirationDurationSec: -5 }).code, 'invalid_duration');
  assert.equal(rt.tick(NaN).code, 'invalid_time');
  assert.equal(rt.tick(Infinity).code, 'invalid_time');

  assert.equal(rt.addListener('patron_a').ok, true);
  assert.equal(rt.addListener('patron_a').added, false);
  assert.equal(rt.addListener('patron_b').ok, true);
  assert.equal(rt.addListener('patron_c').code, 'audience_full');

  // No ticks while idle.
  assert.equal(rt.tick(10_000).ticks, 0);

  // Start performing at t=10000 with 2 synced band members (1.25x) and combo 2 (1.1x) -> 1.375x.
  now = 10_000;
  rt.startPerformance('music', 'rock');
  rt.upsertBandMember({ id: 'b1', instrument: 'slitherhorn', synced: true, inRange: true });
  rt.upsertBandMember({ id: 'b2', instrument: 'kloo_horn', synced: true, inRange: true });
  rt.triggerFlourish(1);
  rt.triggerFlourish(2);

  // Before tickIntervalMs -> 0 ticks.
  assert.equal(rt.tick(14_999).ticks, 0);

  // Backwards clock does not grant negative ticks.
  assert.equal(rt.tick(9_000).ticks, 0);

  // Exactly 1 tick at 15000ms: progress = 13.75, duration = 27.5s.
  const t1 = rt.tick(15_000);
  assert.equal(t1.ok, true);
  assert.equal(t1.ticks, 1);
  assert.equal(t1.effectiveDurationPerTickSec, 27.5);
  assert.equal(t1.buffsApplied, 27.5);
  assert.equal(t1.inspirationDurationAddedSec, 55);

  // Advance 20000ms (4 ticks) -> clamps cleanly to buffMax (50) and max duration (45s).
  const t2 = rt.tick(35_000);
  assert.equal(t2.ticks, 4);
  const snap = rt.getSnapshot();
  assert.equal(snap.audience.listeners[0].inspirationProgress, 50);
  assert.equal(snap.audience.listeners[0].inspirationDurationSec, 45);
  assert.equal(snap.audience.totalTicks, 5);
});

test('tick retains excess elapsed ticks beyond maxTicksPerCall (RT-22-02)', () => {
  let now = 0;
  const rt = createEntertainerBandRuntime({
    clock: () => now,
    tickIntervalMs: 1000,
    buffStrengthPerTick: 1,
    buffMax: 1000,
  });
  rt.addListener('patron_a');
  rt.startPerformance('music', 'rock');
  const first = rt.tick(ENTERTAINER_BAND_LIMITS.maxTicksPerCall * 1000 + 5000);
  assert.equal(first.ticks, ENTERTAINER_BAND_LIMITS.maxTicksPerCall);
  const second = rt.tick(ENTERTAINER_BAND_LIMITS.maxTicksPerCall * 1000 + 5000);
  assert.equal(second.ticks, 5);
});

test('tip ledger bounds history while preserving lifetime totals and rejecting invalid amounts', () => {
  let now = 2000;
  const rt = createEntertainerBandRuntime({ clock: () => now, maxTips: 3 });

  assert.equal(rt.recordTip('__proto__', 50).code, 'invalid_sender');
  assert.equal(rt.recordTip('   ', 50).code, 'invalid_sender');
  for (const bad of [0, -10, NaN, Infinity, -Infinity, 12.5, '100', ENTERTAINER_BAND_LIMITS.maxTipAmount + 1]) {
    assert.equal(rt.recordTip('Alice', bad).code, 'invalid_amount', `Expected invalid_amount for ${String(bad)}`);
  }

  rt.startPerformance('music', 'blues');
  rt.recordTip('Alice', 100);
  rt.recordTip('Bob', 250);
  rt.recordTip('Alice', 150);
  rt.recordTip('Cara', 50);

  const tips = rt.getSnapshot().tips;
  assert.equal(tips.ledger.length, 3);
  assert.equal(tips.totalTips, 550);
  assert.equal(tips.tipCount, 4);
  assert.deepEqual(tips.topTippers, [
    { from: 'Alice', total: 250 },
    { from: 'Bob', total: 250 },
    { from: 'Cara', total: 50 },
  ]);
});

test('wire PlayMusicMessage and ObjControllerMessage CM_musicFlourish / CM_animationAction decode cleanly', () => {
  let now = 4000;
  const rt = createEntertainerBandRuntime({ clock: () => now });

  // Truncated packet throws LoginError('protocol').
  assert.throws(() => rt.applyPacket(new Uint8Array(2)), LoginError);
  assert.throws(() => rt.applyPacket('not-bytes'), LoginError);

  // PlayMusicMessage starts music performance.
  const playPkt = makePlayMusicPacket({ musicName: 'ceremonial', sourceObjId: '777', playType: 1, loop: true });
  const rPlay = rt.applyPacket(playPkt);
  assert.equal(rPlay.ok, true);
  assert.equal(rPlay.applied, true);
  assert.equal(rt.getSnapshot().performance.name, 'ceremonial');
  assert.equal(rt.getSnapshot().performance.sourceObjId, '777');

  // CM_musicFlourish (358) via controller-wave5 triggers flourish slot 3.
  const flourishPkt = wrapControllerPacket(
    CONTROLLER_WAVE5_CODES.CM_musicFlourish,
    '777',
    new Uint8Array(encodeMusicFlourish({ value: 3 })),
  );
  const rFl = rt.applyPacket(flourishPkt);
  assert.equal(rFl.ok, true);
  assert.equal(rFl.applied, true);
  assert.equal(rt.getSnapshot().performance.lastFlourishSlot, 3);

  // CM_animationAction (242) via controller-wave5 records animation.
  const animPkt = wrapControllerPacket(
    CONTROLLER_WAVE5_CODES.CM_animationAction,
    '777',
    new Uint8Array(encodeAnimationAction({ text: 'salute1' })),
  );
  const rAnim = rt.applyPacket(animPkt);
  assert.equal(rAnim.ok, true);
  assert.equal(rt.getSnapshot().performance.lastAnimationAction, 'salute1');

  // Unknown controller code returns applied: false.
  const unknownCtrl = wrapControllerPacket(999999, '777', new Uint8Array(0));
  assert.equal(rt.applyPacket(unknownCtrl).applied, false);

  // Empty PlayMusicMessage stops performance.
  const stopPkt = makePlayMusicPacket({ musicName: '', sourceObjId: '777', playType: 0, loop: false });
  const rStop = rt.applyPacket(stopPkt);
  assert.equal(rStop.ok, true);
  assert.equal(rStop.action, 'stop');
  assert.equal(rt.getSnapshot().performance.active, false);
});

test('snapshots are deeply frozen and reset restores clean initial state', () => {
  let now = 1000;
  const rt = createEntertainerBandRuntime({ clock: () => now });
  rt.startPerformance('music', 'waltz');
  rt.upsertBandMember({ id: 'm1', name: 'Solo', instrument: 'traz' });
  rt.addListener('l1');
  rt.recordTip('Fan', 75);
  rt.triggerFlourish(4);

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);

  let seen = 0;
  const unsub = rt.subscribe(() => {
    seen += 1;
  });
  const resetSnap = rt.reset();
  assertDeepFrozen(resetSnap);
  assert.equal(seen, 1);
  assert.equal(resetSnap.seq, 0);
  assert.equal(resetSnap.performance.active, false);
  assert.equal(resetSnap.band.memberCount, 0);
  assert.equal(resetSnap.audience.listenerCount, 0);
  assert.equal(resetSnap.tips.totalTips, 0);

  unsub();
  unsub();
  rt.startPerformance('dance', 'formal');
  assert.equal(seen, 1);
});

test('mountEntertainerBandPanel supports tabs, flourishes 1..8, XSS-safe textContent, and idempotent destroy', () => {
  let now = 1000;
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createEntertainerBandRuntime({ clock: () => now });

  const panel = mountEntertainerBandPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'entertainer-band');
  assert.equal(container.children.length, 1);

  // Switch tabs.
  const tabBtns = panel.el.findAll((n) => n.dataset?.tab !== undefined);
  assert.equal(tabBtns.length, 3);
  tabBtns[1].click();
  assert.equal(panel.el.findAll((n) => n.dataset?.panel === 'band')[0].hidden, false);
  assert.equal(panel.el.findAll((n) => n.dataset?.panel === 'performance')[0].hidden, true);
  tabBtns[0].click();

  // Start music & trigger all 8 flourish buttons.
  panel.el.findAll((n) => n.dataset?.action === 'start-music')[0].click();
  assert.equal(rt.getSnapshot().performance.active, true);
  const fBtns = panel.el.findAll((n) => n.dataset?.action === 'trigger-flourish');
  assert.equal(fBtns.length, 8);
  for (const btn of fBtns) btn.click();
  assert.equal(rt.getSnapshot().performance.flourishCount, 8);

  // Band member add/remove through UI.
  panel.el.findAll((n) => n.dataset?.action === 'add-band-member')[0].click();
  assert.equal(rt.getSnapshot().band.memberCount, 1);
  panel.el.findAll((n) => n.dataset?.action === 'remove-band-member')[0].click();
  assert.equal(rt.getSnapshot().band.memberCount, 0);

  // Audience & tip buttons.
  panel.el.findAll((n) => n.dataset?.action === 'add-listener')[0].click();
  panel.el.findAll((n) => n.dataset?.action === 'record-tip')[0].click();
  assert.equal(rt.getSnapshot().audience.listenerCount, 1);
  assert.equal(rt.getSnapshot().tips.totalTips, 100);

  // XSS payloads render strictly as literal textContent with no injected element tags.
  const xssPayload = '<img src=x onerror=alert(1)><script>evil()</script>';
  rt.startPerformance('music', xssPayload);
  rt.upsertBandMember({ id: 'xss_1', name: xssPayload, instrument: 'vocals' });
  rt.recordTip(xssPayload, 42);
  assert.match(panel.el.textAll(), /<img src=x onerror=alert\(1\)>/);
  assert.equal(doc.createdTags.includes('IMG'), false);
  assert.equal(doc.createdTags.includes('SCRIPT'), false);

  // Idempotent destroy removes node, listeners, and ignores future updates.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  for (const node of panel.el.findAll(() => true)) {
    assert.equal(node.listenerCount(), 0);
  }
  rt.recordTip('AfterDestroy', 99);
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static security & hygiene check: zero unsafe sinks, zero node: imports, zero Buffer, zero forbidden word', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-entertainer-band.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-entertainer-band.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-entertainer-band.test.js'), 'utf8');

  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(panelSrc), false, `Unsafe sink found in panel: ${re}`);
  }

  const mathRandomRe = new RegExp(`\\bMath\\.${'ran' + 'dom'}\\s*\\(`);
  for (const [label, src] of [['runtime', runtimeSrc], ['panel', panelSrc]]) {
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(/\bfrom\s+['"]https?:/.test(src), false, `${label} must not import external URLs`);
    assert.equal(mathRandomRe.test(src), false, `${label} must not use non-deterministic RNG`);
  }

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  for (const [label, src] of [['runtime', runtimeSrc], ['panel', panelSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} contains forbidden brand term`);
  }
  assert.equal(mathRandomRe.test(testSrc), false, 'test must not use non-deterministic RNG');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { opcode } from '../lib/login.js';
import {
  COMMAND_TIMER_FLAGS,
  HUD_CONTROLLER_MESSAGE_IDS,
  encodeCommandTimerPayload,
  encodeUpdatePostureMessage,
  encodeUpdatePvpStatusMessage,
} from '../lib/parity/hud-messages.js';
import {
  CREATURE_STATES,
  POSTURES,
  PVP_FACTIONS,
  PVP_FLAGS,
} from '../lib/parity/combat-state-rules.js';
import {
  CONTROLLER_WAVE4_CODES,
  encodeSlowDownEffect,
} from '../lib/parity/controller-wave4.js';
import {
  CONTROLLER_WAVE7_CODES,
  encodeRemoveSlowDownEffect,
} from '../lib/parity/controller-wave7.js';
import {
  DEFAULT_GCD_GROUP,
  DOT_KINDS,
  STATE_ALERT_SPECS,
  createBuffCooldownHudRuntime,
} from '../lib/parity/live-buff-cooldown-hud.js';
import { mountBuffCooldownHudPanel } from '../public/parity-buff-cooldown-hud.js';

// --- Helper: wrap ObjControllerMessage (26-byte LE header) ---
function wrapObjController(code, targetId, payload, value = 0) {
  const header = Buffer.alloc(26);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('ObjControllerMessage'), 2);
  header.writeUInt32LE(0x23, 6); // flags
  header.writeInt32LE(code, 10);
  header.writeBigInt64LE(BigInt(targetId), 14);
  header.writeFloatLE(value, 22);
  const body = payload instanceof Uint8Array ? Buffer.from(payload) : Buffer.alloc(0);
  return Buffer.concat([header, body]);
}

// --- Minimal deterministic mock DOM ---
class MockStyle {
  constructor() {
    this.width = '';
  }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = new MockStyle();
    this._textContent = '';
    this.listeners = new Map();
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    this._textContent = String(value);
  }

  get firstChild() {
    return this.children[0] ?? null;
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
    if (idx === -1) throw new Error('Node not found');
    this.children.splice(idx, 1);
    child.parentNode = null;
    return child;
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

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  queryAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.queryAll(predicate, out);
    return out;
  }

  queryOne(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const hit = child.queryOne(predicate);
      if (hit) return hit;
    }
    return null;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

function makeClock(start = 1000) {
  let t = start;
  return {
    now: () => t,
    set: (next) => { t = next; },
    advance: (delta) => { t += delta; return t; },
  };
}

function assertDeepFrozen(obj, seen = new Set()) {
  if (obj === null || typeof obj !== 'object') return;
  if (seen.has(obj)) return;
  seen.add(obj);
  assert.equal(Object.isFrozen(obj), true, `Expected object to be frozen: ${Object.keys(obj).join(',')}`);
  for (const val of Object.values(obj)) {
    assertDeepFrozen(val, seen);
  }
}

// ---------------------------------------------------------------------------
// 1. Exports, frozen API surface, and immutable snapshots
// ---------------------------------------------------------------------------
test('createBuffCooldownHudRuntime exports frozen API and produces deep-frozen snapshots', () => {
  assert.deepEqual(DOT_KINDS, ['bleed', 'poison', 'disease', 'fire']);
  assert.equal(DEFAULT_GCD_GROUP, 'global');
  assert.equal(STATE_ALERT_SPECS.length, 41);
  assert.equal(Object.isFrozen(STATE_ALERT_SPECS), true);

  const clock = makeClock(500);
  const rt = createBuffCooldownHudRuntime({ clock: clock.now, playerId: '100' });
  assert.equal(Object.isFrozen(rt), true);

  const expectedKeys = [
    'applyMessage',
    'applyPacket',
    'clearCooldown',
    'getSnapshot',
    'removeBuff',
    'reset',
    'startCooldown',
    'subscribe',
    'tick',
    'upsertBuff',
  ];
  assert.deepEqual(Object.keys(rt).sort(), expectedKeys);

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.nowMs, 500);
  assert.equal(snap.posture.name, 'upright');
  assert.equal(snap.buffs.length, 0);
  assert.equal(snap.debuffs.length, 0);
  assert.equal(snap.dots.length, 0);
  assert.equal(snap.cooldowns.length, 0);
  assert.equal(snap.globalCooldown.ready, true);
  assert.equal(snap.states.activeCount, 0);
});

// ---------------------------------------------------------------------------
// 2. Real hud-messages.js & ObjControllerMessage CM_commandTimer integration
// ---------------------------------------------------------------------------
test('applyPacket decodes real UpdatePostureMessage, UpdatePvpStatusMessage, and CM_commandTimer', () => {
  const clock = makeClock(2000);
  const rt = createBuffCooldownHudRuntime({ clock: clock.now, playerId: '42' });

  const posturePkt = encodeUpdatePostureMessage({ posture: POSTURES.Prone, target: '42' });
  assert.equal(rt.applyPacket(posturePkt).ok, true);

  // Different target is rejected safely when playerId is set
  const otherPosturePkt = encodeUpdatePostureMessage({ posture: POSTURES.Dead, target: '999' });
  const otherRes = rt.applyPacket(otherPosturePkt);
  assert.equal(otherRes.ok, false);
  assert.equal(otherRes.reason, 'targetMismatch');
  assert.equal(rt.getSnapshot().posture.id, POSTURES.Prone);

  const pvpPkt = encodeUpdatePvpStatusMessage({
    flags: PVP_FLAGS.Declared | PVP_FLAGS.HasEnemies | PVP_FLAGS.YouCanAttack,
    factionId: PVP_FACTIONS.Rebel,
    target: '42',
  });
  assert.equal(rt.applyPacket(pvpPkt).ok, true);

  // Real CM_commandTimer (1096) with both cooldown & cooldown2 groups
  const timerPayload = encodeCommandTimerPayload({
    flags: (1 << COMMAND_TIMER_FLAGS.F_cooldown) | (1 << COMMAND_TIMER_FLAGS.F_cooldown2),
    sequenceId: 7,
    commandNameCrc: 0x12345678,
    cooldownGroup: 11,
    cooldownGroup2: 22,
    timers: {
      cooldown: { current: 2.0, max: 10.0 },
      cooldown2: { current: 1.0, max: 5.0 },
    },
  });
  const timerPkt = wrapObjController(HUD_CONTROLLER_MESSAGE_IDS.CM_commandTimer, 42n, timerPayload);
  const timerView = new Uint8Array(timerPkt.length);
  timerView.set(timerPkt);
  assert.equal(rt.applyPacket(timerView).ok, true);

  const s1 = rt.getSnapshot();
  assert.equal(s1.posture.name, 'prone');
  assert.equal(s1.pvp.overt, true);
  assert.equal(s1.pvp.tef, true);
  assert.equal(s1.cooldowns.length, 1);
  assert.equal(s1.cooldowns[0].cmdHash, 0x12345678);
  assert.equal(s1.cooldowns[0].durationMs, 10_000);
  assert.equal(s1.cooldowns[0].remainingMs, 8_000);
  assert.equal(s1.cooldowns[0].swgProgressPercent, 80);
  assert.equal(s1.cooldownGroups.length, 2);
  assert.deepEqual(
    s1.cooldownGroups.map((g) => g.group).sort(),
    ['11', '22'],
  );

  // Advance 5 seconds deterministically
  const tick1 = rt.tick(7000);
  assert.equal(tick1.snapshot.cooldowns[0].remainingMs, 3_000);
  assert.equal(tick1.snapshot.cooldowns[0].swgProgressPercent, 30);

  // Advance past expiry
  const tick2 = rt.tick(10_500);
  assert.equal(tick2.changed, true);
  assert.ok(tick2.expiredCooldowns >= 1);
  assert.equal(tick2.snapshot.cooldowns.length, 0);
  assert.equal(tick2.snapshot.cooldownGroups.length, 0);
});

// ---------------------------------------------------------------------------
// 3. Wave 4 / Wave 7 slowDownEffect packets & StateUpdate bitmask alerts
// ---------------------------------------------------------------------------
test('CM_slowDownEffect / CM_removeSlowDownEffect packets and 64-bit state-bit alerts work end to end', () => {
  const clock = makeClock(1000);
  const rt = createBuffCooldownHudRuntime({ clock: clock.now, playerId: '7' });

  const slowPayload = encodeSlowDownEffect({
    targetId: 7n,
    coneLength: 10,
    coneAngle: 45,
    slopeAngle: 15,
    expireTime: 8,
  });
  const slowPkt = wrapObjController(CONTROLLER_WAVE4_CODES.CM_slowDownEffect, 7n, slowPayload);
  assert.equal(rt.applyPacket(slowPkt).ok, true);
  assert.equal(rt.getSnapshot().debuffs.length, 1);
  assert.equal(rt.getSnapshot().debuffs[0].id, 'effect:slowdown');
  assert.equal(rt.getSnapshot().debuffs[0].remainingMs, 8000);

  // Remove slowdown via wave 7 packet
  const removePkt = wrapObjController(
    CONTROLLER_WAVE7_CODES.CM_removeSlowDownEffect,
    7n,
    encodeRemoveSlowDownEffect(),
  );
  assert.equal(rt.applyPacket(removePkt).ok, true);
  assert.equal(rt.getSnapshot().debuffs.length, 0);

  // 64-bit state mask: Bleeding + Poisoned + Diseased + OnFire + Stunned + Combat + ElectricBurned (bit 36)
  const mask =
    (1n << BigInt(CREATURE_STATES.Combat)) |
    (1n << BigInt(CREATURE_STATES.Stunned)) |
    (1n << BigInt(CREATURE_STATES.Poisoned)) |
    (1n << BigInt(CREATURE_STATES.Bleeding)) |
    (1n << BigInt(CREATURE_STATES.Diseased)) |
    (1n << BigInt(CREATURE_STATES.OnFire)) |
    (1n << BigInt(CREATURE_STATES.ElectricBurned));

  assert.equal(rt.applyMessage({ type: 'StateUpdate', states: mask, target: '7' }).ok, true);
  const snap = rt.getSnapshot();
  assert.equal(snap.states.activeCount, 7);
  assert.equal(snap.states.hasUnknownBits, false);
  const alertNames = snap.stateAlerts.map((a) => a.name);
  assert.ok(alertNames.includes('combat'));
  assert.ok(alertNames.includes('stunned'));
  assert.ok(alertNames.includes('poisoned'));
  assert.ok(alertNames.includes('bleeding'));
  assert.ok(alertNames.includes('diseased'));
  assert.ok(alertNames.includes('onFire'));
  assert.ok(alertNames.includes('electricBurned'));

  const dotAlerts = snap.stateAlerts.filter((a) => a.category === 'dot');
  assert.equal(dotAlerts.length, 5);
  const ccAlerts = snap.stateAlerts.filter((a) => a.category === 'cc');
  assert.equal(ccAlerts.length, 1);
  assert.equal(ccAlerts[0].severity, 'danger');
});

// ---------------------------------------------------------------------------
// 4. Buffs, DoT stacking, blinking threshold, and deterministic expiry sweep
// ---------------------------------------------------------------------------
test('DoT stacking, alias normalization, blinking threshold, caps, and expiry sweep', () => {
  const clock = makeClock(0);
  const rt = createBuffCooldownHudRuntime({
    clock: clock.now,
    maxBuffs: 2,
    maxDebuffs: 4,
    blinkThresholdMs: 5000,
    maxStacks: 5,
  });

  // Upsert 3 buffs -> capped at 2 displayed with overflowBuffs=1
  rt.upsertBuff({ id: 'b1', name: 'Health Buff', kind: 'buff', durationMs: 20_000, priority: 3 });
  rt.upsertBuff({ id: 'b2', name: 'Action Buff', kind: 'buff', durationMs: 20_000, priority: 2 });
  rt.upsertBuff({ id: 'b3', name: 'Mind Buff', kind: 'buff', durationMs: 20_000, priority: 1 });
  let snap = rt.getSnapshot();
  assert.equal(snap.buffs.length, 2);
  assert.equal(snap.overflowBuffs, 1);
  assert.equal(snap.buffs[0].blinking, false);

  // All 4 DoT types with stacking & alias normalization
  rt.upsertBuff({ id: 'bleed_1', name: 'Rancor Bleed', dotType: 'bleeding', stacks: 2, durationMs: 10_000, damagePerTick: 120, tickIntervalMs: 2000 });
  rt.applyMessage({ type: 'DotTick', id: 'bleed_1', dotType: 'bleed', durationMs: 10_000, damage: 150 });
  rt.applyMessage({ type: 'DotTick', id: 'bleed_1', dotType: 'bleed', addStacks: 10, durationMs: 10_000 });
  rt.upsertBuff({ id: 'poison_1', name: 'Krayt Poison', dotType: 'poison', durationMs: 6_000, damagePerTick: 80 });
  rt.upsertBuff({ id: 'disease_1', name: 'Plague', dotType: 'disease', durationMs: 15_000, damagePerTick: 40 });
  rt.upsertBuff({ id: 'fire_1', name: 'Flame Jet', dotType: 'onFire', durationMs: 4_000, damagePerTick: 200 });

  snap = rt.getSnapshot();
  assert.equal(snap.dots.length, 4);
  const bleed = snap.dots.find((d) => d.id === 'bleed_1');
  assert.equal(bleed.dotType, 'bleed');
  assert.equal(bleed.stacks, 5); // clamped to maxStacks
  assert.equal(bleed.damagePerTick, 150);

  const fire = snap.dots.find((d) => d.id === 'fire_1');
  assert.equal(fire.dotType, 'fire');
  assert.equal(fire.blinking, true); // 4000 <= 5000

  // Sweep at t = 4500ms -> fire_1 expires
  clock.set(4500);
  const t1 = rt.tick(4500);
  assert.equal(t1.expiredBuffs, 1);
  assert.equal(t1.snapshot.dots.find((d) => d.id === 'fire_1'), undefined);
  assert.equal(t1.snapshot.dots.find((d) => d.id === 'poison_1').blinking, true);

  // Sweep at t = 16000ms -> all remaining DoTs expire, buffs are blinking (4000 <= 5000)
  clock.set(16_000);
  const t2 = rt.tick(16_000);
  assert.equal(t2.expiredBuffs, 3);
  assert.equal(t2.snapshot.dots.length, 0);
  assert.equal(t2.snapshot.buffs.every((b) => b.blinking), true);

  // Explicit removeBuff
  const rem = rt.removeBuff('b1');
  assert.equal(rem.removed, true);
  assert.equal(rt.getSnapshot().buffs.find((b) => b.id === 'b1'), undefined);
});

// ---------------------------------------------------------------------------
// 5. GCD vs per-command cooldowns
// ---------------------------------------------------------------------------
test('GCD vs per-command cooldowns track blockedByGlobal and effectiveRemainingMs accurately', () => {
  const clock = makeClock(0);
  const rt = createBuffCooldownHudRuntime({ clock: clock.now });

  // Short command (1s) triggered alongside longer GCD (2s)
  rt.startCooldown(0xabc1, 1000, { label: 'Quick Shot', globalDurationMs: 2000 });
  // Long command (8s)
  rt.startCooldown(0xabc2, 8000, 'Headshot');

  let snap = rt.getSnapshot();
  assert.equal(snap.globalCooldown.active, true);
  assert.equal(snap.globalCooldown.durationMs, 2000);
  assert.equal(snap.globalCooldown.remainingMs, 2000);

  const quick = snap.cooldowns.find((c) => c.cmdHash === 0xabc1);
  const head = snap.cooldowns.find((c) => c.cmdHash === 0xabc2);
  assert.equal(quick.blockedByGlobal, true);
  assert.equal(quick.blockingGroup, DEFAULT_GCD_GROUP);
  assert.equal(quick.effectiveRemainingMs, 2000);
  assert.equal(head.blockedByGlobal, false);
  assert.equal(head.blockingGroup, 'cmd_43970');
  assert.equal(head.effectiveRemainingMs, 8000);

  // Clear GCD -> quick shot is no longer blocked by global
  assert.equal(rt.clearCooldown('global').cleared, true);
  snap = rt.getSnapshot();
  assert.equal(snap.globalCooldown.ready, true);
  assert.equal(snap.cooldowns.find((c) => c.cmdHash === 0xabc1).blockedByGlobal, false);
  assert.equal(snap.cooldowns.find((c) => c.cmdHash === 0xabc1).effectiveRemainingMs, 1000);

  // Advance past quick shot expiry
  const tickRes = rt.tick(1500);
  assert.equal(tickRes.expiredCooldowns, 1);
  assert.equal(tickRes.snapshot.cooldowns.length, 1);
  assert.equal(tickRes.snapshot.cooldowns[0].cmdHash, 0xabc2);
});

// ---------------------------------------------------------------------------
// 6. Guards: prototype keys, non-finite values, malformed packets, reset()
// ---------------------------------------------------------------------------
test('rejects prototype keys, non-finite numbers, malformed packets, and resets cleanly', () => {
  const clock = makeClock(100);
  const rt = createBuffCooldownHudRuntime({ clock: clock.now, initialNowMs: 100 });

  for (const bad of ['__proto__', 'constructor', 'prototype', ' __proto__ ']) {
    assert.equal(rt.upsertBuff({ id: bad, name: 'x', durationMs: 1000 }).ok, false);
    assert.equal(rt.removeBuff(bad).ok, false);
    assert.equal(rt.startCooldown(bad, 1000).ok, false);
    assert.equal(rt.clearCooldown(bad).ok, false);
    assert.equal(rt.applyMessage({ type: bad }).ok, false);
  }

  // Non-finite guards
  assert.equal(rt.upsertBuff({ id: 'nf1', durationMs: NaN }).ok, false);
  assert.equal(rt.upsertBuff({ id: 'nf2', durationMs: Infinity }).ok, false);
  assert.equal(rt.upsertBuff({ id: 'nf3', stacks: Infinity, durationMs: 1000 }).ok, false);
  assert.equal(rt.upsertBuff({ id: 'nf4', expiresAtMs: -Infinity }).ok, false);
  assert.equal(rt.upsertBuff({ id: 'nf5', damagePerTick: NaN, durationMs: 1000 }).ok, false);
  assert.equal(rt.startCooldown(1, NaN).ok, false);
  assert.equal(rt.startCooldown(1, Infinity).ok, false);
  assert.equal(rt.startCooldown(1, 1000, { globalDurationMs: -1 }).ok, false);
  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(Infinity).ok, false);

  // Malformed packets never throw
  assert.equal(rt.applyPacket(null).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array(2)).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array(26)).ok, false);

  // Subscriber fault isolation
  let goodCalls = 0;
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe(() => { goodCalls += 1; });
  rt.upsertBuff({ id: 'safe', name: 'Safe', durationMs: 5000 });
  assert.equal(goodCalls, 1);

  // Monotonic clock ignores backward tick
  rt.tick(500);
  const backSnap = rt.getSnapshot(200);
  assert.equal(backSnap.nowMs, 500);

  // Reset clears everything and resets monotonic clock back to initialNowMs
  const resetSnap = rt.reset();
  assert.equal(resetSnap.nowMs, 100);
  assert.equal(resetSnap.buffs.length, 0);
  assert.equal(resetSnap.debuffs.length, 0);
  assert.equal(resetSnap.cooldowns.length, 0);
  assert.equal(resetSnap.states.activeCount, 0);
  assert.equal(goodCalls, 2);

  unsubBad();
  unsubGood();
  rt.upsertBuff({ id: 'after', name: 'After', durationMs: 1000 });
  assert.equal(goodCalls, 2);
});

// ---------------------------------------------------------------------------
// 7. Mock-DOM mount / update / XSS safety / idempotent destroy
// ---------------------------------------------------------------------------
test('mountBuffCooldownHudPanel renders rows safely via textContent, updates live, and destroys idempotently', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const clock = makeClock(0);
  const rt = createBuffCooldownHudRuntime({ clock: clock.now });

  const mounted = mountBuffCooldownHudPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(mounted), true);
  assert.equal(mounted.el.dataset.parityFeature, 'buff-cooldown-hud');
  assert.equal(mounted.el.getAttribute('data-parity-feature'), 'buff-cooldown-hud');
  assert.equal(container.children.length, 1);

  const xssBuff = '<img src=x onerror=alert(1)>';
  const xssCd = '<script>evil()</script>';
  rt.upsertBuff({ id: 'xbuff', name: xssBuff, kind: 'buff', stacks: 3, durationMs: 12_000 });
  rt.upsertBuff({ id: 'xdot', name: 'Acid Burn', dotType: 'poison', stacks: 2, durationMs: 8_000, damagePerTick: 55 });
  rt.startCooldown(0x55, 4000, { label: xssCd, globalDurationMs: 1500 });
  rt.applyMessage({
    type: 'StateUpdate',
    states: (1n << BigInt(CREATURE_STATES.Bleeding)) | (1n << BigInt(CREATURE_STATES.Stunned)),
  });

  const buffsRow = mounted.el.queryOne((n) => n.dataset.role === 'buffs-row');
  const debuffsRow = mounted.el.queryOne((n) => n.dataset.role === 'debuffs-row');
  const gcdBar = mounted.el.queryOne((n) => n.dataset.role === 'gcd-bar');
  const cooldownsRow = mounted.el.queryOne((n) => n.dataset.role === 'cooldowns-row');
  const statesRow = mounted.el.queryOne((n) => n.dataset.role === 'states-row');

  assert.equal(buffsRow.children.length, 1);
  assert.equal(buffsRow.children[0].children.length, 0); // pure textContent, zero injected nodes
  assert.ok(buffsRow.children[0].textContent.includes(xssBuff));
  assert.ok(buffsRow.children[0].textContent.includes('x3'));

  assert.equal(debuffsRow.children.length, 1);
  assert.equal(debuffsRow.children[0].dataset.dotType, 'poison');
  assert.ok(debuffsRow.children[0].textContent.includes('[poison]'));
  assert.ok(debuffsRow.children[0].textContent.includes('55/t'));

  assert.equal(gcdBar.dataset.active, 'true');
  assert.equal(cooldownsRow.children.length, 1);
  assert.ok(cooldownsRow.children[0].textContent.includes(xssCd));
  assert.equal(cooldownsRow.children[0].queryOne((n) => n.className.includes('parity-bcd-bar-fill')).style.width, '100%');

  const pills = statesRow.queryAll((n) => n.dataset.stateName);
  assert.deepEqual(pills.map((p) => p.dataset.stateName).sort(), ['bleeding', 'stunned']);

  // Advance clock -> progress bar shrinks
  clock.set(2000);
  rt.tick(2000);
  assert.equal(cooldownsRow.children[0].queryOne((n) => n.className.includes('parity-bcd-bar-fill')).style.width, '50%');
  assert.equal(gcdBar.dataset.active, 'false');

  // Idempotent destroy stops updates & detaches node
  mounted.destroy();
  mounted.destroy();
  assert.equal(container.children.length, 0);
  rt.upsertBuff({ id: 'post', name: 'PostDestroy', durationMs: 5000 });
  assert.equal(buffsRow.children.length, 1);
});

// ---------------------------------------------------------------------------
// 8. Static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer
// ---------------------------------------------------------------------------
test('static checks enforce zero unsafe DOM sinks, zero node:* imports, zero Buffer, zero host paths', () => {
  const libSrc = readFileSync(new URL('../lib/parity/live-buff-cooldown-hud.js', import.meta.url), 'utf8');
  const pubSrc = readFileSync(new URL('../public/parity-buff-cooldown-hud.js', import.meta.url), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-buff-cooldown-hud.js contains unsafe sink');

  const nodeImportRe = /['"]node:[^'"]+['"]/;
  assert.equal(nodeImportRe.test(libSrc), false, 'lib module must not import node:*');
  assert.equal(nodeImportRe.test(pubSrc), false, 'public module must not import node:*');

  const bufferRe = /\bBuffer\b/;
  assert.equal(bufferRe.test(libSrc), false, 'lib module must not reference Buffer');
  assert.equal(bufferRe.test(pubSrc), false, 'public module must not reference Buffer');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib module contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public module contains host path');
});

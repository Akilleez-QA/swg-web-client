import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { opcode } from '../lib/login.js';
import {
  CONTROLLER_WAVE4_CODES,
  encodeCombatAction,
} from '../lib/parity/controller-wave4.js';
import {
  COMBAT_DAMAGE_TYPES,
  COMBAT_DEFENSE_NAMES,
  COMBAT_OUTCOMES,
  createCombatDpsMeterRuntime,
} from '../lib/parity/live-combat-dps-meter.js';
import { mountCombatDpsMeterPanel } from '../public/parity-combat-dps-meter.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

// --- Helper: wrap ObjControllerMessage (26-byte LE header) ---
function wrapObjController(code, targetId, payload, value = 0) {
  const header = Buffer.alloc(26);
  header.writeUInt16LE(5, 0);
  header.writeUInt32LE(opcode('ObjControllerMessage'), 2);
  header.writeUInt32LE(0x23, 6);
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
    this.type = '';
    this.hidden = false;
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

  dispatchEvent(type) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of Array.from(set)) fn({ type, target: this });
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

function findAll(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children ?? []) {
    findAll(child, predicate, out);
  }
  return out;
}

function findByData(root, key, value) {
  return findAll(root, (n) => n.dataset && n.dataset[key] === String(value))[0] ?? null;
}

test('exports expected constants and frozen runtime API', () => {
  assert.deepEqual(COMBAT_DAMAGE_TYPES, [
    'kinetic', 'energy', 'blast', 'heat', 'cold', 'electric', 'acid', 'stun',
  ]);
  assert.deepEqual(COMBAT_OUTCOMES, [
    'hit', 'miss', 'dodge', 'block', 'crit', 'glancing', 'parry',
  ]);
  assert.equal(COMBAT_DEFENSE_NAMES[0], 'hit');
  assert.equal(COMBAT_DEFENSE_NAMES[1], 'block');
  assert.equal(COMBAT_DEFENSE_NAMES[2], 'dodge');

  const rt = createCombatDpsMeterRuntime({ initialNowMs: 1000 });
  assert.equal(Object.isFrozen(rt), true);
  for (const fn of [
    'applyPacket', 'applyMessage', 'recordHit', 'recordHeal', 'recordKill',
    'startEncounter', 'endEncounter', 'resetSession', 'tick', 'getSnapshot',
    'subscribe', 'reset',
  ]) {
    assert.equal(typeof rt[fn], 'function');
  }
});

test('sliding window DPS/HPS math and encounter lifecycle with deterministic clock', () => {
  let now = 0;
  const rt = createCombatDpsMeterRuntime({
    playerId: '100',
    windowMs: 10_000,
    clock: () => now,
  });

  rt.startEncounter('Krayt Dragon', 0);
  rt.recordHit({ actorId: '100', actorName: 'Hero', targetId: '900', ability: 'Headshot', amount: 1000, nowMs: 1000 });
  rt.recordHit({ actorId: '100', actorName: 'Hero', targetId: '900', ability: 'Headshot', amount: 2000, nowMs: 5000 });
  rt.recordHeal({ actorId: '100', actorName: 'Hero', targetId: '100', ability: 'Bacta Shot', amount: 700, overheal: 200, nowMs: 5000 });

  // Damage taken by player
  rt.recordHit({ actorId: '900', actorName: 'Krayt', targetId: '100', ability: 'Claw', amount: 400, nowMs: 5000 });

  let snap = rt.getSnapshot(10_000);
  assert.equal(snap.encounter.active, true);
  assert.equal(snap.encounter.label, 'Krayt Dragon');
  assert.equal(snap.encounter.durationMs, 10_000);
  assert.equal(snap.encounter.damageDone, 3000);
  assert.equal(snap.encounter.damageTaken, 400);
  assert.equal(snap.encounter.healingDone, 500);
  assert.equal(snap.encounter.overhealDone, 200);
  assert.equal(snap.dps.windowDps, 300); // 3000 / 10s
  assert.equal(snap.dps.windowDtps, 40); // 400 / 10s
  assert.equal(snap.dps.encounterDps, 300); // 3000 / 10s
  assert.equal(snap.hps.windowHps, 50); // 500 / 10s
  assert.equal(snap.hps.encounterHps, 50);

  // Advance to 12s: the hit at 1s falls out of the 10s sliding window (cutoff = 2s).
  now = 12_000;
  const tickRes = rt.tick(12_000);
  assert.equal(tickRes.ok, true);
  assert.equal(tickRes.pruned, true);
  snap = tickRes.snapshot;
  assert.equal(snap.dps.windowDamageDone, 2000);
  assert.equal(snap.dps.windowDps, 200);
  assert.equal(snap.encounter.damageDone, 3000);
  assert.equal(snap.encounter.durationMs, 12_000);
  assert.equal(snap.dps.encounterDps, 250); // 3000 / 12s

  // Threat: Hero = 3000*1 + 500*0.5 = 3250, Krayt = 400*1 = 400
  assert.equal(snap.threatTable.length, 2);
  assert.equal(snap.threatTable[0].id, '100');
  assert.equal(snap.threatTable[0].threat, 3250);
  assert.equal(snap.threatTable[1].id, '900');
  assert.equal(snap.threatTable[1].threat, 400);

  // End encounter freezes encounter duration.
  const endRes = rt.endEncounter(15_000);
  assert.equal(endRes.ok, true);
  assert.equal(endRes.durationMs, 15_000);

  snap = rt.getSnapshot(30_000);
  assert.equal(snap.encounter.active, false);
  assert.equal(snap.encounter.durationMs, 15_000);
  assert.equal(snap.dps.encounterDps, 200); // 3000 / 15s (frozen)
  assert.equal(snap.dps.windowDps, 0); // all samples aged out of 10s window

  // Reset session clears stats.
  const resetSnap = rt.resetSession(31_000);
  assert.equal(resetSnap.encounter.damageDone, 0);
  assert.equal(resetSnap.actors.length, 0);
  assert.equal(resetSnap.spam.length, 0);
});

test('damage-type breakdown, mitigation outcomes, and rates', () => {
  const rt = createCombatDpsMeterRuntime({ initialNowMs: 0 });
  rt.startEncounter('Breakdown', 0);

  rt.recordHit({ amount: 100, damageType: 'kinetic', outcome: 'hit', nowMs: 100 });
  rt.recordHit({ amount: 200, damageType: 2, outcome: 'crit', critical: true, nowMs: 200 }); // bit 2 = energy
  rt.recordHit({ amount: 50, damageType: 'blast', outcome: 'glancing', nowMs: 300 });
  rt.recordHit({ amount: 60, damageType: 'heat', outcome: 'block', blockedDamage: 40, nowMs: 400 });
  rt.recordHit({ amount: 70, damageType: 'cold', outcome: 'hit', nowMs: 500 });
  rt.recordHit({ amount: 80, damageType: 'electricity', outcome: 'hit', nowMs: 600 }); // alias -> electric
  rt.recordHit({ amount: 90, damageType: 128, outcome: 'hit', nowMs: 700 }); // bit 128 = acid
  rt.recordHit({ amount: 110, damageType: 'stun', outcome: 'hit', nowMs: 800 });
  rt.recordHit({ amount: 999, damageType: 'kinetic', outcome: 'miss', nowMs: 900 });
  rt.recordHit({ amount: 999, damageType: 'energy', outcome: 'dodge', nowMs: 1000 });
  rt.recordHit({ amount: 999, damageType: 'blast', outcome: 'parry', nowMs: 1100 });

  const bd = rt.getSnapshot(1100).breakdown;
  assert.equal(bd.attempts, 11);
  assert.equal(bd.hits, 8);
  assert.equal(bd.crits, 1);
  assert.equal(bd.glancings, 1);
  assert.equal(bd.blocks, 1);
  assert.equal(bd.blockedDamage, 40);
  assert.equal(bd.misses, 1);
  assert.equal(bd.dodges, 1);
  assert.equal(bd.parries, 1);
  assert.deepEqual(bd.damageTypes, {
    kinetic: 100,
    energy: 200,
    blast: 50,
    heat: 60,
    cold: 70,
    electric: 80,
    acid: 90,
    stun: 110,
  });
  assert.equal(bd.rates.hitRate, 8 / 11);
  assert.equal(bd.rates.critRate, 1 / 11);
  assert.equal(bd.rates.missRate, 1 / 11);
  assert.equal(bd.rates.dodgeRate, 1 / 11);
  assert.equal(bd.rates.parryRate, 1 / 11);
  assert.equal(bd.rates.blockRate, 1 / 11);
});

test('kill meter tracks kills, con tier, XP/hr, and credits/hr', () => {
  const rt = createCombatDpsMeterRuntime({
    playerId: '10',
    playerLevel: 50,
    initialNowMs: 0,
  });

  rt.recordKill({ victimName: 'Stormtrooper', xp: 1200, credits: 500, targetLevel: 50, nowMs: 0 });
  rt.recordKill({ victimName: 'AT-ST', xp: 3800, credits: 1500, targetLevel: 54, nowMs: 1_800_000 });

  // At 30 minutes elapsed: rates should be 2x totals.
  const snap = rt.getSnapshot(1_800_000);
  assert.equal(snap.kills.total, 2);
  assert.equal(snap.kills.xp, 5000);
  assert.equal(snap.kills.credits, 2000);
  assert.equal(snap.kills.killsPerHour, 4);
  assert.equal(snap.kills.xpPerHour, 10_000);
  assert.equal(snap.kills.creditsPerHour, 4000);
  assert.equal(snap.kills.recent[0].conTier, 'white');
  assert.equal(snap.kills.recent[1].conTier, 'red');
});

test('real CM_combatAction wire codec integration via applyPacket and CM_combatSpam/Damage via applyMessage', () => {
  const rt = createCombatDpsMeterRuntime({ playerId: '100', initialNowMs: 1000 });

  const actionPayload = encodeCombatAction({
    actionId: 42,
    attacker: {
      id: '100',
      weapon: '200',
      endPosture: 0,
      trailBits: 1,
      clientEffectId: 2,
      actionNameCrc: 0x12345678,
      useLocation: false,
      targetLocation: null,
      targetCell: null,
    },
    defenders: [
      { id: '400', endPosture: 2, defense: 0, clientEffectId: 4, hitLocation: 0, damageAmount: 350 },
      { id: '401', endPosture: 0, defense: 2, clientEffectId: 0, hitLocation: 1, damageAmount: 200 },
    ],
  });

  const packet = wrapObjController(CONTROLLER_WAVE4_CODES.CM_combatAction, '100', actionPayload);
  const res = rt.applyPacket(packet);
  assert.equal(res.ok, true);
  assert.equal(res.type, 'CM_combatAction');
  assert.equal(res.defendersProcessed, 2);

  let snap = rt.getSnapshot(1000);
  assert.equal(snap.encounter.damageDone, 350); // defender 401 dodged (defense: 2)
  assert.equal(snap.breakdown.dodges, 1);
  assert.equal(snap.breakdown.hits, 1);
  assert.equal(snap.lastAction.actionId, 42);
  assert.equal(snap.lastAction.endPostureName, 'upright');

  // Apply CM_combatSpam decoded message
  const spamRes = rt.applyMessage({
    type: 'CM_combatSpam',
    attacker: '100',
    defender: '400',
    attackName: { text: 'Flame Cone' },
    success: true,
    finalDamage: 250,
    damageType: 32, // heat
    blockedDamage: 50,
    blockResult: true,
    critical: true,
    nowMs: 2000,
  });
  assert.equal(spamRes.ok, true);
  assert.equal(spamRes.type, 'CM_combatSpam');

  snap = rt.getSnapshot(2000);
  assert.equal(snap.encounter.damageDone, 600);
  assert.equal(snap.breakdown.damageTypes.heat, 250);
  assert.equal(snap.breakdown.crits, 1);
  assert.equal(snap.breakdown.blocks, 1);

  // Invalid/truncated packet returns structured error without throwing.
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])).ok, false);
  assert.equal(rt.applyPacket(null).ok, false);
});

test('prototype-key guards, non-finite guards, bounded caps, and deep-frozen snapshots', () => {
  const rt = createCombatDpsMeterRuntime({
    maxActors: 3,
    maxAbilities: 3,
    maxSpamEntries: 4,
    maxKills: 2,
    initialNowMs: 0,
  });

  // Prototype-key rejection
  assert.equal(rt.recordHit({ actorId: '__proto__', amount: 100 }).ok, false);
  assert.equal(rt.recordHit({ actorId: 'constructor', amount: 100 }).ok, false);
  assert.equal(rt.recordHit({ actorId: '1', ability: 'prototype', amount: 100 }).ok, false);
  assert.equal(rt.recordHeal({ actorId: '__proto__', amount: 100 }).ok, false);
  assert.equal(rt.recordKill({ victimName: '__proto__', xp: 100 }).ok, false);

  // Non-finite & negative rejection
  assert.equal(rt.recordHit({ actorId: '1', amount: Number.NaN }).ok, false);
  assert.equal(rt.recordHit({ actorId: '1', amount: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.recordHit({ actorId: '1', amount: -5 }).ok, false);
  assert.equal(rt.recordHit({ actorId: '1', amount: 10, nowMs: Number.NaN }).ok, false);
  assert.equal(rt.recordHeal({ actorId: '1', amount: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.recordKill({ victimName: 'mob', xp: -1 }).ok, false);
  assert.equal(rt.recordKill({ victimName: 'mob', credits: Number.NaN }).ok, false);
  assert.equal(rt.tick(Number.POSITIVE_INFINITY).ok, false);

  // Bounded caps
  for (let i = 1; i <= 6; i += 1) {
    rt.recordHit({ actorId: `a${i}`, ability: `ab${i}`, amount: i * 10, nowMs: i * 100 });
    rt.recordKill({ victimName: `mob${i}`, xp: 100, credits: 10, nowMs: i * 100 });
  }
  const snap = rt.getSnapshot(1000);
  assert.equal(snap.actors.length, 3);
  assert.equal(snap.abilities.length, 3);
  assert.equal(snap.spam.length, 4);
  assert.equal(snap.kills.recent.length, 2);

  // Deep-frozen immutable snapshots
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.actors), true);
  assert.equal(Object.isFrozen(snap.actors[0]), true);
  assert.equal(Object.isFrozen(snap.breakdown), true);
  assert.equal(Object.isFrozen(snap.breakdown.damageTypes), true);
  assert.throws(() => {
    snap.encounter.damageDone = 999999;
  }, TypeError);
  assert.throws(() => {
    snap.breakdown.damageTypes.kinetic = 999999;
  }, TypeError);
});

test('mock-DOM mount, tab switching, encounter buttons, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createCombatDpsMeterRuntime({ playerId: '1', initialNowMs: 0 });
  const panel = mountCombatDpsMeterPanel(container, rt, { document: doc });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'combat-dps-meter');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'combat-dps-meter');
  assert.equal(panel.el.dataset.activeTab, 'dps');

  // Encounter buttons
  const btnStart = findByData(panel.el, 'action', 'start-encounter');
  const btnEnd = findByData(panel.el, 'action', 'end-encounter');
  const btnReset = findByData(panel.el, 'action', 'reset');
  assert.ok(btnStart && btnEnd && btnReset);

  btnStart.dispatchEvent('click');
  assert.equal(rt.getSnapshot().encounter.active, true);

  // Record XSS payload text in actor name, ability, victim
  const xss = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  rt.recordHit({
    actorId: '1',
    actorName: xss,
    ability: xss,
    amount: 500,
    damageType: 'energy',
    nowMs: 1000,
  });
  rt.recordKill({ victimName: xss, xp: 250, credits: 75, nowMs: 2000 });

  // Verify content is rendered safely via textContent with no created <script>/<img> elements.
  const dangerousNodes = findAll(panel.el, (n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG');
  assert.equal(dangerousNodes.length, 0);
  const spamList = findByData(panel.el, 'role', 'spam-list');
  assert.ok(spamList.textContent.includes('<script>alert(1)</script>'));

  // Tab switching
  for (const tabId of ['spam', 'kills', 'breakdown', 'dps']) {
    const tabBtn = findByData(panel.el, 'tab', tabId);
    const tabPanel = findByData(panel.el, 'panel', tabId);
    tabBtn.dispatchEvent('click');
    assert.equal(panel.el.dataset.activeTab, tabId);
    assert.equal(tabPanel.hidden, false);
  }

  btnEnd.dispatchEvent('click');
  assert.equal(rt.getSnapshot().encounter.active, false);

  btnReset.dispatchEvent('click');
  assert.equal(rt.getSnapshot().encounter.damageDone, 0);

  // Idempotent destroy unsubscribes and detaches
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.destroy(); // no-op
  rt.recordHit({ actorId: '1', amount: 123, nowMs: 3000 });
  assert.equal(findByData(panel.el, 'role', 'spam-list').children.length, 0);
});

test('static hygiene: zero unsafe sinks in public module and zero Node-only usage in lib module', () => {
  const pubSrc = readFileSync(new URL('../public/parity-combat-dps-meter.js', import.meta.url), 'utf8');
  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(pubSrc.includes(sink), false, `public module contains unsafe sink: ${sink}`);
  }

  const libSrc = readFileSync(new URL('../lib/parity/live-combat-dps-meter.js', import.meta.url), 'utf8');
  const findings = scanNodeOnlyUsage(libSrc);
  assert.deepEqual(findings, [], `lib module has Node-only usage: ${JSON.stringify(findings)}`);
  assert.equal(/\bfrom\s+['"]node:/.test(libSrc), false, 'lib module imports node:*');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib module references Buffer');
});

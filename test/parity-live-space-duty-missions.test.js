import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SPACE_DUTY_LIMITS,
  SPACE_DUTY_MISSION_CATALOG,
  SPACE_DUTY_MISSION_TYPES,
  SPACE_DUTY_TIER_TABLE,
  computeDutyEscalation,
  computeDutyPayout,
  createSpaceDutyMissionsRuntime,
} from '../lib/parity/live-space-duty-missions.js';
import { SWG_HYPERSPACE_ZONES } from '../lib/parity/ui-mediators-space-custom.js';
import { SPACE_MESSAGE_OPCODES } from '../lib/parity/space-messages.js';
import { mountSpaceDutyMissionsPanel } from '../public/parity-space-duty-missions.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.disabled = false;
    this.hidden = false;
    this.style = {};
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    }
    this.children.push(child);
    child.parentNode = this;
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

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(eventName, handler) {
    let list = this._listeners.get(eventName);
    if (!list) {
      list = [];
      this._listeners.set(eventName, list);
    }
    list.push(handler);
  }

  removeEventListener(eventName, handler) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(eventName) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    for (const handler of [...list]) {
      handler({ type: eventName, target: this });
    }
  }

  totalListenerCount() {
    let total = 0;
    for (const list of this._listeners.values()) total += list.length;
    for (const child of this.children) total += child.totalListenerCount();
    return total;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  findFirst(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

function makeHyperspacePacket(ownerId = 42n) {
  const bytes = new Uint8Array(14);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 2, true);
  view.setUint32(2, SPACE_MESSAGE_OPCODES.HyperspaceMessage, true);
  view.setBigInt64(6, BigInt(ownerId), true);
  return bytes;
}

test('mission catalog, escalation math, and tier scaling across tiers 1..5', () => {
  assert.deepEqual(SPACE_DUTY_MISSION_TYPES, ['destroy', 'patrol', 'escort', 'rescue', 'inspection']);
  assert.equal(SPACE_DUTY_MISSION_CATALOG.length, 5);
  assert.equal(SPACE_DUTY_TIER_TABLE.length, 5);

  const t1w1 = computeDutyEscalation('destroy', 1, 1);
  const t1w3 = computeDutyEscalation('destroy', 1, 3);
  const t1w9 = computeDutyEscalation('destroy', 1, 9);
  const t5w1 = computeDutyEscalation('destroy', 5, 1);
  const t5w5 = computeDutyEscalation('destroy', 5, 5);

  assert.equal(t1w1.effectiveTier, 1);
  assert.equal(t1w1.creditMultiplier, 1.0);
  assert.equal(t1w1.waveMultiplier, 1.0);

  // Escalates one tier every 2 waves.
  assert.equal(t1w3.effectiveTier, 2);
  assert.equal(t1w3.creditMultiplier, 1.35);
  assert.equal(t1w3.waveMultiplier, 1.3);
  assert.equal(t1w9.effectiveTier, 5);
  assert.equal(t1w9.hazardRating, 'Apex');

  // Never exceeds tier 5.
  assert.equal(t5w1.effectiveTier, 5);
  assert.equal(t5w5.effectiveTier, 5);
  assert.ok(t5w5.projectedBaseCredits > t5w1.projectedBaseCredits);
  assert.ok(t5w5.projectedBaseXp > t5w1.projectedBaseXp);

  // Exact payout math check for destroy wave 1 vs wave 2 streak.
  const w1 = computeDutyPayout({ missionType: 'destroy', startingTier: 1, waveNo: 1, kills: 4, credits: 1000, streak: 1 });
  assert.equal(w1.streakBonusPct, 0);
  assert.equal(w1.streakMultiplier, 1.0);
  assert.equal(w1.killCredits, 720);
  assert.equal(w1.waveCredits, 1720);

  const w2 = computeDutyPayout({ missionType: 'destroy', startingTier: 1, waveNo: 2, kills: 4, credits: 1000, streak: 2 });
  assert.equal(w2.streakBonusPct, 10);
  assert.equal(w2.streakMultiplier, 1.1);
  // Base 1000 * 1.15 = 1150, kills 4 * 180 = 720, sum 1870 * 1.1 = 2057.
  assert.equal(w2.waveCredits, 2057);

  // Streak bonus caps at +100% (multiplier 2.0) at streak >= 11.
  const w12 = computeDutyPayout({ missionType: 'destroy', startingTier: 1, waveNo: 1, kills: 0, credits: 1000, streak: 12 });
  assert.equal(w12.streakBonusPct, SPACE_DUTY_LIMITS.maxStreakBonusPct);
  assert.equal(w12.streakMultiplier, 2.0);
  assert.equal(w12.waveCredits, 2000);
});

test('runtime deterministic clock, streak progression, abort payout banking, and elapsed timer', () => {
  let now = 10_000;
  const runtime = createSpaceDutyMissionsRuntime({ clock: () => now });
  const events = [];
  const unsub = runtime.subscribe((snap) => events.push(snap.status));

  assert.equal(runtime.selectMissionType('patrol').ok, true);
  const accepted = runtime.acceptDuty('space_corellia', 2);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.missionType, 'patrol');
  assert.equal(accepted.zoneId, 'space_corellia');
  assert.equal(accepted.tier, 2);

  // Cannot accept second active duty.
  assert.equal(runtime.acceptDuty('space_naboo', 1).ok, false);

  now = 25_000;
  const tickRes = runtime.tick(now);
  assert.equal(tickRes.ok, true);
  assert.equal(tickRes.elapsedMs, 15_000);

  const w1 = runtime.recordWaveCleared(1, 3, 1000);
  assert.equal(w1.ok, true);
  assert.equal(w1.streak, 1);
  assert.equal(w1.streakBonusPct, 0);
  assert.equal(w1.effectiveTier, 2);

  // Stale/duplicate wave rejected.
  assert.equal(runtime.recordWaveCleared(1, 2, 500).ok, false);

  now = 55_000;
  const w2 = runtime.recordWaveCleared(2, 4, 1000);
  assert.equal(w2.ok, true);
  assert.equal(w2.streak, 2);
  assert.equal(w2.streakBonusPct, 10);

  now = 70_000;
  const w3 = runtime.recordWaveCleared(3, 5, 1000);
  assert.equal(w3.ok, true);
  assert.equal(w3.streak, 3);
  assert.equal(w3.effectiveTier, 3);
  assert.equal(w3.streakBonusPct, 20);

  const snapActive = runtime.getSnapshot(80_000);
  assert.equal(snapActive.activeDuty.elapsedMs, 70_000);
  assert.equal(snapActive.activeDuty.peakTier, 3);
  assert.equal(snapActive.activeDuty.cumulativeCredits, w1.waveCredits + w2.waveCredits + w3.waveCredits);

  const aborted = runtime.abortDuty();
  assert.equal(aborted.ok, true);
  assert.equal(aborted.outcome, 'aborted');
  assert.equal(aborted.creditsEarned, snapActive.activeDuty.cumulativeCredits);
  assert.equal(aborted.xpEarned, snapActive.activeDuty.cumulativeXp);

  const snapAfter = runtime.getSnapshot();
  assert.equal(snapAfter.status, 'aborted');
  assert.equal(snapAfter.activeDuty.streak, 0);
  assert.equal(snapAfter.totals.abortCount, 1);
  assert.equal(snapAfter.totals.failureCount, 0);
  assert.equal(snapAfter.totals.bankedCredits, aborted.creditsEarned);
  assert.equal(snapAfter.totals.bestStreak, 3);
  assert.equal(snapAfter.payoutHistory.length, 1);
  assert.equal(snapAfter.payoutHistory[0].outcome, 'aborted');
  assert.equal(snapAfter.payoutHistory[0].forfeitedCredits, 0);

  // Double abort rejected.
  assert.equal(runtime.abortDuty().ok, false);
  assert.ok(events.includes('active'));
  assert.ok(events.includes('aborted'));
  unsub();
});

test('hull failure vs abort differentiates forfeited credits and retains partial flight XP', () => {
  let now = 5_000;
  const runtime = createSpaceDutyMissionsRuntime({ clock: () => now });

  assert.equal(runtime.selectMissionType('escort').ok, true);
  assert.equal(runtime.acceptDuty('space_dathomir', 3).ok, true);

  const w1 = runtime.recordWaveCleared(1, 5, 1500);
  assert.equal(w1.ok, true);

  const dmg1 = runtime.recordShipDamage(60);
  assert.equal(dmg1.ok, true);
  assert.equal(dmg1.hullPct, 60);
  assert.equal(dmg1.hullCritical, false);
  assert.equal(dmg1.failed, false);

  const dmg2 = runtime.recordShipDamage(20);
  assert.equal(dmg2.ok, true);
  assert.equal(dmg2.hullPct, 20);
  assert.equal(dmg2.hullCritical, true);
  assert.equal(dmg2.failed, false);

  now = 19_000;
  const fatal = runtime.recordShipDamage(0);
  assert.equal(fatal.ok, true);
  assert.equal(fatal.failed, true);
  assert.equal(fatal.forfeitedCredits, w1.waveCredits);
  assert.equal(fatal.retainedXp, Math.round(w1.waveXp * SPACE_DUTY_LIMITS.failureXpRetentionRatio));

  const snap = runtime.getSnapshot();
  assert.equal(snap.status, 'failed');
  assert.equal(snap.totals.failureCount, 1);
  assert.equal(snap.totals.abortCount, 0);
  assert.equal(snap.totals.bankedCredits, 0);
  assert.equal(snap.totals.forfeitedCredits, w1.waveCredits);
  assert.equal(snap.totals.bankedXp, fatal.retainedXp);
  assert.equal(snap.payoutHistory[0].outcome, 'failed');
  assert.equal(snap.payoutHistory[0].creditsEarned, 0);
  assert.equal(snap.payoutHistory[0].forfeitedCredits, w1.waveCredits);
  assert.equal(snap.activeDuty.lowestHullPct, 0);
  assert.equal(snap.activeDuty.streak, 0);

  // Damage after failure rejected.
  assert.equal(runtime.recordShipDamage(10).ok, false);
});

test('SWG_HYPERSPACE_ZONES integration and wire packet decoding via SpaceFlightTracker', () => {
  let now = 1000;
  const runtime = createSpaceDutyMissionsRuntime({
    clock: () => now,
    initialPackets: [makeHyperspacePacket(77n)],
  });

  const initialSnap = runtime.getSnapshot();
  assert.deepEqual(initialSnap.zones, [...SWG_HYPERSPACE_ZONES]);
  assert.equal(initialSnap.wireIntegration.trackerStats.applied, 1);
  assert.equal(initialSnap.wireIntegration.opcodes.HyperspaceMessage, SPACE_MESSAGE_OPCODES.HyperspaceMessage);
  assert.equal(initialSnap.wireIntegration.owners.HyperspaceMessage, 'space-messages');

  for (const zone of SWG_HYPERSPACE_ZONES) {
    assert.equal(runtime.acceptDuty(zone, 1).ok, true, `Expected zone accepted: ${zone}`);
    assert.equal(runtime.abortDuty().ok, true);
  }

  assert.equal(runtime.acceptDuty('space_unknown_sector', 1).ok, false);
  assert.equal(runtime.acceptDuty('tatooine', 1).ok, false);
});

test('prototype-key guards, non-finite guards, bounded history cap, and deep-frozen snapshots', () => {
  let now = 2000;
  const runtime = createSpaceDutyMissionsRuntime({ clock: () => now, maxHistory: 3 });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'toString', '../escape', 'bad key']) {
    assert.equal(runtime.selectMissionType(badKey).ok, false);
    assert.equal(runtime.acceptDuty(badKey, 1).ok, false);
    assert.equal(computeDutyEscalation(badKey, 1, 1), null);
  }

  // Non-finite tier / wave / kills / credits / hull / tick guards.
  for (const badNum of [NaN, Infinity, -Infinity, '2', null, undefined]) {
    assert.equal(runtime.acceptDuty('space_tatooine', badNum).ok, false);
    assert.equal(runtime.tick(badNum).ok, false);
  }
  assert.equal(runtime.acceptDuty('space_tatooine', 0).ok, false);
  assert.equal(runtime.acceptDuty('space_tatooine', 6).ok, false);
  assert.equal(runtime.acceptDuty('space_tatooine', 2.5).ok, false);

  assert.equal(runtime.acceptDuty('space_tatooine', 1).ok, true);
  for (const badNum of [NaN, Infinity, -Infinity, -1, '3']) {
    assert.equal(runtime.recordWaveCleared(badNum, 1, 100).ok, false);
    assert.equal(runtime.recordWaveCleared(1, badNum, 100).ok, false);
    assert.equal(runtime.recordWaveCleared(1, 1, badNum).ok, false);
    assert.equal(runtime.recordShipDamage(badNum).ok, false);
  }

  assert.equal(runtime.recordShipDamage(101).ok, false);

  // Deep immutability check.
  const snap = runtime.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.activeDuty), true);
  assert.equal(Object.isFrozen(snap.totals), true);
  assert.equal(Object.isFrozen(snap.zones), true);
  assert.equal(Object.isFrozen(snap.wireIntegration), true);
  assert.equal(Object.isFrozen(snap.wireIntegration.opcodes), true);
  assert.throws(() => {
    snap.totals.bankedCredits = 999999;
  }, TypeError);
  assert.throws(() => {
    snap.zones.push('space_hacked');
  }, TypeError);

  // Bounded history cap = 3.
  runtime.abortDuty();
  for (let i = 0; i < 5; i += 1) {
    now += 1000;
    assert.equal(runtime.acceptDuty('space_tatooine', 1).ok, true);
    assert.equal(runtime.recordWaveCleared(1, 1, 100).ok, true);
    assert.equal(runtime.abortDuty().ok, true);
  }
  assert.equal(runtime.getSnapshot().payoutHistory.length, 3);

  // Reset restores clean initial state.
  const resetSnap = runtime.reset();
  assert.equal(resetSnap.status, 'idle');
  assert.equal(resetSnap.activeDuty, null);
  assert.equal(resetSnap.payoutHistory.length, 0);
  assert.equal(resetSnap.totals.dutiesAccepted, 0);
  assert.equal(resetSnap.wireIntegration.trackerStats.applied, 0);
});

test('mock-DOM panel mount, tabbed navigation, interactions, tier gauge, XSS safety, and idempotent destroy', () => {
  let now = 50_000;
  const runtime = createSpaceDutyMissionsRuntime({ clock: () => now });
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const panel = mountSpaceDutyMissionsPanel(container, runtime, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'space-duty-missions');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'space-duty-missions');

  const tabs = panel.el.findAll((n) => n.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Duty Terminal', 'Active Wave', 'Payout History']);

  const acceptBtn = panel.el.findFirst((n) => n.getAttribute('data-duty-control') === 'accept');
  const clearWaveBtn = panel.el.findFirst((n) => n.getAttribute('data-duty-control') === 'clear-wave');
  const abortBtn = panel.el.findFirst((n) => n.getAttribute('data-duty-control') === 'abort');
  const tierSelect = panel.el.findFirst((n) => n.getAttribute('data-duty-control') === 'tier-select');
  const zoneSelect = panel.el.findFirst((n) => n.getAttribute('data-duty-control') === 'zone-select');
  const tierGauge = panel.el.findFirst((n) => n.getAttribute('data-duty-gauge') === 'tier');

  tierSelect.value = '2';
  zoneSelect.value = 'space_endor';
  acceptBtn.dispatchEvent('click');

  assert.equal(runtime.getSnapshot().status, 'active');
  assert.equal(tierGauge.getAttribute('data-tier'), '2');
  assert.equal(tierGauge.getAttribute('data-gauge-pct'), '40%');

  // Clear waves 1, 2, 3 to escalate tier from 2 -> 3.
  now += 5000;
  clearWaveBtn.dispatchEvent('click');
  now += 5000;
  clearWaveBtn.dispatchEvent('click');
  now += 5000;
  clearWaveBtn.dispatchEvent('click');

  assert.equal(runtime.getSnapshot().activeDuty.wavesCleared, 3);
  assert.equal(runtime.getSnapshot().activeDuty.currentTier, 3);
  assert.equal(tierGauge.getAttribute('data-tier'), '3');
  assert.equal(tierGauge.getAttribute('data-gauge-pct'), '60%');

  // XSS safety check: hostile string rendered strictly via textContent, no script/img nodes.
  const xssSnap = {
    ...runtime.getSnapshot(),
    activeDuty: {
      ...runtime.getSnapshot().activeDuty,
      missionLabel: '<script>alert(1)</script>',
      zoneId: '<img src=x onerror=alert(2)>',
    },
  };
  panel.update(xssSnap);
  const summaryEl = panel.el.findFirst((n) => n.getAttribute('data-duty-field') === 'active-summary');
  assert.match(summaryEl.textContent, /<script>alert\(1\)<\/script>/);
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Switch to Payout History via Abort.
  abortBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().status, 'aborted');
  const historyPanel = panel.el.findFirst((n) => n.getAttribute('data-duty-panel') === 'history');
  assert.equal(historyPanel.hidden, false);

  // Idempotent destroy removes listeners & element.
  assert.ok(panel.el.totalListenerCount() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.totalListenerCount(), 0);
  assert.equal(container.children.length, 0);
  // Updating after destroy is a safe no-op.
  panel.update(runtime.getSnapshot());
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths, zero forbidden brand terms', () => {
  const libPath = join(REPO_ROOT, 'lib/parity/live-space-duty-missions.js');
  const uiPath = join(REPO_ROOT, 'public/parity-space-duty-missions.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-space-duty-missions.test.js');

  const libSrc = readFileSync(libPath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*(?:=|\()|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI panel must not use unsafe DOM/eval sinks');

  const nodeDepRe = /(?:from\s+['"]node:|import\s*\(\s*['"]node:|\bBuffer\b)/;
  assert.equal(nodeDepRe.test(libSrc), false, 'Runtime module must have zero node:* imports and zero Buffer');
  assert.equal(nodeDepRe.test(uiSrc), false, 'UI panel must have zero node:* imports and zero Buffer');
  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'Runtime module must pass scanNodeOnlyUsage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'UI panel must pass scanNodeOnlyUsage');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const mathRandomRe = new RegExp(`\\b${'Math.' + 'random'}\\s*\\(`);
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} contains hardcoded host path`);
    assert.equal(mathRandomRe.test(src), false, `${label} uses non-deterministic RNG`);
  }

  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  for (const [label, src] of [['lib', libSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(forbiddenWordRe.test(src), false, `${label} contains forbidden brand term`);
  }
});

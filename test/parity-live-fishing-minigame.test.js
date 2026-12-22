import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FISHING_ACTIONS,
  FISHING_BAITS,
  FISHING_LIMITS,
  FISHING_PLANETS,
  FISHING_RODS,
  FISHING_SPECIES_TABLE,
  FISHING_STATES,
  createFishingMinigameRuntime,
} from '../lib/parity/live-fishing-minigame.js';
import { mountFishingMinigamePanel } from '../public/parity-fishing-minigame.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockClock(start = 1000) {
  let now = start;
  return {
    now: () => now,
    advance(ms) {
      now += ms;
      return now;
    },
    set(ms) {
      now = ms;
      return now;
    },
  };
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object/array in snapshot to be frozen');
  for (const key of Reflect.ownKeys(value)) {
    assertDeepFrozen(value[key], seen);
  }
}

function makeMockDocument() {
  class MockNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.placeholder = '';
      this.hidden = false;
      this.disabled = false;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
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
    addEventListener(event, fn) {
      let list = this.listeners.get(event);
      if (!list) {
        list = [];
        this.listeners.set(event, list);
      }
      list.push(fn);
    }
    removeEventListener(event, fn) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatch(event) {
      const list = this.listeners.get(event);
      if (!list) return;
      for (const fn of [...list]) fn({ type: event, target: this });
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
    findOne(pred) {
      return this.findAll(pred)[0] ?? null;
    }
    totalListenerCount() {
      let count = 0;
      for (const list of this.listeners.values()) count += list.length;
      for (const c of this.children) count += c.totalListenerCount();
      return count;
    }
  }

  const doc = {
    createElement: (tag) => new MockNode(tag),
  };
  return { doc, MockNode };
}

test('full deterministic SWG fishing FSM flow: idle -> waiting -> nibble -> bite -> caught', () => {
  const clock = makeMockClock(5000);
  const rt = createFishingMinigameRuntime({ seed: 1337, nowMs: clock.now });

  let snap = rt.getSnapshot();
  assert.equal(snap.state, 'idle');
  assert.equal(snap.tension, 0);
  assert.equal(snap.parityMeta.hasSuiCreatePage, true);
  assert.equal(snap.sui.pageName, 'Script.fishing');
  assert.equal(snap.sui.withinRange, true);
  assert.deepEqual(FISHING_STATES, ['idle', 'waiting', 'nibble', 'bite', 'snagged', 'caught', 'lost']);
  assert.deepEqual(FISHING_ACTIONS, ['tug_up', 'tug_left', 'tug_right', 'small_reel', 'stop']);
  assert.ok(FISHING_PLANETS.includes('naboo'));
  assert.ok(FISHING_SPECIES_TABLE.length >= 15);
  assert.ok(FISHING_RODS.length >= 4);
  assert.ok(FISHING_BAITS.length >= 5);

  snap = rt.equipRod('composite_rod');
  assert.equal(snap.rod.id, 'composite_rod');
  snap = rt.setBait('firefly');
  assert.equal(snap.bait.id, 'firefly');

  snap = rt.castLine('naboo', 820);
  assert.equal(snap.state, 'waiting');
  assert.equal(snap.castCount, 1);
  assert.equal(snap.planet, 'naboo');
  assert.equal(snap.waterQuality, 820);

  // Advance to nibble via deterministic tick
  clock.advance(snap.waitDurationMs + 10);
  snap = rt.tick(clock.now());
  assert.equal(snap.state, 'nibble');
  assert.ok(snap.expectedAction);

  // Set hook with matching tug action
  snap = rt.performAction(snap.expectedAction);
  assert.equal(snap.state, 'bite');
  assert.ok(snap.activeWeightClass);

  // Fight and land fish with matching actions
  let guard = 0;
  while (snap.state === 'bite' && guard < 20) {
    clock.advance(250);
    rt.tick(clock.now());
    snap = rt.getSnapshot();
    if (snap.state !== 'bite') break;
    snap = rt.performAction(snap.expectedAction);
    guard += 1;
  }

  assert.equal(snap.state, 'caught');
  assert.ok(snap.lastCatch);
  assert.equal(snap.lastCatch.planet, 'naboo');
  assert.equal(snap.lastCatch.isNewSpecies, true);
  assert.equal(snap.lastCatch.isNewLengthRecord, true);
  assert.equal(snap.lastCatch.isNewWeightRecord, true);
  assert.equal(snap.stats.totalCaught, 1);
  assert.equal(snap.stats.uniqueSpeciesCount, 1);
  assert.ok(snap.stats.completionPct > 0);
  assert.equal(snap.trophyRecords.longest.speciesId, snap.lastCatch.speciesId);
  assert.equal(snap.trophyRecords.heaviest.speciesId, snap.lastCatch.speciesId);
  assert.equal(snap.trophyRecords.bySpecies.length, 1);
  assertDeepFrozen(snap);
});

test('identical seeds and clocks produce identical deterministic snapshots', () => {
  function runScenario() {
    const c = makeMockClock(10_000);
    const r = createFishingMinigameRuntime({ seed: 424242, nowMs: c.now });
    r.equipRod('fiberglass_rod');
    r.setBait('worm');
    let s = r.castLine('corellia', 600);
    c.advance(s.waitDurationMs);
    s = r.tick(c.now());
    s = r.performAction(s.expectedAction);
    while (s.state === 'bite') {
      s = r.performAction(s.expectedAction);
    }
    return s;
  }

  const a = runScenario();
  const b = runScenario();
  assert.deepEqual(a, b);
});

test('line break, timeout, snag, and stopFishing outcomes behave properly', () => {
  const clock = makeMockClock(2000);
  const rt = createFishingMinigameRuntime({ seed: 77, nowMs: clock.now });

  // Line break via excessive wrong tugs/reels
  let snap = rt.castLine('tatooine', 200);
  clock.advance(snap.waitDurationMs);
  snap = rt.tick(clock.now());
  assert.equal(snap.state, 'nibble');
  snap = rt.performAction('small_reel');
  assert.equal(snap.state, 'bite');

  let safety = 0;
  let sawSnag = false;
  while (snap.state !== 'lost' && safety < 20) {
    const wrongAction = snap.expectedAction === 'tug_up' ? 'tug_left' : 'tug_up';
    snap = rt.performAction(wrongAction);
    if (snap.state === 'snagged') {
      sawSnag = true;
      break;
    }
    safety += 1;
  }
  if (sawSnag) {
    assert.ok(snap.stats.snagsEncountered >= 1);
    // Repeated wrong tug breaks snagged line
    while (snap.state === 'snagged') {
      const wrongAction = snap.expectedAction === 'tug_up' ? 'tug_left' : 'tug_up';
      snap = rt.performAction(wrongAction);
    }
    assert.equal(snap.state, 'lost');
    assert.equal(snap.lossReason, 'snag_break');
  } else {
    assert.equal(snap.state, 'lost');
    assert.equal(snap.lossReason, 'line_break');
  }
  assert.equal(snap.stats.lineBreaks, 1);
  assert.equal(snap.stats.totalLost, 1);

  // Nibble timeout -> lost
  snap = rt.castLine('rori', 300);
  clock.advance(snap.waitDurationMs);
  snap = rt.tick(clock.now());
  assert.equal(snap.state, 'nibble');
  clock.advance(FISHING_LIMITS.nibbleWindowMs + 1);
  snap = rt.tick(clock.now());
  assert.equal(snap.state, 'lost');
  assert.equal(snap.lossReason, 'bait_lost');

  // Stop fishing from waiting returns to idle
  snap = rt.castLine('endor', 500);
  assert.equal(snap.state, 'waiting');
  assert.throws(() => rt.castLine('endor', 500), /already cast/i);
  snap = rt.stopFishing();
  assert.equal(snap.state, 'idle');
  assert.equal(snap.tension, 0);
  assert.equal(snap.reelProgress, 0);
});

test('trophy records track best length, weight, score, and collection across multiple catches', () => {
  const clock = makeMockClock(100);
  const rt = createFishingMinigameRuntime({ seed: 9001, nowMs: clock.now });
  rt.equipRod('master_angler_rod');
  rt.setBait('minnow_lure');

  const planets = ['naboo', 'corellia', 'yavin4', 'naboo', 'corellia'];
  for (const p of planets) {
    let s = rt.castLine(p, 950);
    clock.advance(s.waitDurationMs);
    s = rTickUntilCaught(rt, clock);
    assert.equal(s.state, 'caught');
  }

  const finalSnap = rt.getSnapshot();
  assert.equal(finalSnap.stats.totalCaught, 5);
  assert.ok(finalSnap.trophyRecords.longest !== null);
  assert.ok(finalSnap.trophyRecords.heaviest !== null);
  assert.ok(finalSnap.trophyRecords.highestScore !== null);

  const sumCatchCounts = finalSnap.trophyRecords.bySpecies.reduce((acc, item) => acc + item.catchCount, 0);
  assert.equal(sumCatchCounts, 5);
  assert.equal(finalSnap.collection.uniqueSpeciesCount, finalSnap.trophyRecords.bySpecies.length);
  assert.equal(finalSnap.collection.caughtIds.length, finalSnap.trophyRecords.bySpecies.length);
  assertDeepFrozen(finalSnap);
});

function rTickUntilCaught(rt, clock) {
  let s = rt.tick(clock.now());
  if (s.state === 'nibble') {
    s = rt.performAction(s.expectedAction);
  }
  let guard = 0;
  while (s.state === 'bite' && guard < 20) {
    s = rt.performAction(s.expectedAction);
    guard += 1;
  }
  return s;
}

test('prototype-key guards, non-finite guards, bounded caps, and snapshot immutability', () => {
  assert.throws(() => createFishingMinigameRuntime({ seed: Number.NaN }), RangeError);
  assert.throws(() => createFishingMinigameRuntime({ seed: Number.POSITIVE_INFINITY }), RangeError);
  assert.throws(() => createFishingMinigameRuntime({ nowMs: Number.NEGATIVE_INFINITY }), RangeError);

  const rt = createFishingMinigameRuntime({ seed: 1, nowMs: 0, maxHistoryEntries: 5, maxSubscribers: 2 });

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.throws(() => rt.equipRod(badKey), RangeError);
    assert.throws(() => rt.setBait(badKey), RangeError);
    assert.throws(() => rt.castLine(badKey, 500), RangeError);
    assert.throws(() => rt.performAction(badKey), RangeError);
    assert.throws(() => rt.equipRod({ id: badKey, label: 'Bad' }), RangeError);
    assert.throws(() => rt.setBait({ id: badKey, label: 'Bad' }), RangeError);
  }

  for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '100']) {
    assert.throws(() => rt.tick(badNum), RangeError);
    assert.throws(() => rt.getSnapshot(badNum), RangeError);
    assert.throws(() => rt.castLine('naboo', badNum), RangeError);
    assert.throws(() => rt.equipRod({ id: 'custom_r', quality: badNum }), RangeError);
    assert.throws(() => rt.setBait({ id: 'custom_b', quality: badNum }), RangeError);
  }

  // History bounded cap
  for (let i = 0; i < 12; i += 1) {
    rt.equipRod(i % 2 === 0 ? 'basic_pole' : 'fiberglass_rod');
  }
  assert.ok(rt.getSnapshot().history.length <= 5);

  // Subscriber cap
  const unsub1 = rt.subscribe(() => {});
  const unsub2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  unsub1();
  unsub1(); // idempotent unsubscribe
  const unsub3 = rt.subscribe(() => {});
  unsub2();
  unsub3();

  // Deep-frozen snapshot refuses mutation
  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.throws(() => {
    snap.state = 'caught';
  }, TypeError);
  assert.throws(() => {
    snap.stats.totalCaught = 999;
  }, TypeError);
});

test('mock-DOM mount, tabbed UI, tension gauge, button interactions, XSS safety, and idempotent destroy', () => {
  const clock = makeMockClock(1000);
  const rt = createFishingMinigameRuntime({ seed: 2026, nowMs: clock.now });
  const { doc } = makeMockDocument();
  const container = doc.createElement('div');

  const handle = mountFishingMinigamePanel(container, rt, { document: doc });
  assert.equal(handle.el.dataset.parityFeature, 'fishing-minigame');
  assert.equal(container.children.length, 1);

  // Tabs exist
  const spotTab = handle.el.findOne((n) => n.dataset?.tab === 'spot');
  const trophiesTab = handle.el.findOne((n) => n.dataset?.tab === 'trophies');
  const tackleTab = handle.el.findOne((n) => n.dataset?.tab === 'tackle');
  assert.ok(spotTab && trophiesTab && tackleTab);

  // Switch tabs
  trophiesTab.dispatch('click');
  assert.equal(handle.el.findOne((n) => n.dataset?.panel === 'trophies').hidden, false);
  assert.equal(handle.el.findOne((n) => n.dataset?.panel === 'spot').hidden, true);
  tackleTab.dispatch('click');
  assert.equal(handle.el.findOne((n) => n.dataset?.panel === 'tackle').hidden, false);
  spotTab.dispatch('click');
  assert.equal(handle.el.findOne((n) => n.dataset?.panel === 'spot').hidden, false);

  // XSS-safe label rendering via textContent (no IMG/SCRIPT elements created)
  const xssPayload = '<img src=x onerror=alert(1)>';
  rt.equipRod({ id: 'xss_test_rod', label: xssPayload, quality: 500 });
  const equippedRodEl = handle.el.findOne((n) => n.dataset?.role === 'equipped-rod');
  assert.ok(equippedRodEl.textContent.includes(xssPayload));
  assert.equal(handle.el.findAll((n) => n.tagName === 'IMG' || n.tagName === 'SCRIPT').length, 0);

  // Cast via button
  const planetInput = handle.el.findOne((n) => n.dataset?.field === 'planet');
  const qualityInput = handle.el.findOne((n) => n.dataset?.field === 'waterQuality');
  planetInput.value = 'naboo';
  qualityInput.value = '750';
  handle.el.findOne((n) => n.dataset?.action === 'cast').dispatch('click');
  assert.equal(rt.getSnapshot().state, 'waiting');

  const tensionBar = handle.el.findOne((n) => n.dataset?.role === 'tension-bar');
  assert.equal(tensionBar.getAttribute('aria-valuenow'), '10');

  // Tick to nibble, click matching action button
  clock.advance(rt.getSnapshot().waitDurationMs);
  rt.tick(clock.now());
  const nibbleSnap = rt.getSnapshot();
  assert.equal(nibbleSnap.state, 'nibble');
  handle.el.findOne((n) => n.dataset?.action === nibbleSnap.expectedAction).dispatch('click');
  assert.equal(rt.getSnapshot().state, 'bite');

  // Click Stop button
  handle.el.findOne((n) => n.dataset?.action === 'stop').dispatch('click');
  assert.equal(rt.getSnapshot().state, 'idle');

  // Idempotent destroy removes element and clears all listeners
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(handle.el.totalListenerCount(), 0);
});

test('static hygiene, zero unsafe sinks, and zero Node-only deps check', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /\bMath\.random\s*\(/,
    /\bfrom\s+['"]node:/,
    /\bBuffer\b/,
  ];
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenWordRe = new RegExp('leg' + 'ends', 'i');

  for (const rel of [
    'public/parity-fishing-minigame.js',
    'lib/parity/live-fishing-minigame.js',
    'test/parity-live-fishing-minigame.test.js',
  ]) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    if (rel !== 'test/parity-live-fishing-minigame.test.js') {
      for (const re of forbiddenSinks) {
        assert.equal(re.test(src), false, `${rel} matched forbidden pattern ${re}`);
      }
    }
    assert.equal(hostPathRe.test(src), false, `${rel} contains host path`);
    assert.equal(forbiddenWordRe.test(src), false, `${rel} contains forbidden brand term`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_MISC_OPCODES,
  encodeStomachRequestMessage,
} from '../lib/parity/client-misc-messages.js';
import {
  CHEF_FOOD_CATEGORIES,
  CHEF_RECIPES,
  CHEF_STOMACH_LIMITS,
  calculateRecipeStats,
  createChefBuffStomachRuntime,
  encodeStomachRequestPacket,
} from '../lib/parity/live-chef-buff-stomach.js';
import { mountChefBuffStomachPanel } from '../public/parity-chef-buff-stomach.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function assertDeepFrozen(value, path = 'root', seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected frozen object at ${path}`);
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`, seen);
  }
}

function asOffsetView(bytes, pad = 7) {
  const backing = new Uint8Array(bytes.byteLength + pad + 5);
  backing.fill(0xaa);
  backing.set(bytes, pad);
  return backing.subarray(pad, pad + bytes.byteLength);
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.placeholder = '';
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
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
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
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(type) {
      const set = this._listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn({ type, target: this });
    }
    queryByData(key, value, out = []) {
      if (this.dataset && this.dataset[key] === String(value)) out.push(this);
      for (const c of this.children) c.queryByData(key, value, out);
      return out;
    }
    collectText() {
      const parts = [];
      if (this.textContent) parts.push(this.textContent);
      for (const c of this.children) parts.push(c.collectText());
      return parts.join(' ');
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  const container = new MockElement('div');
  container.ownerDocument = doc;
  return { doc, container, MockElement };
}

test('initial state is empty, deterministic, and deeply frozen', () => {
  const rt = createChefBuffStomachRuntime({ initialNowMs: 1_000 });
  assert.equal(Object.isFrozen(rt), true);
  assert.deepEqual(
    Object.keys(rt).sort(),
    [
      'applyMessage',
      'applyPacket',
      'consumeDrink',
      'consumeFood',
      'getSnapshot',
      'reset',
      'setFilter',
      'setStomach',
      'subscribe',
      'tick',
    ],
  );

  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.nowMs, 1_000);
  assert.equal(snap.stomach.food, 0);
  assert.equal(snap.stomach.drink, 0);
  assert.equal(snap.stomach.foodMax, 100);
  assert.equal(snap.stomach.drinkMax, 100);
  assert.equal(snap.counts.activeBuffs, 0);
  assert.equal(snap.counts.recipes, CHEF_RECIPES.length);
  assert.equal(snap.counts.filteredRecipes, CHEF_RECIPES.length);
  assert.equal(CHEF_FOOD_CATEGORIES.includes('dessert'), true);
});

test('stomach fill, capacity enforcement, independent decay, and backwards-clock guard', () => {
  let now = 0;
  const rt = createChefBuffStomachRuntime({
    clock: () => now,
    foodDecayPerMinute: 2.0,
    drinkDecayPerMinute: 4.0,
  });

  const eat1 = rt.consumeFood('pikatta_pie'); // filling 30
  assert.equal(eat1.ok, true);
  assert.equal(eat1.stomach.food, 30);
  assert.equal(eat1.stomach.drink, 0);

  const drink1 = rt.consumeDrink('vasarian_brandy'); // filling 20
  assert.equal(drink1.ok, true);
  assert.equal(drink1.stomach.food, 30);
  assert.equal(drink1.stomach.drink, 20);

  // Fill food to 90 and verify overflow rejection.
  assert.equal(rt.setStomach(90, undefined).ok, true);
  const overflow = rt.consumeFood('synthsteak'); // filling 35 > 10 available
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, 'stomach_full');
  assert.equal(overflow.available, 10);
  assert.equal(rt.getSnapshot().stomach.food, 90);

  // Wrong slot rejection.
  assert.equal(rt.consumeFood('vasarian_brandy').code, 'wrong_slot');
  assert.equal(rt.consumeDrink('pikatta_pie').code, 'wrong_slot');

  // Pure projection with getSnapshot(futureMs) does not mutate internal state.
  const projected = rt.getSnapshot(now + 120_000); // +2 minutes
  assert.equal(projected.stomach.food, 86); // 90 - 2 * 2
  assert.equal(projected.stomach.drink, 12); // 20 - 2 * 4
  assert.equal(rt.getSnapshot().stomach.food, 90);

  // tick advances and decays statefully.
  now = 120_000;
  const afterTick = rt.tick(now);
  assert.equal(afterTick.stomach.food, 86);
  assert.equal(afterTick.stomach.drink, 12);

  // Backwards clock is ignored safely.
  const backwards = rt.tick(10_000);
  assert.equal(backwards.nowMs, 120_000);
  assert.equal(backwards.stomach.food, 86);

  // Full decay clamps at 0.
  now = 60_000_000;
  const empty = rt.tick(now);
  assert.equal(empty.stomach.food, 0);
  assert.equal(empty.stomach.drink, 0);
});

test('buff stacking, mutual exclusion, conflictsWith, duration countdowns, and blinking', () => {
  const rt = createChefBuffStomachRuntime({ initialNowMs: 0 });

  // Food & drink stack together and sum activeTotals.
  const f1 = rt.consumeFood('pikatta_pie'); // dodge +45, block_value +20, 3600s
  assert.equal(f1.ok, true);
  const d1 = rt.consumeDrink('bespin_port'); // dodge +25, agility +60, 3600s
  assert.equal(d1.ok, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.counts.activeFoodBuffs, 1);
  assert.equal(snap.counts.activeDrinkBuffs, 1);
  assert.equal(snap.activeTotals.dodge, 70);
  assert.equal(snap.activeTotals.block_value, 20);
  assert.equal(snap.activeTotals.agility, 60);

  // conflictsWith: breath_of_heaven excludes food_dodge (pikatta_pie).
  const blocked = rt.consumeFood({
    id: 'breath_of_heaven',
    replaceExisting: false,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'buff_conflict');
  assert.deepEqual(blocked.conflicts, ['pikatta_pie']);

  const replaced = rt.consumeFood('breath_of_heaven');
  assert.equal(replaced.ok, true);
  assert.deepEqual(replaced.replacedBuffIds, ['pikatta_pie']);

  // Same buffGroup replacement.
  const shortDrink = rt.consumeDrink({
    id: 'custom_dodge_drink_a',
    name: 'Dodge A',
    buffGroup: 'drink_dodge',
    filling: 5,
    durationMs: 20_000,
    stats: { dodge: 10 },
  });
  assert.equal(shortDrink.ok, true);
  assert.deepEqual(shortDrink.replacedBuffIds, ['bespin_port']);

  // Countdown & blinking threshold (<= 10_000 ms).
  snap = rt.tick(12_000);
  const dodgeBuff = snap.activeBuffs.find((b) => b.id === 'custom_dodge_drink_a');
  assert.ok(dodgeBuff);
  assert.equal(dodgeBuff.remainingMs, 8_000);
  assert.equal(dodgeBuff.blinking, true);
  assert.equal(snap.buffDisplay.buffs.some((b) => b.id === 'custom_dodge_drink_a' && b.blinking), true);

  // Expiration removes buff and updates totals.
  snap = rt.tick(20_000);
  assert.equal(snap.activeBuffs.some((b) => b.id === 'custom_dodge_drink_a'), false);
  assert.equal(snap.activeTotals.dodge, undefined);
  assert.equal(snap.history.some((e) => e.type === 'buff_expired' && e.id === 'custom_dodge_drink_a'), true);
});

test('recipe stats scaling from ingredient quality and filter matching', () => {
  const pie = CHEF_RECIPES.find((r) => r.id === 'pikatta_pie');
  assert.ok(pie);
  const lowStats = calculateRecipeStats(pie, { oq: 200, fl: 200, pe: 200 });
  const highStats = calculateRecipeStats(pie, { oq: 1000, fl: 1000, pe: 1000 });
  assert.equal(lowStats.ok, true);
  assert.equal(highStats.ok, true);
  assert.equal(lowStats.quality, 20);
  assert.equal(highStats.quality, 100);
  assert.ok(highStats.stats.dodge > lowStats.stats.dodge);
  assert.ok(highStats.durationMs > lowStats.durationMs);

  const rt = createChefBuffStomachRuntime({ initialNowMs: 0 });
  const f1 = rt.setFilter({ category: 'dessert' });
  assert.equal(f1.ok, true);
  assert.ok(f1.snapshot.filteredRecipes.length > 0);
  assert.equal(f1.snapshot.filteredRecipes.every((r) => r.category === 'dessert'), true);

  const f2 = rt.setFilter({ category: 'all', query: 'dodge' });
  assert.equal(f2.ok, true);
  assert.ok(f2.snapshot.filteredRecipes.some((r) => r.id === 'pikatta_pie'));
  assert.ok(f2.snapshot.filteredRecipes.some((r) => r.id === 'bespin_port'));

  const badCat = rt.setFilter({ category: 'not_a_category' });
  assert.equal(badCat.ok, false);
  assert.equal(badCat.code, 'invalid_filter');
});

test('StomachRequestMessage wire codec roundtrip and malformed packet guards', () => {
  const rt = createChefBuffStomachRuntime({ initialNowMs: 500 });
  rt.setStomach(25, 40);

  const ownPacket = encodeStomachRequestPacket();
  const canonicalPacket = encodeStomachRequestMessage();
  assert.equal(ownPacket instanceof Uint8Array, true);
  assert.deepEqual(Array.from(ownPacket), Array.from(canonicalPacket));
  assert.equal(ownPacket.byteLength, 6);

  // Offset Uint8Array view check.
  const res = rt.applyPacket(asOffsetView(ownPacket));
  assert.equal(res.ok, true);
  assert.equal(res.type, 'StomachRequestMessage');
  assert.equal(res.requestCount, 1);
  assert.equal(res.stomach.food, 25);
  assert.equal(res.stomach.drink, 40);
  assert.equal(rt.getSnapshot().counts.stomachRequests, 1);

  // Direct message call.
  const res2 = rt.applyMessage({ type: 'StomachRequestMessage' });
  assert.equal(res2.ok, true);
  assert.equal(res2.requestCount, 2);

  // Invalid / truncated / oversized / wrong-memberCount packets fail closed.
  assert.equal(rt.applyPacket(null).code, 'invalid_packet');
  assert.equal(rt.applyPacket(new Uint8Array(3)).code, 'protocol_error');
  assert.equal(rt.applyPacket(new Uint8Array(CHEF_STOMACH_LIMITS.maxPacketBytes + 1)).code, 'invalid_packet');

  const badFraming = new Uint8Array(8);
  const dv = new DataView(badFraming.buffer);
  dv.setUint16(0, 1, true);
  dv.setUint32(2, CLIENT_MISC_OPCODES.StomachRequestMessage, true);
  assert.equal(rt.applyPacket(badFraming).code, 'protocol_error');

  const unknownOp = new Uint8Array(6);
  const dv2 = new DataView(unknownOp.buffer);
  dv2.setUint16(0, 1, true);
  dv2.setUint32(2, 0xdeadbeef, true);
  assert.equal(rt.applyPacket(unknownOp).code, 'unsupported_opcode');
});

test('prototype-key, non-finite, bounded cap, subscriber isolation, and reset guards', () => {
  const rt = createChefBuffStomachRuntime({
    initialNowMs: 0,
    maxActiveBuffs: 2,
    maxHistory: 3,
    maxSubscribers: 2,
  });

  // Prototype-key guards.
  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.consumeFood(badKey).code, 'invalid_key');
    assert.equal(rt.consumeFood({ id: 'safe_a', buffGroup: badKey, filling: 1, durationMs: 1000 }).code, 'invalid_key');
    assert.equal(rt.consumeFood({ id: 'safe_b', conflictsWith: [badKey], filling: 1, durationMs: 1000 }).code, 'invalid_key');
    const evilStats = JSON.parse(`{"${badKey}": 5}`);
    assert.equal(rt.consumeFood({ id: 'safe_c', filling: 1, durationMs: 1000, stats: evilStats }).code, 'invalid_key');
    const evilMsg = JSON.parse(`{"type": "StomachUpdate", "${badKey}": 1}`);
    assert.equal(rt.applyMessage(evilMsg).code, 'invalid_message');
  }

  // Non-finite guards.
  for (const badNum of [NaN, Infinity, -Infinity, '50']) {
    assert.equal(rt.setStomach(badNum, undefined).code, 'invalid_value');
    assert.equal(rt.setStomach(undefined, badNum).code, 'invalid_value');
    assert.equal(rt.consumeFood({ id: 'nf_1', filling: badNum, durationMs: 1000 }).code, 'invalid_value');
    assert.equal(rt.consumeFood({ id: 'nf_2', filling: 1, durationMs: badNum }).code, 'invalid_value');
    assert.equal(rt.consumeFood({ id: 'nf_3', filling: 1, durationMs: 1000, stats: { dodge: badNum } }).code, 'invalid_value');
  }

  // Subscriber isolation + cap.
  let seenCount = 0;
  const unsub1 = rt.subscribe(() => { throw new Error('boom'); });
  const unsub2 = rt.subscribe(() => { seenCount += 1; });
  const unsub3 = rt.subscribe(() => { seenCount += 100; }); // dropped due to maxSubscribers=2

  // Bounded maxActiveBuffs=2 & maxHistory=3.
  assert.equal(rt.consumeFood({ id: 'b1', filling: 1, durationMs: 10_000 }).ok, true);
  assert.equal(rt.consumeFood({ id: 'b2', filling: 1, durationMs: 20_000 }).ok, true);
  assert.equal(rt.consumeFood({ id: 'b3', filling: 1, durationMs: 30_000 }).ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.counts.activeBuffs, 2);
  assert.equal(snap.activeBuffs.some((b) => b.id === 'b1'), false);
  assert.equal(snap.history.length, 3);
  assert.equal(seenCount, 3);

  unsub1();
  unsub2();
  unsub2(); // idempotent
  unsub3();

  // Reset restores initial state cleanly and resets clock.
  rt.tick(50_000);
  const resetSnap = rt.reset();
  assert.equal(resetSnap.nowMs, 0);
  assert.equal(resetSnap.stomach.food, 0);
  assert.equal(resetSnap.counts.activeBuffs, 0);
  assert.equal(resetSnap.history.length, 0);
  assert.equal(rt.consumeFood('pikatta_pie').ok, true);
});

test('mock-DOM panel mounts, switches tabs, consumes, filters, escapes XSS, and destroys idempotently', () => {
  const { container } = createMockDom();
  const xssPayload = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const rt = createChefBuffStomachRuntime({
    initialNowMs: 0,
    recipes: [
      {
        id: 'xss_pie',
        name: xssPayload,
        kind: 'food',
        category: 'food',
        buffGroup: 'food_xss',
        filling: 10,
        durationMs: 60_000,
        stats: { dodge: 5 },
        description: xssPayload,
      },
    ],
  });

  const panel = mountChefBuffStomachPanel(container, rt);
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'chef-buff-stomach');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'chef-buff-stomach');
  assert.equal(container.children.length, 1);

  // Tab switching.
  const tabs = panel.el.queryByData('role', 'tab');
  assert.equal(tabs.length, 3);
  const menuTab = panel.el.queryByData('tabId', 'menu')[0];
  menuTab.dispatchEvent('click');
  assert.equal(menuTab.getAttribute('aria-selected'), 'true');
  assert.equal(panel.el.queryByData('panel', 'menu')[0].hidden, false);
  assert.equal(panel.el.queryByData('panel', 'stomach')[0].hidden, true);

  // XSS rendered strictly as literal textContent.
  assert.equal(panel.el.collectText().includes(xssPayload), true);

  // Filter menu.
  const queryInputs = panel.el.queryByData('role', 'filter-query');
  queryInputs[0].value = 'pikatta';
  queryInputs[0].dispatchEvent('input');
  assert.equal(rt.getSnapshot().counts.filteredRecipes, 1);
  assert.equal(panel.el.queryByData('role', 'menu-item').length, 1);

  // Consume via button click.
  const consumeBtn = panel.el.queryByData('role', 'consume-btn')[0];
  consumeBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().stomach.food, 30);
  assert.equal(panel.el.queryByData('role', 'food-label')[0].textContent, 'Food: 30 / 100 (30%)');
  assert.equal(panel.el.queryByData('role', 'food-bar-fill')[0].style.width, '30%');

  // Request stomach via button click.
  const reqBtn = panel.el.queryByData('role', 'stomach-request-btn')[0];
  reqBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().counts.stomachRequests, 1);
  assert.equal(panel.el.queryByData('role', 'stomach-request-count')[0].textContent, 'Requests: 1');

  // Switch to Recipe Book tab.
  const recipeTab = panel.el.queryByData('tabId', 'recipes')[0];
  recipeTab.dispatchEvent('click');
  assert.equal(panel.el.queryByData('panel', 'recipes')[0].hidden, false);
  assert.equal(panel.el.queryByData('role', 'recipe-item').length, 1);

  // Overflow feedback message.
  rt.setStomach(95, 0);
  consumeBtn.dispatchEvent('click');
  assert.equal(panel.el.queryByData('role', 'status-message')[0].dataset.state, 'error');

  // Idempotent destroy detaches and unsubscribes.
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  rt.setStomach(10, 10);
  assert.equal(panel.el.queryByData('role', 'food-label')[0].textContent, 'Food: 95 / 100 (95%)');
});

test('static hygiene: zero unsafe sinks, zero node deps, zero Buffer, zero forbidden terms', () => {
  const rtSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-chef-buff-stomach.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-chef-buff-stomach.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-chef-buff-stomach.test.js'), 'utf8');

  const unsafeSinks = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write\s*\(|eval\s*\(|new\s+Function\b)/;
  const nodeImportRe = /from\s+['"]node:/;
  const bufferRe = /\bBuffer\b/;
  const mathRandomRe = /\bMath\.random\s*\(/;
  const forbiddenWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(unsafeSinks.test(rtSrc), false, 'runtime contains unsafe sink');
  assert.equal(unsafeSinks.test(uiSrc), false, 'UI contains unsafe sink');
  assert.equal(nodeImportRe.test(rtSrc), false, 'runtime imports node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'UI imports node:*');
  assert.equal(bufferRe.test(rtSrc), false, 'runtime references Buffer');
  assert.equal(bufferRe.test(uiSrc), false, 'UI references Buffer');
  assert.equal(/^\s*import\s+/m.test(uiSrc), false, 'UI must have zero imports');
  assert.equal(mathRandomRe.test(rtSrc), false, 'runtime uses Math.random');
  assert.equal(mathRandomRe.test(uiSrc), false, 'UI uses Math.random');
  assert.equal(mathRandomRe.test(testSrc), false, 'test uses Math.random');
  assert.equal(forbiddenWordRe.test(rtSrc), false, 'runtime contains forbidden word');
  assert.equal(forbiddenWordRe.test(uiSrc), false, 'UI contains forbidden word');
  assert.equal(forbiddenWordRe.test(testSrc), false, 'test contains forbidden word');
  assert.equal(hostPathRe.test(rtSrc), false, 'runtime contains host path');
  assert.equal(hostPathRe.test(uiSrc), false, 'UI contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test contains host path');

  assert.match(rtSrc, /\.\/client-misc-messages\.js/);
  assert.match(rtSrc, /\.\/ui-mediators\.js/);
  assert.match(rtSrc, /\.\/index\.js/);
});

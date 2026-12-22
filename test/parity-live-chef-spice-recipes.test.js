import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  CHEF_ITEM_KINDS,
  CHEF_ROLE_PRESETS,
  CHEF_SPICE_CATALOG,
  CHEF_SPICE_LIMITS,
  CHEF_SPICE_PHASES,
  computeItemEfficiency,
  createChefSpiceRecipesRuntime,
  getChefSpiceParityWiring,
  parseChefEconomyPacket,
} from '../lib/parity/live-chef-spice-recipes.js';
import { mountChefSpiceRecipesPanel } from '../public/parity-chef-spice-recipes.js';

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

function encodeIsVendorOwnerPacket({ ownerResult = 0, result = 0, containerId = 42n, marketName = 'tatooine', maxPageSize = 50 } = {}) {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(marketName);
  const out = new Uint8Array(2 + 4 + 4 + 4 + 8 + 2 + nameBytes.length + 2);
  const dv = new DataView(out.buffer);
  let pos = 0;
  dv.setUint16(pos, 6, true); pos += 2;
  dv.setUint32(pos, opcode('IsVendorOwnerResponseMessage'), true); pos += 4;
  dv.setInt32(pos, ownerResult, true); pos += 4;
  dv.setInt32(pos, result, true); pos += 4;
  dv.setBigInt64(pos, containerId, true); pos += 8;
  dv.setUint16(pos, nameBytes.length, true); pos += 2;
  out.set(nameBytes, pos); pos += nameBytes.length;
  dv.setUint16(pos, maxPageSize, true);
  return out;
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
  return { doc, container, MockElement };
}

test('parity wiring integrates economy-messages, ui-mediators, and parity index', () => {
  const wiring = getChefSpiceParityWiring();
  assertDeepFrozen(wiring);
  assert.ok(wiring.economyMessages >= 10);
  assert.ok(wiring.auctionResultCodes >= 20);
  assert.equal(wiring.economyWireOwner, 'economy-messages');
  assert.equal(wiring.uiBuffMaxBuffs, 10);
  assert.equal(wiring.parityWireMessages, 250);
  assert.equal(wiring.parityControllerCodecs, 174);

  const pkt = encodeIsVendorOwnerPacket({ marketName: 'mos_eisley', maxPageSize: 75 });
  const parsed = parseChefEconomyPacket(pkt);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.message.type, 'IsVendorOwnerResponseMessage');
  assert.equal(parsed.message.marketName, 'mos_eisley');
  assert.equal(parsed.message.maxPageSize, 75);
  assertDeepFrozen(parsed);

  assert.equal(parseChefEconomyPacket('not-bytes').ok, false);
  assert.equal(parseChefEconomyPacket(new Uint8Array([1, 2])).ok, false);
  assert.equal(parseChefEconomyPacket(new Uint8Array(CHEF_SPICE_LIMITS.maxPacketBytes + 1)).ok, false);
});

test('runtime exports exact frozen API and catalog includes all classic SWG Source items', () => {
  const runtime = createChefSpiceRecipesRuntime();
  assert.equal(Object.isFrozen(runtime), true);
  assert.deepEqual(
    Object.keys(runtime).sort(),
    [
      'applySpice',
      'consumeItem',
      'deleteMealPlan',
      'getSnapshot',
      'removeCourse',
      'reset',
      'saveMealPlan',
      'setRolePreset',
      'setStomachLimits',
      'subscribe',
      'tick',
    ],
  );
  assert.deepEqual(CHEF_ITEM_KINDS, ['food', 'drink', 'spice']);
  assert.deepEqual(CHEF_SPICE_PHASES, ['idle', 'boost', 'downer']);

  const requiredIds = [
    'brandy',
    'vasarian_brandy',
    'pikatta_pie',
    'synthsteak',
    'vercupti',
    'air_cake',
    'bivoli_tempari',
    'bespin_port',
    'ruby_bliel',
    'muon_gold',
    'neutrinio_pixey',
    'neutron_pixey',
    'pyollian_cake',
  ];
  const ids = new Set(CHEF_SPICE_CATALOG.map((item) => item.id));
  for (const id of requiredIds) {
    assert.equal(ids.has(id), true, `Missing catalog item: ${id}`);
  }
  assertDeepFrozen(CHEF_SPICE_CATALOG);
  assertDeepFrozen(CHEF_ROLE_PRESETS);
});

test('separate food and drink stomach caps are enforced and freed on remove or expiry', () => {
  let now = 0;
  const runtime = createChefSpiceRecipesRuntime({ clock: () => now });
  assert.equal(runtime.getSnapshot().stomach.maxFood, 100);
  assert.equal(runtime.getSnapshot().stomach.maxDrink, 100);

  // Set custom lower caps
  const capped = runtime.setStomachLimits({ maxFood: 50, maxDrink: 40 });
  assert.equal(capped.ok, true);
  assert.equal(capped.maxFood, 50);
  assert.equal(capped.maxDrink, 40);

  // Consume food within cap
  const c1 = runtime.consumeItem('bivoli_tempari'); // food 30
  assert.equal(c1.ok, true);
  assert.equal(c1.foodUsed, 30);

  // Overflow food cap rejected without changing drink or food used
  const overflowFood = runtime.consumeItem('synthsteak'); // food 30 -> 60 > 50
  assert.equal(overflowFood.ok, false);
  assert.equal(overflowFood.code, 'stomach_full');
  assert.equal(runtime.getSnapshot().stomach.foodUsed, 30);

  // Drink stomach is independent
  const d1 = runtime.consumeItem('vasarian_brandy'); // drink 25
  assert.equal(d1.ok, true);
  assert.equal(runtime.getSnapshot().stomach.drinkUsed, 25);

  const overflowDrink = runtime.consumeItem('bespin_port'); // drink 25 -> 50 > 40
  assert.equal(overflowDrink.ok, false);
  assert.equal(overflowDrink.code, 'stomach_full');

  // Cannot lower cap below used fill
  const tooLow = runtime.setStomachLimits({ maxFood: 20, maxDrink: 40 });
  assert.equal(tooLow.ok, false);
  assert.equal(tooLow.code, 'limits_below_used');

  // Remove frees food stomach
  const rem = runtime.removeCourse(c1.courseId);
  assert.equal(rem.ok, true);
  assert.equal(runtime.getSnapshot().stomach.foodUsed, 0);

  // Expiry frees drink stomach via monotonic tick
  now = 40 * 60 * 1000;
  const snap = runtime.tick(now);
  assert.equal(snap.stomach.drinkUsed, 0);
  assert.equal(snap.activeCourses.length, 0);
});

test('non-stacking buff group rule rejects duplicates and allows explicit replacement', () => {
  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 0 });
  const r1 = runtime.consumeItem('brandy'); // buffGroup: mind_focus, fill 20
  assert.equal(r1.ok, true);

  // Same buffGroup rejected by default without adding stomach
  const conflict = runtime.consumeItem('vasarian_brandy'); // buffGroup: mind_focus, fill 25
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'buff_group_conflict');
  assert.equal(conflict.conflictGroup, 'mind_focus');
  assert.equal(runtime.getSnapshot().stomach.drinkUsed, 20);

  // Explicit replace swaps cleanly and updates stomach delta (20 -> 25)
  const swapped = runtime.consumeItem('vasarian_brandy', { replaceExisting: true });
  assert.equal(swapped.ok, true);
  assert.equal(swapped.replacedCourseId, r1.courseId);
  assert.equal(runtime.getSnapshot().stomach.drinkUsed, 25);
  assert.equal(runtime.getSnapshot().activeCourses.length, 1);
  assert.equal(runtime.getSnapshot().activeCourses[0].itemId, 'vasarian_brandy');

  // Food conflict check (veghash vs bivoli_tempari share health_armor)
  assert.equal(runtime.consumeItem('bivoli_tempari').ok, true);
  assert.equal(runtime.consumeItem('veghash').code, 'buff_group_conflict');
});

test('spice FSM transitions idle -> boost -> downer -> idle deterministically via tick(nowMs)', () => {
  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 1000 });
  assert.equal(runtime.getSnapshot().spice.phase, 'idle');

  const applied = runtime.applySpice('muon_gold'); // boost 10m, downer 3m
  assert.equal(applied.ok, true);
  assert.equal(applied.phase, 'boost');

  // Cannot stack another spice during boost
  const blockedBoost = runtime.applySpice('neutron_pixey');
  assert.equal(blockedBoost.ok, false);
  assert.equal(blockedBoost.code, 'spice_active');

  // Backward tick ignored monotonically
  const backSnap = runtime.tick(500);
  assert.equal(backSnap.nowMs, 1000);
  assert.equal(backSnap.spice.phase, 'boost');
  assert.equal(backSnap.totalStats.mind, 600);
  assert.equal(backSnap.buffDisplay.buffs.length, 1);
  assert.equal(backSnap.buffDisplay.debuffs.length, 0);

  // Advance halfway through boost
  const midBoost = runtime.tick(1000 + 5 * 60 * 1000);
  assert.equal(midBoost.spice.phase, 'boost');
  assert.equal(midBoost.spice.boostRemainingMs, 5 * 60 * 1000);

  // Transition to downer at boost expiry
  const downerSnap = runtime.tick(1000 + 10 * 60 * 1000);
  assert.equal(downerSnap.spice.phase, 'downer');
  assert.equal(downerSnap.spice.downerRemainingMs, 3 * 60 * 1000);
  assert.equal(downerSnap.totalStats.mind, -250);
  assert.equal(downerSnap.buffDisplay.buffs.length, 0);
  assert.equal(downerSnap.buffDisplay.debuffs.length, 1);

  // Cannot apply another spice during downer
  const blockedDowner = runtime.applySpice('neutrinio_pixey');
  assert.equal(blockedDowner.ok, false);
  assert.equal(blockedDowner.code, 'spice_downer_active');

  // Complete downer -> idle
  const idleSnap = runtime.tick(1000 + 13 * 60 * 1000);
  assert.equal(idleSnap.spice.phase, 'idle');
  assert.equal(idleSnap.spice.remainingMs, 0);
  assert.equal(idleSnap.buffDisplay.debuffs.length, 0);

  // Large jump across both boost and downer ends cleanly in idle
  assert.equal(runtime.applySpice('neutron_pixey').ok, true);
  const jumpSnap = runtime.tick(1000 + 60 * 60 * 1000);
  assert.equal(jumpSnap.spice.phase, 'idle');
  assert.equal(jumpSnap.buffDisplay.buffs.length, 0);
  assert.equal(jumpSnap.buffDisplay.debuffs.length, 0);
});

test('efficiency score calculates buff-value-per-stomach-unit accurately', () => {
  const vasarian = CHEF_SPICE_CATALOG.find((item) => item.id === 'vasarian_brandy');
  assert.equal(vasarian.buffValue, 1020);
  assert.equal(vasarian.filling, 25);
  assert.equal(vasarian.efficiency, 40.8);
  assert.equal(computeItemEfficiency(vasarian), 40.8);

  const spice = CHEF_SPICE_CATALOG.find((item) => item.id === 'muon_gold');
  assert.equal(computeItemEfficiency(spice), 0);

  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 0 });
  runtime.consumeItem('vasarian_brandy'); // val 1020, fill 25 (drink)
  runtime.consumeItem('vercupti'); // val 1320, fill 35 (food)

  const snap = runtime.getSnapshot();
  assert.equal(snap.efficiency.foodBuffValue, 1320);
  assert.equal(snap.efficiency.drinkBuffValue, 1020);
  assert.equal(snap.efficiency.mealBuffValue, 2340);
  assert.equal(snap.efficiency.totalStomachUsed, 60);
  assert.equal(snap.efficiency.overallEfficiency, 39);
  assert.equal(snap.efficiency.topRankedItems.length, 5);
  assert.ok(snap.efficiency.topRankedItems[0].efficiency >= snap.efficiency.topRankedItems[1].efficiency);
});

test('all five role presets fit stomach caps with zero buff group conflicts', () => {
  const expectedLabels = ['PvE Solo', 'Raid Tank', 'Crafter', 'Entertainer', 'PvP'];
  assert.deepEqual(CHEF_ROLE_PRESETS.map((p) => p.label), expectedLabels);

  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 0 });
  for (const preset of CHEF_ROLE_PRESETS) {
    const res = runtime.setRolePreset(preset.id);
    assert.equal(res.ok, true, `Preset ${preset.id} failed: ${res.error}`);
    const snap = runtime.getSnapshot();
    assert.equal(snap.activePresetId, preset.id);
    assert.ok(snap.stomach.foodUsed <= snap.stomach.maxFood);
    assert.ok(snap.stomach.drinkUsed <= snap.stomach.maxDrink);
    const groups = snap.activeCourses.map((c) => c.buffGroup);
    assert.equal(new Set(groups).size, groups.length, `Duplicate buff group in preset ${preset.id}`);
  }

  // Also works via label and rejects unknown preset
  assert.equal(runtime.setRolePreset('Crafter', { applySpice: true }).spiceApplied, true);
  assert.equal(runtime.getSnapshot().spice.spiceId, 'yarrock');
  assert.equal(runtime.setRolePreset('nonexistent_preset').code, 'unknown_preset');
});

test('saved meal plan CRUD enforces maxSavedPlans cap and validates inputs', () => {
  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 0, maxSavedPlans: 2 });
  runtime.setRolePreset('pve_solo');

  const badEmpty = runtime.saveMealPlan('   ');
  assert.equal(badEmpty.ok, false);
  assert.equal(badEmpty.code, 'invalid_plan_name');

  const p1 = runtime.saveMealPlan('Solo Krayt Run');
  assert.equal(p1.ok, true);
  const p2 = runtime.saveMealPlan('Geo Cave Backup');
  assert.equal(p2.ok, true);

  const p3 = runtime.saveMealPlan('Overflow Plan');
  assert.equal(p3.ok, false);
  assert.equal(p3.code, 'plan_cap_reached');
  assert.equal(runtime.getSnapshot().savedPlans.length, 2);

  const del = runtime.deleteMealPlan(p1.plan.planId);
  assert.equal(del.ok, true);
  assert.equal(runtime.getSnapshot().savedPlans.length, 1);

  const p4 = runtime.saveMealPlan('Recovered Slot');
  assert.equal(p4.ok, true);
  assert.equal(runtime.getSnapshot().savedPlans.length, 2);

  assert.equal(runtime.deleteMealPlan('missing_plan').code, 'plan_not_found');
});

test('prototype-key and non-finite guards reject hostile inputs across API', () => {
  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 0 });
  const badKeys = ['__proto__', 'constructor', 'prototype'];

  for (const key of badKeys) {
    assert.equal(runtime.consumeItem(key).ok, false);
    assert.equal(runtime.removeCourse(key).ok, false);
    assert.equal(runtime.applySpice(key).ok, false);
    assert.equal(runtime.saveMealPlan(key).ok, false);
    assert.equal(runtime.deleteMealPlan(key).ok, false);
    assert.equal(runtime.setRolePreset(key).ok, false);

    const poisonedObj = Object.defineProperty({}, key, { enumerable: true, value: 100 });
    assert.equal(runtime.setStomachLimits(poisonedObj).ok, false);
    assert.equal(runtime.saveMealPlan(poisonedObj).ok, false);
  }

  for (const badNum of [NaN, Infinity, -Infinity, -10, '100', null]) {
    assert.equal(runtime.setStomachLimits({ maxFood: badNum, maxDrink: 100 }).ok, false);
    assert.equal(runtime.setStomachLimits({ maxFood: 100, maxDrink: badNum }).ok, false);
  }

  // Non-finite tick does not corrupt clock
  const before = runtime.getSnapshot().nowMs;
  assert.equal(runtime.tick(NaN).nowMs, before);
  assert.equal(runtime.tick(Infinity).nowMs, before);
  assert.equal(runtime.tick(-Infinity).nowMs, before);
});

test('snapshots are deep-frozen, subscribe/unsubscribe works, and reset clears state', () => {
  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 0 });
  const events = [];
  const unsub = runtime.subscribe((snap) => events.push(snap));

  runtime.consumeItem('brandy');
  runtime.applySpice('muon_gold');
  runtime.saveMealPlan('Test Plan');
  assert.equal(events.length, 3);

  const snap = runtime.getSnapshot();
  assertDeepFrozen(snap);
  assert.throws(() => {
    snap.stomach.foodUsed = 999;
  }, TypeError);

  unsub();
  unsub(); // idempotent
  runtime.consumeItem('air_cake');
  assert.equal(events.length, 3);

  const resetSnap = runtime.reset();
  assert.equal(resetSnap.activeCourses.length, 0);
  assert.equal(resetSnap.spice.phase, 'idle');
  assert.equal(resetSnap.savedPlans.length, 0);
  assert.equal(resetSnap.stomach.foodUsed, 0);
  assert.equal(resetSnap.stomach.drinkUsed, 0);
});

test('panel mounts with 3 tabs, handles interactions, resists XSS via textContent, and destroys idempotently', () => {
  const { doc, container } = createMockDom();
  const runtime = createChefSpiceRecipesRuntime({ initialNowMs: 0 });
  const handle = mountChefSpiceRecipesPanel(container, runtime, { document: doc });

  assert.equal(Object.isFrozen(handle), true);
  assert.equal(handle.el.dataset.parityFeature, 'chef-spice-recipes');
  assert.equal(handle.el.getAttribute('data-parity-feature'), 'chef-spice-recipes');

  const tabs = handle.el.queryByData('role', 'tab');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Meal Planner', 'Active Buffs & Spice', 'Saved Plans'],
  );

  // Switch to Saved Plans tab and try XSS payload plan name
  tabs[2].dispatchEvent('click');
  const planInput = handle.el.queryByData('role', 'plan-name-input')[0];
  const saveBtn = handle.el.queryByData('role', 'save-plan-btn')[0];
  const xssPayload = '<img src=x onerror=alert(1)>';
  planInput.value = xssPayload;
  saveBtn.dispatchEvent('click');

  const savedCards = handle.el.queryByData('role', 'saved-plan');
  assert.equal(savedCards.length, 1);
  assert.ok(savedCards[0].collectText().includes(xssPayload));

  // Click preset button on Meal Planner tab
  tabs[0].dispatchEvent('click');
  const tankBtn = handle.el.queryByData('presetId', 'raid_tank')[0];
  tankBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().activePresetId, 'raid_tank');

  // Switch to Active Buffs & Spice tab and verify active courses show up
  tabs[1].dispatchEvent('click');
  const activeRows = handle.el.queryByData('role', 'active-course');
  assert.ok(activeRows.length >= 4);

  // Destroy cleanly and idempotently
  handle.destroy();
  handle.destroy();
  assert.equal(container.children.length, 0);
  handle.update(); // safe no-op after destroy
});

test('static purity, DOM safety, and SWG Source branding checks pass for all three files', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-chef-spice-recipes.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-chef-spice-recipes.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-chef-spice-recipes.test.js'), 'utf8');

  const nodeByteArrayRe = new RegExp(`\\b${'Buf' + 'fer'}\\b`);
  const forbiddenBrandRe = new RegExp(`${'leg' + 'end'}s?|${'led' + 'gend'}`, 'i');
  const unsafeDomSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|setHTML|eval)\s*[=(]/;

  for (const [name, src] of [
    ['lib/parity/live-chef-spice-recipes.js', runtimeSrc],
    ['public/parity-chef-spice-recipes.js', panelSrc],
  ]) {
    assert.equal(/from\s+['"]node:/.test(src), false, `${name} imports node:*`);
    assert.equal(nodeByteArrayRe.test(src), false, `${name} references bare Node byte-array global`);
    assert.equal(/\bMath\.random\s*\(/.test(src), false, `${name} uses Math.random`);
    assert.equal(/\bDate\.now\s*\(/.test(src), false, `${name} uses Date.now`);
    assert.equal(unsafeDomSinkRe.test(src), false, `${name} uses unsafe DOM sink`);
    assert.equal(forbiddenBrandRe.test(src), false, `${name} contains forbidden branding term`);
  }

  assert.equal(nodeByteArrayRe.test(testSrc), false, 'test references bare Node byte-array global');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test uses Math.random');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test contains forbidden branding term');
});

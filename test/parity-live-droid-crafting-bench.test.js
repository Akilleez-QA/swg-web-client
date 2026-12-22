import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from '../lib/parity/index.js';
import {
  DROID_BENCH_LIMITS,
  DROID_CHASSIS_CATALOG,
  DROID_CHASSIS_IDS,
  DROID_COMPONENT_CATALOG,
  DROID_COMPONENT_CATEGORIES,
  DROID_COMPONENT_IDS,
  DROID_CREO_TAG,
  DROID_PARITY_BINDINGS,
  DROID_TANO_TAG,
  DROID_WORKLOAD_MULTIPLIERS,
  createDroidCraftingBenchRuntime,
} from '../lib/parity/live-droid-crafting-bench.js';
import { mountDroidCraftingBenchPanel } from '../public/parity-droid-crafting-bench.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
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
    if (idx !== -1) {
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

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
  }

  removeEventListener(event, handler) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(handler);
    if (set.size === 0) this.listeners.delete(event);
  }

  dispatchEvent(event) {
    const set = this.listeners.get(event.type);
    if (!set) return;
    for (const handler of [...set]) {
      handler.call(this, event);
    }
  }

  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  collectText() {
    let text = this.textContent || '';
    for (const child of this.children) text += child.collectText();
    return text;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

function createClock(start = 0) {
  let now = start;
  return {
    read: () => now,
    set: (v) => { now = v; },
    advance: (d) => { now += d; return now; },
  };
}

test('wires existing parity modules and registers classic SWG catalogs', () => {
  assert.equal(DROID_CREO_TAG, OBJECT_TAGS.CREO);
  assert.equal(DROID_TANO_TAG, OBJECT_TAGS.TANO);
  assert.equal(DROID_PARITY_BINDINGS.creoRegistered, PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.CREO));
  assert.equal(DROID_PARITY_BINDINGS.tanoRegistered, PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.TANO));
  assert.equal(DROID_PARITY_BINDINGS.parityObjectTagCount, getParityCoverageSummary().objectTags);

  const expectedChassis = [
    'r2', 'r3', 'r4', 'r5', 'mse6', 'wed', 'probot', 'droideka', 'medical', 'le_repair', 'binary_load_lifter',
  ];
  for (const id of expectedChassis) {
    assert.ok(DROID_CHASSIS_IDS.includes(id), `Missing chassis ${id}`);
    assert.ok(Object.isFrozen(DROID_CHASSIS_CATALOG[id]));
  }

  const seenCategories = new Set(DROID_COMPONENT_IDS.map((id) => DROID_COMPONENT_CATALOG[id].category));
  for (const category of DROID_COMPONENT_CATEGORIES) {
    assert.ok(seenCategories.has(category), `Missing component category ${category}`);
  }
});

test('runtime exposes exact frozen API surface and deep-frozen snapshots', () => {
  const clock = createClock(1000);
  const rt = createDroidCraftingBenchRuntime({ clock: clock.read, initialNowMs: 1000 });
  assert.ok(Object.isFrozen(rt));
  assert.deepEqual(
    Object.keys(rt).sort(),
    [
      'deleteBuild',
      'getSnapshot',
      'installComponent',
      'removeComponent',
      'reset',
      'saveBuild',
      'selectChassis',
      'setBatteryCharge',
      'setWorkload',
      'subscribe',
      'tick',
    ],
  );

  const snap = rt.getSnapshot();
  assert.ok(Object.isFrozen(snap));
  assert.ok(Object.isFrozen(snap.chassis));
  assert.ok(Object.isFrozen(snap.chassis.slots));
  assert.ok(Object.isFrozen(snap.derived));
  assert.ok(Object.isFrozen(snap.derived.warnings));
  assert.ok(Object.isFrozen(snap.installedComponentIds));
  assert.ok(Object.isFrozen(snap.savedBuilds));
  assert.throws(() => { snap.derived.totalMass = 9999; }, TypeError);
  assert.throws(() => { snap.installedComponentIds.push('x'); }, TypeError);
});

test('chassis switching adapts incompatible components and respects clearComponents', () => {
  const rt = createDroidCraftingBenchRuntime({ initialNowMs: 0 });
  assert.equal(rt.installComponent('storage_standard').ok, true);
  assert.equal(rt.installComponent('medical_module_triage').ok, true);
  assert.equal(rt.installComponent('combat_armor_light').ok, true);

  const switched = rt.selectChassis('droideka');
  assert.equal(switched.ok, true);
  assert.deepEqual([...switched.removedComponentIds].sort(), ['medical_module_triage', 'storage_standard']);
  assert.deepEqual(switched.snapshot.installedComponentIds, ['combat_armor_light']);

  const cleared = rt.selectChassis('r2', { clearComponents: true });
  assert.equal(cleared.ok, true);
  assert.deepEqual(cleared.removedComponentIds, ['combat_armor_light']);
  assert.deepEqual(cleared.snapshot.installedComponentIds, []);
});

test('component install/remove handles duplicates, unsupported slots, slot conflicts, and total slot caps', () => {
  const rt = createDroidCraftingBenchRuntime({ initialChassisId: 'mse6', initialNowMs: 0 });

  assert.equal(rt.installComponent('medical_module_triage').code, 'slot_unsupported');
  assert.equal(rt.installComponent('combat_armor_light').code, 'slot_unsupported');

  assert.equal(rt.installComponent('storage_standard').ok, true);
  assert.equal(rt.installComponent('storage_standard').code, 'component_already_installed');
  assert.equal(rt.installComponent('storage_expanded').code, 'slot_full');

  assert.equal(rt.installComponent('merchant_barker').ok, true);
  assert.equal(rt.installComponent('harvest_module_auto').ok, true);
  assert.equal(rt.installComponent('battery_pack_standard').ok, true);
  // mse6 maxTotalSlots is 4
  assert.equal(rt.installComponent('data_module_nav').code, 'total_slots_full');

  assert.equal(rt.removeComponent('merchant_barker').ok, true);
  assert.equal(rt.removeComponent('merchant_barker').code, 'component_not_installed');
  assert.equal(rt.installComponent('data_module_nav').ok, true);
});

test('exact derived stats, battery drain math, workload scaling, and monotonic tick draining', () => {
  const rt = createDroidCraftingBenchRuntime({ initialChassisId: 'r2', initialNowMs: 0 });
  rt.installComponent('storage_expanded');      // M:28 P:7 St:50 C:13
  rt.installComponent('battery_pack_standard'); // M:14 P:0 PB:+20 Bat:+120 C:9
  rt.installComponent('combat_armor_light');    // M:22 P:6 Ar:+24 C:14
  rt.setBatteryCharge(200);
  rt.setWorkload('heavy'); // 1.5x

  const snap = rt.getSnapshot();
  // r2 base: M:42 P:14 PB:100 Bat:180 Ar:12 St:10 C:18
  assert.equal(snap.derived.totalMass, 42 + 28 + 14 + 22);
  assert.equal(snap.derived.powerDraw, 14 + 7 + 0 + 6);
  assert.equal(snap.derived.effectivePowerBudget, 100 + 20);
  assert.equal(snap.derived.batteryCapacity, 180 + 120);
  assert.equal(snap.derived.batteryCharge, 200);
  assert.equal(snap.derived.armorRating, 12 + 2 + 24);
  assert.equal(snap.derived.storageCapacity, 10 + 50);
  assert.equal(snap.derived.complexity, 18 + 13 + 9 + 14);
  assert.equal(snap.derived.complexityTier, 'advanced');

  const expectedDrain = 27 * DROID_WORKLOAD_MULTIPLIERS.heavy; // 40.5/hr
  assert.equal(snap.derived.batteryDrainRate, expectedDrain);
  assert.equal(snap.derived.runtimeHours, Math.round((200 / expectedDrain) * 1000) / 1000);

  // Advance 2 hours
  const t1 = rt.tick(7_200_000);
  assert.equal(t1.ok, true);
  assert.equal(t1.deltaMs, 7_200_000);
  assert.equal(t1.drained, 81);
  assert.equal(t1.batteryCharge, 119);

  // Non-monotonic tick rejected
  const back = rt.tick(3_600_000);
  assert.equal(back.ok, false);
  assert.equal(back.code, 'non_monotonic_time');
  assert.equal(rt.getSnapshot().nowMs, 7_200_000);

  // Tick far into future clamps at 0 and flags depleted_battery
  const empty = rt.tick(100_000_000);
  assert.equal(empty.ok, true);
  assert.equal(empty.batteryCharge, 0);
  assert.ok(empty.snapshot.derived.warnings.some((w) => w.code === 'depleted_battery'));
});

test('emits budget overrun warnings for mass, power, complexity, and short runtime', () => {
  const rt = createDroidCraftingBenchRuntime({ initialChassisId: 'r5', initialNowMs: 0 });
  // r5: maxMass 118, powerBudget 96, maxComplexity 62
  rt.installComponent('storage_expanded');        // M:28 P:7 C:13
  rt.installComponent('crafting_station_general'); // M:26 P:22 C:19
  rt.installComponent('medical_module_surgical');  // M:30 P:28 C:24
  rt.installComponent('combat_armor_heavy');       // M:42 P:14 C:22
  rt.setWorkload('combat'); // 2.0x -> high drain
  rt.setBatteryCharge(20);

  const codes = new Set(rt.getSnapshot().derived.warnings.map((w) => w.code));
  assert.ok(codes.has('mass_overrun'));
  assert.ok(codes.has('complexity_overrun'));
  assert.ok(codes.has('low_battery'));
  assert.ok(codes.has('short_runtime'));
  assert.equal(rt.getSnapshot().derived.hasOverrun, true);
});

test('saved builds enforce save, overwrite, cap, delete, missing-id, and reset semantics', () => {
  const rt = createDroidCraftingBenchRuntime({ maxSavedBuilds: 2, initialNowMs: 500 });
  rt.installComponent('data_module_nav');

  const b1 = rt.saveBuild('Scout R2');
  assert.equal(b1.ok, true);
  assert.equal(b1.build.savedAtMs, 500);

  const dup = rt.saveBuild('Scout R2', { id: b1.id });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'build_exists');

  const overwritten = rt.saveBuild('Scout R2 Mk2', { id: b1.id, overwrite: true });
  assert.equal(overwritten.ok, true);
  assert.equal(overwritten.build.name, 'Scout R2 Mk2');

  const b2 = rt.saveBuild('Cargo R2');
  assert.equal(b2.ok, true);

  const overCap = rt.saveBuild('Third Build');
  assert.equal(overCap.ok, false);
  assert.equal(overCap.code, 'build_limit_reached');

  assert.equal(rt.deleteBuild('nonexistent').code, 'build_not_found');
  assert.equal(rt.deleteBuild(b1.id).ok, true);
  assert.equal(rt.getSnapshot().savedBuilds.length, 1);

  rt.reset({ keepBuilds: true });
  assert.equal(rt.getSnapshot().installedComponentIds.length, 0);
  assert.equal(rt.getSnapshot().savedBuilds.length, 1);

  rt.reset();
  assert.equal(rt.getSnapshot().savedBuilds.length, 0);
  assert.equal(rt.getSnapshot().nowMs, 500);
});

test('prototype-key and non-finite guards reject unsafe inputs without mutating state', () => {
  const rt = createDroidCraftingBenchRuntime({ initialNowMs: 0 });
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.selectChassis(key).code, 'forbidden_key');
    assert.equal(rt.installComponent(key).code, 'forbidden_key');
    assert.equal(rt.removeComponent(key).code, 'forbidden_key');
    assert.equal(rt.setWorkload(key).code, 'forbidden_key');
    assert.equal(rt.saveBuild('ok', { id: key }).code, 'forbidden_key');
    assert.equal(rt.deleteBuild(key).code, 'forbidden_key');
  }
  const protoOpts = Object.create(null);
  Object.defineProperty(protoOpts, '__proto__', { value: {}, enumerable: true });
  assert.equal(rt.selectChassis('r2', protoOpts).code, 'forbidden_key');

  for (const bad of [NaN, Infinity, -Infinity, -1, '10']) {
    assert.equal(rt.setBatteryCharge(bad).code, 'invalid_charge');
    assert.equal(rt.tick(bad).code, 'invalid_time');
  }

  assert.throws(() => createDroidCraftingBenchRuntime({ initialNowMs: NaN }), RangeError);
  assert.throws(() => createDroidCraftingBenchRuntime({ maxSavedBuilds: Infinity }), RangeError);
  assert.throws(() => createDroidCraftingBenchRuntime({ initialChassisId: '__proto__' }), RangeError);
  assert.equal(rt.getSnapshot().chassis.id, DROID_BENCH_LIMITS.defaultChassisId);
});

test('subscribe delivers deep-frozen snapshots and isolates subscriber failures', () => {
  const rt = createDroidCraftingBenchRuntime({ initialNowMs: 0 });
  const seen = [];
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe((snap) => seen.push(snap));

  rt.installComponent('data_module_nav');
  assert.equal(seen.length, 1);
  assert.ok(Object.isFrozen(seen[0]));
  assert.equal(unsubBad(), true);
  assert.equal(unsubBad(), false);
  assert.equal(unsubGood(), true);
  rt.removeComponent('data_module_nav');
  assert.equal(seen.length, 1);
});

test('UI panel mounts, switches 3 tabs, handles XSS via textContent, and destroys idempotently', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const rt = createDroidCraftingBenchRuntime({ initialNowMs: 0 });
  const panel = mountDroidCraftingBenchPanel(container, rt, { document: doc });

  assert.ok(Object.isFrozen(panel));
  assert.equal(panel.el.dataset.parityFeature, 'droid-crafting-bench');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'droid-crafting-bench');

  const tabs = panel.el.findAll((el) => el.getAttribute('role') === 'tab');
  assert.deepEqual(tabs.map((t) => t.textContent), ['Chassis & Slots', 'Derived Stats', 'Saved Builds']);

  // Install a component via UI button
  const installBtn = panel.el.findAll(
    (el) => el.dataset.action === 'install' && el.dataset.componentId === 'storage_standard',
  )[0];
  assert.ok(installBtn);
  installBtn.click();
  assert.deepEqual(rt.getSnapshot().installedComponentIds, ['storage_standard']);

  // Switch to Derived Stats tab
  tabs[1].click();
  assert.ok(panel.el.collectText().includes('CREO / TANO'));
  assert.ok(panel.el.collectText().includes('Total Mass'));

  // Switch to Saved Builds tab and test XSS payload neutrality
  tabs[2].click();
  const xssPayload = '<img src=x onerror=alert(1)>';
  const input = panel.el.findAll((el) => el.dataset.role === 'build-name-input')[0];
  const saveBtn = panel.el.findAll((el) => el.dataset.role === 'save-build-btn')[0];
  input.value = xssPayload;
  saveBtn.click();

  assert.equal(rt.getSnapshot().savedBuilds.length, 1);
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG').length, 0);
  const labelNode = panel.el.findAll((el) => el.className === 'pdcb-build-label')[0];
  assert.ok(labelNode.textContent.includes(xssPayload));

  // Delete via UI button
  const delBtn = panel.el.findAll((el) => el.dataset.action === 'delete-build')[0];
  delBtn.click();
  assert.equal(rt.getSnapshot().savedBuilds.length, 0);

  // Idempotent destroy cleans up DOM and listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  panel.update();
  rt.installComponent('data_module_nav');
  assert.equal(container.children.length, 0);
});

test('static purity, zero unsafe sinks, and branding checks pass across all 3 files', () => {
  const files = [
    'lib/parity/live-droid-crafting-bench.js',
    'public/parity-droid-crafting-bench.js',
    'test/parity-live-droid-crafting-bench.test.js',
  ];
  const bannedWord = ['leg', 'ends'].join('');
  const bannedTypo = ['ledg', 'end'].join('');
  const bannedRe = new RegExp(`(?:${bannedWord}|${bannedTypo})`, 'i');
  const nodeBufRe = new RegExp(`\\b${['Buf', 'fer'].join('')}\\b`);
  const dateNowRe = new RegExp(`${['Date', 'now'].join('\\.')}`);
  const mathRandRe = new RegExp(`${['Math', 'random'].join('\\.')}`);
  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new\s+Function)\b/;

  for (const rel of files.slice(0, 2)) {
    const abs = join(REPO_ROOT, rel);
    const src = readFileSync(abs, 'utf8');
    const findings = scanNodeOnlyUsage(src, rel);
    assert.deepEqual(findings, [], `Unexpected Node-only usage in ${rel}: ${JSON.stringify(findings)}`);
    assert.equal(/['"]node:/.test(src), false, `${rel} must not import node:*`);
    assert.equal(nodeBufRe.test(src), false, `${rel} must not mention Node byte-array global`);
    assert.equal(dateNowRe.test(src), false, `${rel} must not use Date clock fallback`);
    assert.equal(mathRandRe.test(src), false, `${rel} must not use non-deterministic random`);
    assert.equal(unsafeSinkRe.test(src), false, `${rel} must not contain unsafe DOM/JS sinks`);
  }

  for (const rel of files) {
    const src = readFileSync(join(REPO_ROOT, rel), 'utf8');
    assert.equal(bannedRe.test(src), false, `${rel} violated SWG Source branding rule`);
  }
});

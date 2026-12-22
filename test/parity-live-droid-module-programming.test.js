import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DROID_CHASSIS_CATALOG,
  DROID_MODULE_LIMITS,
  DROID_MODULE_TYPES,
  createDroidModuleProgrammingRuntime,
} from '../lib/parity/live-droid-module-programming.js';
import { mountDroidModuleProgrammingPanel } from '../public/parity-droid-module-programming.js';
import { SWG_DROID_LIMITS } from '../lib/parity/ui-mediators-tier6.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeMockDocument() {
  class MockNode {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.type = '';
      this.hidden = false;
      this.selected = false;
      this.dataset = {};
      this.style = {};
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

    replaceChildren(...nodes) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
    }

    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }

    addEventListener(event, handler) {
      if (!this.listeners.has(event)) this.listeners.set(event, []);
      this.listeners.get(event).push(handler);
    }

    removeEventListener(event, handler) {
      const list = this.listeners.get(event);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    }

    dispatch(event) {
      const list = this.listeners.get(event) ?? [];
      for (const handler of [...list]) {
        handler({ type: event, target: this });
      }
    }

    listenerCount(event) {
      return (this.listeners.get(event) ?? []).length;
    }
  }

  const doc = {
    createElement(tag) {
      return new MockNode(tag);
    },
  };
  return doc;
}

function walkNodes(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children ?? []) {
    walkNodes(child, predicate, out);
  }
  return out;
}

function findOne(root, predicate) {
  return walkNodes(root, predicate)[0] ?? null;
}

function assertDeeplyFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected nested snapshot object to be frozen');
  for (const key of Object.keys(value)) {
    assertDeeplyFrozen(value[key], seen);
  }
}

test('catalog exposes all 10 SWG Droid Engineer module types and parity metadata', () => {
  const expectedTypes = [
    'auto-repair',
    'combat',
    'crafting',
    'harvest',
    'item-storage',
    'medical',
    'merchant',
    'playback',
    'repair',
    'storage',
  ];
  assert.deepEqual(Object.keys(DROID_MODULE_TYPES).sort(), expectedTypes);
  assert.ok(DROID_CHASSIS_CATALOG.length >= 6);

  const rt = createDroidModuleProgrammingRuntime({ clock: () => 0 });
  const snap = rt.getSnapshot();
  assert.equal(snap.parity.hasDroidCommandModel, true);
  assert.equal(snap.parity.maxDroidSlots, SWG_DROID_LIMITS.maxSlots);
  assertDeeplyFrozen(snap);
});

test('module install/remove updates power drain, command slots, storage, and chassis switch ejects overflow', () => {
  const rt = createDroidModuleProgrammingRuntime({ initialChassisId: 'r2_astromech', initialNowMs: 1_000 });
  const base = rt.getSnapshot();
  assert.equal(base.moduleSlots, 5);
  assert.equal(base.commandSlots, 4);
  assert.equal(base.installedCount, 0);

  const r1 = rt.installModule(0, { type: 'combat', rating: 80, name: 'Blaster Core' });
  assert.equal(r1.ok, true);
  const r2 = rt.installModule('slot_1', 'item-storage');
  assert.equal(r2.ok, true);
  const r3 = rt.installModule(4, { type: 'merchant', powerDraw: 1.5, commandSlotsBonus: 2 });
  assert.equal(r3.ok, true);

  let snap = rt.getSnapshot();
  assert.equal(snap.installedCount, 3);
  assert.equal(snap.commandSlots, 4 + 1 + 0 + 2);
  assert.equal(snap.storageCapacity, 20 + 20);
  assert.equal(snap.moduleDrainPerSec, 1.8 + 0.6 + 1.5);
  assert.equal(snap.totalDrainPerSec, Math.round((0.8 + 3.9) * 10_000) / 10_000);

  // Removing slot 1 reduces drain & storage back down
  const rm = rt.removeModule(1);
  assert.equal(rm.ok, true);
  assert.equal(rt.removeModule(1).code, 'empty_slot');
  snap = rt.getSnapshot();
  assert.equal(snap.installedCount, 2);
  assert.equal(snap.storageCapacity, 20);

  // Switching to smaller chassis ejects slot 4 and clamps battery
  const sw = rt.selectChassis('mse6');
  assert.equal(sw.ok, true);
  assert.deepEqual(sw.ejectedSlots, [4]);
  snap = rt.getSnapshot();
  assert.equal(snap.moduleSlots, 2);
  assert.equal(snap.battery, 120);
  assert.equal(snap.installedCount, 1);
});

test('deterministic clock handles drain, projection, backward guard, recharge, consume, and auto-shutdown', () => {
  let now = 0;
  const rt = createDroidModuleProgrammingRuntime({
    initialChassisId: 'mse6',
    clock: () => now,
  });

  // mse6: battery 120, baseDrain 0.4/s; install combat (1.8/s) + auto-repair (1.6/s) => 3.8/s total
  rt.installModule(0, 'combat');
  rt.installModule(1, 'auto-repair');
  assert.equal(rt.getSnapshot().totalDrainPerSec, 3.8);

  // First tick anchors clock at 0
  const t0 = rt.tick(0);
  assert.equal(t0.dtMs, 0);
  assert.equal(t0.drained, 0);
  assert.equal(t0.battery, 120);

  // Non-mutating future projection via getSnapshot(nowMs)
  const projected = rt.getSnapshot(10_000);
  assert.equal(projected.battery, 82);
  assert.equal(rt.getSnapshot().battery, 120);

  // Advance clock by 10s
  const t1 = rt.tick(10_000);
  assert.equal(t1.drained, 38);
  assert.equal(t1.battery, 82);

  // Backward timestamp must not recharge
  const tBack = rt.tick(5_000);
  assert.equal(tBack.dtMs, 0);
  assert.equal(tBack.drained, 0);
  assert.equal(tBack.battery, 82);

  // Manual off halts drain
  assert.equal(rt.togglePower(false).poweredOn, false);
  const tOff = rt.tick(20_000);
  assert.equal(tOff.drained, 0);
  assert.equal(tOff.battery, 82);

  // Consume power down to zero triggers automatic shutdown
  assert.equal(rt.togglePower(true).poweredOn, true);
  const c1 = rt.consumePower(82);
  assert.equal(c1.ok, true);
  assert.equal(c1.battery, 0);
  assert.equal(c1.shutdown, true);
  assert.equal(c1.poweredOn, false);
  assert.equal(c1.shutdownReason, 'battery_depleted');

  // Cannot power back on with empty battery
  const badOn = rt.togglePower(true);
  assert.equal(badOn.ok, false);
  assert.equal(badOn.code, 'battery_depleted');

  // Recharge clamps to chassis capacity and clears shutdown state
  const rech = rt.rechargeBattery(500);
  assert.equal(rech.ok, true);
  assert.equal(rech.battery, 120);
  assert.equal(rt.togglePower(true).ok, true);

  // Tick past runtime depletes battery and shuts down automatically
  now = 60_000;
  const depleted = rt.tick();
  assert.equal(depleted.battery, 0);
  assert.equal(depleted.shutdown, true);
  assert.equal(depleted.poweredOn, false);
});

test('programCommand integrates DroidCommandModel, enforces slot caps, and sanitizes phrases', () => {
  const rt = createDroidModuleProgrammingRuntime({
    initialChassisId: 'mse6',
    initialNowMs: 0,
  });

  // mse6 has 2 base command slots
  assert.equal(rt.programCommand(0, '  follow\u0007\u202E  me  ').ok, true);
  assert.equal(rt.programCommand('cmd_1', 'guard post').ok, true);
  assert.equal(rt.programCommand(2, 'overflow').code, 'invalid_command_slot');
  assert.equal(rt.programCommand('custom_extra', 'overflow').code, 'slot_limit_reached');
  assert.equal(rt.programCommand(0, '   ').code, 'invalid_phrase');

  // Installing combat adds +1 command slot
  rt.installModule(0, 'combat');
  assert.equal(rt.getSnapshot().commandSlots, 3);
  assert.equal(rt.programCommand(2, 'fire at will').ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.commandCount, 3);
  assert.equal(snap.commands[0].phrase, 'follow me');
  assert.equal(snap.commands[0].ready, true);
  assert.equal(snap.stored, false);

  // Removing combat shrinks command slots back to 2 and trims overflow
  rt.removeModule(0);
  const afterRemove = rt.getSnapshot();
  assert.equal(afterRemove.commandSlots, 2);
  assert.equal(afterRemove.commandCount, 2);

  // Powering off marks underlying DroidCommandModel as stored
  rt.togglePower(false);
  assert.equal(rt.getSnapshot().stored, true);
});

test('prototype-key, non-finite, and bounded-cap guards hold across all methods', () => {
  const rt = createDroidModuleProgrammingRuntime({
    maxHistory: 3,
    maxSubscribers: 2,
    initialNowMs: 0,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype', 'bad key!', '../x']) {
    assert.equal(rt.selectChassis(badKey).ok, false);
    assert.equal(rt.installModule(badKey, 'combat').ok, false);
    assert.equal(rt.installModule(0, badKey).ok, false);
    assert.equal(rt.installModule(0, { type: 'combat', id: badKey }).ok, false);
    assert.equal(rt.removeModule(badKey).ok, false);
    assert.equal(rt.programCommand(badKey, 'hello').ok, false);
  }

  const polluted = JSON.parse('{"type":"combat","__proto__":{"polluted":true}}');
  assert.equal(rt.installModule(0, polluted).ok, false);
  assert.equal(({}).polluted, undefined);

  for (const badNum of [NaN, Infinity, -Infinity, -1, 0, '10']) {
    assert.equal(rt.rechargeBattery(badNum).ok, false);
    assert.equal(rt.consumePower(badNum).ok, false);
  }
  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(Infinity).ok, false);
  assert.equal(rt.installModule(0, { type: 'combat', powerDraw: NaN }).ok, false);
  assert.equal(rt.installModule(0, { type: 'combat', powerDraw: -5 }).ok, false);
  assert.equal(rt.installModule(0, { type: 'combat', rating: Infinity }).ok, false);

  // History bounded at 3
  rt.rechargeBattery(1);
  rt.rechargeBattery(2);
  rt.rechargeBattery(3);
  rt.rechargeBattery(4);
  assert.equal(rt.getSnapshot().history.length, 3);

  // Subscriber cap bounded at 2, unsubscribe works, reset restores state
  let calls = 0;
  const u1 = rt.subscribe(() => { calls += 1; });
  const u2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  u1();
  u1(); // idempotent
  rt.consumePower(10);
  assert.equal(calls, 0);
  u2();

  const res = rt.reset();
  assert.equal(res.ok, true);
  assert.equal(res.snapshot.installedCount, 0);
  assert.equal(res.snapshot.battery, res.snapshot.maxBattery);
  assertDeeplyFrozen(res.snapshot);
  assert.ok(DROID_MODULE_LIMITS.maxCommandSlots >= 1);
});

test('mock-DOM panel supports tabs, controls, power bar, XSS safety, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createDroidModuleProgrammingRuntime({ initialNowMs: 0 });
  const panel = mountDroidModuleProgrammingPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'droid-module-programming');
  assert.equal(container.children.length, 1);

  // Switch across all 3 tabs
  const tabs = walkNodes(panel.el, (n) => n.dataset?.action === 'switch-tab');
  assert.equal(tabs.length, 3);
  for (const tab of tabs) {
    tab.dispatch('click');
    const pane = findOne(panel.el, (n) => n.dataset?.tabPane === tab.dataset.tab);
    assert.equal(pane.hidden, false);
  }

  // Install module with XSS payload in name via DOM controls
  tabs[0].dispatch('click');
  const installSlot = findOne(panel.el, (n) => n.dataset?.field === 'install-slot');
  const installType = findOne(panel.el, (n) => n.dataset?.field === 'install-type');
  const installName = findOne(panel.el, (n) => n.dataset?.field === 'install-name');
  const installBtn = findOne(panel.el, (n) => n.dataset?.action === 'install-module');
  installSlot.value = '0';
  installType.value = 'combat';
  installName.value = '<img src=x onerror=alert(1)>';
  installBtn.dispatch('click');

  const moduleDesc = findOne(panel.el, (n) => n.className === 'parity-dmp-module-desc');
  assert.ok(moduleDesc.textContent.includes('<img src=x onerror=alert(1)>'));
  assert.equal(walkNodes(moduleDesc, (n) => n.tagName === 'IMG').length, 0);

  // Program command with XSS payload
  tabs[1].dispatch('click');
  const cmdSlot = findOne(panel.el, (n) => n.dataset?.field === 'command-slot');
  const cmdPhrase = findOne(panel.el, (n) => n.dataset?.field === 'command-phrase');
  const cmdBtn = findOne(panel.el, (n) => n.dataset?.action === 'program-command');
  cmdSlot.value = '0';
  cmdPhrase.value = '<script>alert(1)</script>';
  cmdBtn.dispatch('click');

  const cmdItem = findOne(panel.el, (n) => n.className === 'parity-dmp-command-item');
  assert.ok(cmdItem.textContent.includes('<script>alert(1)</script>'));
  assert.equal(walkNodes(cmdItem, (n) => n.tagName === 'SCRIPT').length, 0);

  // Consume power & verify power bar reflects percentage
  tabs[2].dispatch('click');
  const consumeInput = findOne(panel.el, (n) => n.dataset?.field === 'consume-units');
  const consumeBtn = findOne(panel.el, (n) => n.dataset?.action === 'consume-power');
  consumeInput.value = '200';
  consumeBtn.dispatch('click');

  const powerFill = findOne(panel.el, (n) => n.dataset?.role === 'power-fill');
  assert.equal(powerFill.style.width, '50%');
  assert.equal(powerFill.dataset.percent, '50');

  // Remove module button works
  const removeBtn = findOne(panel.el, (n) => n.dataset?.action === 'remove-module');
  removeBtn.dispatch('click');
  assert.equal(rt.getSnapshot().installedCount, 0);

  // Idempotent destroy removes listeners and detaches element
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  const toggleBtn = findOne(panel.el, (n) => n.dataset?.action === 'toggle-power');
  assert.equal(toggleBtn.listenerCount('click'), 0);

  // Post-destroy update is ignored
  const before = powerFill.style.width;
  panel.update({ ...rt.getSnapshot(), batteryPercent: 1 });
  assert.equal(powerFill.style.width, before);
});

test('static audit: zero unsafe sinks, zero node:* imports, zero Buffer, no forbidden brand word', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-droid-module-programming.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-droid-module-programming.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-droid-module-programming.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*[=(]|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public panel must contain zero unsafe sinks');

  const nodeDepRe = /from\s+['"]node:|\brequire\s*\(\s*['"]node:|\bBuffer\b/;
  assert.equal(nodeDepRe.test(libSrc), false, 'lib runtime must have zero node:* imports or Buffer');
  assert.equal(nodeDepRe.test(pubSrc), false, 'public panel must have zero node:* imports or Buffer');

  const forbiddenWordRe = new RegExp(`leg${'ends'}`, 'i');
  assert.equal(forbiddenWordRe.test(libSrc), false, 'lib must not contain forbidden brand word');
  assert.equal(forbiddenWordRe.test(pubSrc), false, 'public must not contain forbidden brand word');
  assert.equal(forbiddenWordRe.test(testSrc), false, 'test must not contain forbidden brand word');
});

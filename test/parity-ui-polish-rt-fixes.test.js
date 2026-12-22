import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { mountGalaxyPanel } from '../public/parity-galaxy.js';
import { mountBazaarPriceTrackerPanel } from '../public/parity-bazaar-price-tracker.js';
import { mountSurveySampleHeatmapPanel } from '../public/parity-survey-sample-heatmap.js';
import { mountWorldEnvPanel } from '../public/parity-world-env.js';
import { mountCityShuttleportSchedulePanel } from '../public/parity-city-shuttleport-schedule.js';
import { mountFactionPerkRequisitionsPanel } from '../public/parity-faction-perk-requisitions.js';
import { mountHeroicInstanceLockoutsPanel } from '../public/parity-heroic-instance-lockouts.js';
import { mountSmugglerSlicingPanel } from '../public/parity-smuggler-slicing.js';
import { mountSpaceGunnerTurretsPanel } from '../public/parity-space-gunner-turrets.js';
import { mountTicketTravelMapPanel } from '../public/parity-ticket-travel-map.js';
import { mountTreasureMapDiggingPanel } from '../public/parity-treasure-map-digging.js';
import { bindControls } from '../public/controls.js';

import { createGalaxyRuntime } from '../lib/parity/live-galaxy.js';
import { createBazaarPriceTrackerRuntime } from '../lib/parity/live-bazaar-price-tracker.js';
import { createSurveySampleHeatmapRuntime } from '../lib/parity/live-survey-sample-heatmap.js';
import { createWorldEnvRuntime } from '../lib/parity/live-world-env.js';
import { createCityShuttleportScheduleRuntime } from '../lib/parity/live-city-shuttleport-schedule.js';
import { createFactionPerkRequisitionsRuntime } from '../lib/parity/live-faction-perk-requisitions.js';
import { createHeroicInstanceLockoutsRuntime } from '../lib/parity/live-heroic-instance-lockouts.js';
import { createSmugglerSlicingRuntime } from '../lib/parity/live-smuggler-slicing.js';
import { createSpaceGunnerTurretsRuntime } from '../lib/parity/live-space-gunner-turrets.js';
import { createTicketTravelMapRuntime } from '../lib/parity/live-ticket-travel-map.js';
import { createTreasureMapDiggingRuntime } from '../lib/parity/live-treasure-map-digging.js';

function createMockDom() {
  class MockEl {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.name = '';
      this.type = '';
      this.id = '';
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    appendChild(child) {
      if (child.parentNode && child.parentNode !== this) child.parentNode.removeChild(child);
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
      for (const ch of this.children) ch.parentNode = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatch(type, extra = {}) {
      const ev = { type, target: this, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn(ev);
      return ev;
    }
    get firstChild() { return this.children[0] ?? null; }
    findByClass(cls) {
      if (this.className.split(/\s+/).includes(cls)) return this;
      for (const ch of this.children) {
        const hit = ch.findByClass(cls);
        if (hit) return hit;
      }
      return null;
    }
    findByName(name) {
      if (this.name === name) return this;
      for (const ch of this.children) {
        const hit = ch.findByName(name);
        if (hit) return hit;
      }
      return null;
    }
    collectText() {
      if (this.children.length === 0) return this.textContent;
      return [this.textContent, ...this.children.map((c) => c.collectText())].filter(Boolean).join('\n');
    }
  }

  const doc = {
    activeElement: null,
    createElement(tag) { return new MockEl(tag); },
  };
  const container = new MockEl('div');
  return { doc, container };
}

test('RT-31-01 & RT-34-05: parity-galaxy validates uint32 roomId and preserves unsent msgInput', () => {
  const { doc, container } = createMockDom();
  const runtime = createGalaxyRuntime({ planet: 'tatooine', playerId: '9001' });
  const errors = [];
  const panel = mountGalaxyPanel(container, runtime, {
    document: doc,
    onError: (err) => errors.push(err),
  });

  const roomInput = panel.el.findByClass('pg-chat-room-input');
  const msgInput = panel.el.findByClass('pg-chat-message-input');
  const chatForm = panel.el.findByClass('pg-chat-form');
  const joinBtn = panel.el.findByClass('pg-chat-join');
  const statusEl = panel.el.findByClass('pg-status');

  // Out-of-range uint32 room id must not throw and must keep msgInput intact.
  roomInput.value = '999999999999';
  msgInput.value = 'hello world';
  chatForm.dispatch('submit');
  joinBtn.dispatch('click');
  assert.equal(errors.length, 2);
  assert.equal(msgInput.value, 'hello world');
  assert.match(statusEl.textContent, /Invalid room ID/i);

  // Unwired transport must not clear msgInput.
  roomInput.value = '77';
  msgInput.value = 'keep me';
  chatForm.dispatch('submit');
  assert.equal(msgInput.value, 'keep me');
  assert.match(statusEl.textContent, /not connected/i);

  // onChatSend returning false must keep msgInput.
  const panel2 = mountGalaxyPanel(container, runtime, {
    document: doc,
    onChatSend: () => false,
  });
  panel2.el.findByClass('pg-chat-room-input').value = '77';
  panel2.el.findByClass('pg-chat-message-input').value = 'retry me';
  panel2.el.findByClass('pg-chat-form').dispatch('submit');
  assert.equal(panel2.el.findByClass('pg-chat-message-input').value, 'retry me');

  // onChatSend succeeding clears msgInput.
  let sentMsg = null;
  const panel3 = mountGalaxyPanel(container, runtime, {
    document: doc,
    onChatSend: (room, text) => { sentMsg = { room, text }; return true; },
  });
  panel3.el.findByClass('pg-chat-room-input').value = '77';
  panel3.el.findByClass('pg-chat-message-input').value = 'shipped';
  panel3.el.findByClass('pg-chat-form').dispatch('submit');
  assert.deepEqual(sentMsg, { room: 77, text: 'shipped' });
  assert.equal(panel3.el.findByClass('pg-chat-message-input').value, '');

  panel.destroy();
  panel2.destroy();
  panel3.destroy();
});

test('RT-31-02: parity-bazaar-price-tracker survives empty, primitive, and null-field snapshots', () => {
  const { doc, container } = createMockDom();
  const runtime = createBazaarPriceTrackerRuntime();
  const panel = mountBazaarPriceTrackerPanel(container, runtime, { document: doc });

  const badSnapshots = [
    {},
    [],
    'invalid',
    42,
    null,
    { summary: null, commodities: null, listings: null, alerts: null, triggeredAlerts: null, planets: 'bad', filters: null },
    { summary: {}, commodities: [null], listings: [null], alerts: [null], triggeredAlerts: [null] },
  ];
  for (const snap of badSnapshots) {
    assert.doesNotThrow(() => panel.update(snap));
  }
  panel.destroy();
});

test('RT-31-06: parity-survey-sample-heatmap update(snapshot) honors passed snapshot argument', () => {
  const { doc, container } = createMockDom();
  const runtime = createSurveySampleHeatmapRuntime();
  const panel = mountSurveySampleHeatmapPanel(container, runtime, { document: doc });

  const baseSnap = runtime.getSnapshot();
  const customSnap = {
    ...baseSnap,
    planet: 'dathomir',
    resourceClass: 'gas',
  };
  const returned = panel.update(customSnap);
  assert.equal(returned.planet, 'dathomir');
  assert.match(panel.el.collectText(), /dathomir/i);

  // Omitting argument falls back to runtime snapshot.
  const fallbackSnap = panel.update();
  assert.equal(fallbackSnap.planet, baseSnap.planet);
  panel.destroy();
});

test('RT-34-06: parity-world-env preserves focused and dirty movement inputs during polling', () => {
  const { doc, container } = createMockDom();
  const runtime = createWorldEnvRuntime();
  const sent = [];
  const panel = mountWorldEnvPanel(container, runtime, {
    document: doc,
    onPacket: (pkt, payload) => sent.push({ pkt, payload }),
  });

  const xInput = panel.el.findByName('x');
  const yInput = panel.el.findByName('y');
  const zInput = panel.el.findByName('z');
  const form = panel.el.findByClass('parity-world-env-move-form');

  // Dirty input must not be overwritten by poll update.
  xInput.value = '123.5';
  xInput.dispatch('input');
  // Focused input must not be overwritten even before input event.
  yInput.value = '45.25';
  doc.activeElement = yInput;

  panel.update({
    movement: { position: { x: 9, y: 8, z: 7 }, yaw: 1, speed: 4, sequenceNumber: 2, syncStamp: 3 },
  });
  assert.equal(xInput.value, '123.5');
  assert.equal(yInput.value, '45.25');
  assert.equal(zInput.value, '7');

  // Submitting clears dirty flag so subsequent polls resume syncing.
  doc.activeElement = null;
  form.dispatch('submit');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.position.x, 123.5);
  panel.update({
    movement: { position: { x: 99, y: 88, z: 77 }, yaw: 0, speed: 0 },
  });
  assert.equal(xInput.value, '99');
  assert.equal(yInput.value, '88');
  panel.destroy();
});

test('RT-34-03: world.css enables select pointer-events and styles #parity-root / .parity-shell', () => {
  const css = readFileSync(new URL('../public/world.css', import.meta.url), 'utf8');
  assert.match(css, /#world\s+:is\([^)]*\bselect\b[^)]*\.parity-shell[^)]*\)\s*\{\s*pointer-events:\s*auto\s*\}/);
  assert.match(css, /#parity-root\s*\{/);
  assert.match(css, /\.parity-shell\s*\{/);
  assert.match(css, /\.parity-shell-tablist\s*\{/);
  assert.match(css, /\.parity-shell-panels\s*\{[^}]*overflow:\s*auto/);
});

test('RT-34-08: controls.js does not toggle mouse-look on Alt chord, only on bare Alt keyup', () => {
  const handlers = new Map();
  const keys = new Set();
  const canvas = {
    dataset: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    focus() {},
    setPointerCapture() {},
    closest() { return null; },
    requestPointerLock() {},
  };
  const world = { querySelectorAll: () => [] };
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.window = {};
  globalThis.document = {
    pointerLockElement: null,
    getElementById: (id) => (id === 'world' ? world : {}),
    exitPointerLock() { this.pointerLockElement = null; },
  };
  const ui = (el, type, fn) => {
    if (!handlers.has(el)) handlers.set(el, {});
    handlers.get(el)[type] = fn;
  };
  const { reset } = bindControls({
    ui,
    canvas,
    keys,
    targeting: { open: false, dismiss() {}, selectAt() {}, escape: () => false },
    ready: () => true,
    turn() {},
    stop() {},
  });
  try {
    const fire = (el, type, data = {}) => handlers.get(el)[type]({ target: canvas, preventDefault() {}, ...data });

    // Alt+P chord (even if defaultPrevented by shortcut listener) must NOT toggle mouse-look.
    fire(window, 'keydown', { code: 'AltLeft', altKey: true, repeat: false });
    assert.equal('look' in canvas.dataset, false);
    fire(window, 'keydown', { code: 'KeyP', altKey: true, repeat: false, defaultPrevented: true });
    fire(window, 'keyup', { code: 'KeyP', altKey: true });
    fire(window, 'keyup', { code: 'AltLeft', altKey: false });
    assert.equal('look' in canvas.dataset, false);

    // Bare Alt tap toggles mouse-look on keyup.
    fire(window, 'keydown', { code: 'AltLeft', altKey: true, repeat: false });
    assert.equal('look' in canvas.dataset, false);
    fire(window, 'keyup', { code: 'AltLeft', altKey: false });
    assert.equal('look' in canvas.dataset, true);

    // Second bare Alt tap turns it off on keyup.
    fire(window, 'keydown', { code: 'AltRight', altKey: true, repeat: false });
    fire(window, 'keyup', { code: 'AltRight', altKey: false });
    assert.equal('look' in canvas.dataset, false);
  } finally {
    reset();
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow); else delete globalThis.window;
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument); else delete globalThis.document;
  }
});

test('RT-31-07: 7 parity panels survive wrong-type top-level snapshot fields', () => {
  const cases = [
    [mountCityShuttleportSchedulePanel, createCityShuttleportScheduleRuntime, (s) => ({ ...s, ports: 'bad', planets: 'bad', tickets: 'bad' })],
    [mountFactionPerkRequisitionsPanel, createFactionPerkRequisitionsRuntime, (s) => ({ ...s, faction: 123 })],
    [mountHeroicInstanceLockoutsPanel, createHeroicInstanceLockoutsRuntime, (s) => ({ ...s, instances: 'bad', tokenLedger: 'bad' })],
    [mountSmugglerSlicingPanel, createSmugglerSlicingRuntime, (s) => ({ ...s, activeSlice: 'bad' })],
    [mountSmugglerSlicingPanel, createSmugglerSlicingRuntime, (s) => ({ ...s, activeSlice: {} })],
    [mountSpaceGunnerTurretsPanel, createSpaceGunnerTurretsRuntime, (s) => ({ ...s, target: 'bad' })],
    [mountSpaceGunnerTurretsPanel, createSpaceGunnerTurretsRuntime, (s) => ({ ...s, target: { mannedCoveringStations: 'bad' } })],
    [mountTicketTravelMapPanel, createTicketTravelMapRuntime, (s) => ({ ...s, quote: 'bad', lastPurchase: 'bad' })],
    [mountTreasureMapDiggingPanel, createTreasureMapDiggingRuntime, (s) => ({ ...s, selectedMap: 'bad', player: 'bad' })],
    [mountTreasureMapDiggingPanel, createTreasureMapDiggingRuntime, (s) => ({ ...s, selectedMap: { state: 'searching', coords: 'bad' } })],
  ];

  for (const [mountFn, createRuntime, corrupt] of cases) {
    const { doc, container } = createMockDom();
    const runtime = createRuntime();
    const panel = mountFn(container, runtime, { document: doc });
    const bad = corrupt(runtime.getSnapshot());
    assert.doesNotThrow(() => panel.update(bad), `${mountFn.name} threw on corrupt snapshot`);
    panel.destroy();
  }
});

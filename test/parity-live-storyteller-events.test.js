import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STORYTELLER_PHASES,
  STORYTELLER_PROTOCOL_REFS,
  createStorytellerEventsRuntime,
} from '../lib/parity/live-storyteller-events.js';
import { CONTROLLER_WAVE7_CODES } from '../lib/parity/controller-wave7.js';
import { ENVIRONMENT_OPCODES } from '../lib/parity/environment-messages.js';
import {
  STORYTELLER_PANEL_TABS,
  mountStorytellerEventsPanel,
} from '../public/parity-storyteller-events.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function makeClock(start = 1000) {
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

// --- Minimal deterministic mock DOM ---
class MockElement {
  constructor(tagName, doc) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = doc;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.dataset = {};
    this.attributes = new Map();
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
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
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, fn) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type, fn) {
    const set = this.listeners.get(type);
    if (set) set.delete(fn);
  }

  dispatchEvent(type) {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      fn({ type, target: this, currentTarget: this });
    }
  }

  listenerCount() {
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }
}

function makeMockDocument() {
  const doc = {
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  return doc;
}

function findAll(root, predicate, out = []) {
  if (predicate(root)) out.push(root);
  for (const child of root.children) findAll(child, predicate, out);
  return out;
}

function findOne(root, predicate) {
  return findAll(root, predicate)[0] ?? null;
}

function collectText(root) {
  const parts = [];
  findAll(root, (node) => {
    if (node.textContent) parts.push(node.textContent);
    return false;
  });
  return parts.join(' ');
}

function totalListeners(root) {
  let sum = 0;
  findAll(root, (node) => {
    sum += node.listenerCount();
    return false;
  });
  return sum;
}

test('protocol refs reuse existing lib/parity exports and expose frozen runtime API', () => {
  assert.deepEqual(STORYTELLER_PHASES, ['draft', 'active', 'paused', 'ended']);
  assert.equal(STORYTELLER_PROTOCOL_REFS.tokenControllerCode, CONTROLLER_WAVE7_CODES.CM_getTokenForObject);
  assert.equal(STORYTELLER_PROTOCOL_REFS.tokenControllerOwner, 'controller-wave7');
  assert.equal(STORYTELLER_PROTOCOL_REFS.serverTimeOpcode, ENVIRONMENT_OPCODES.ServerTimeMessage);
  assert.equal(STORYTELLER_PROTOCOL_REFS.serverWeatherOpcode, ENVIRONMENT_OPCODES.ServerWeatherMessage);
  assert.equal(STORYTELLER_PROTOCOL_REFS.serverTimeOwner, 'environment-messages');
  assert.ok(STORYTELLER_PROTOCOL_REFS.effectMessages.includes('PlayClientEffectLocMessage'));
  assert.equal(STORYTELLER_PROTOCOL_REFS.effectOwners.PlayClientEffectLocMessage, 'combat-messages');

  const rt = createStorytellerEventsRuntime();
  assert.equal(Object.isFrozen(rt), true);
  for (const fnName of [
    'createEvent',
    'placeProp',
    'spawnActor',
    'setEventPhase',
    'triggerEffect',
    'tick',
    'removeEntity',
    'closeEvent',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[fnName], 'function', `Expected method ${fnName}`);
  }
});

test('token budget, per-event budget, and optional refundOnRemove accounting', () => {
  const clock = makeClock(0);
  const rt = createStorytellerEventsRuntime({
    clock: clock.now,
    tokenBudget: 12,
    costs: { event: 5, prop: 2, actor: 4, effect: 3 },
  });

  const ev = rt.createEvent({ title: 'Festival', tokenBudget: 10 });
  assert.equal(ev.ok, true);
  assert.equal(rt.getSnapshot().budget.spent, 5);
  assert.equal(rt.getSnapshot().budget.remaining, 7);

  // Prop costs 2 -> global 7->5, event 5->3
  const p1 = rt.placeProp(ev.eventId, { label: 'Stage' });
  assert.equal(p1.ok, true);
  assert.equal(rt.getSnapshot().budget.remaining, 5);
  assert.equal(rt.getSnapshot().events[0].tokensRemaining, 3);

  // Actor costs 4 -> exceeds event remaining budget (3), must fail without charging
  const a1 = rt.spawnActor(ev.eventId, { label: 'Musician' });
  assert.equal(a1.ok, false);
  assert.equal(a1.error, 'event-budget-exceeded');
  assert.equal(rt.getSnapshot().budget.remaining, 5);
  assert.equal(rt.getSnapshot().events[0].actors.length, 0);

  // Second event costs 5 -> uses remaining global budget (5->0)
  const ev2 = rt.createEvent({ title: 'Cantina Show' });
  assert.equal(ev2.ok, true);
  assert.equal(rt.getSnapshot().budget.remaining, 0);

  // Third event fails global budget
  const ev3 = rt.createEvent({ title: 'Too Expensive' });
  assert.equal(ev3.ok, false);
  assert.equal(ev3.error, 'insufficient-tokens');

  // Default refundOnRemove = false
  assert.equal(rt.removeEntity(ev.eventId, p1.entityId).ok, true);
  assert.equal(rt.getSnapshot().budget.remaining, 0);

  // With refundOnRemove = true
  const refundRt = createStorytellerEventsRuntime({
    clock: clock.now,
    tokenBudget: 10,
    costs: { event: 2, prop: 3, actor: 3, effect: 2 },
    refundOnRemove: true,
  });
  const rev = refundRt.createEvent({ title: 'Refundable' });
  const rp = refundRt.placeProp(rev.eventId, { label: 'Banner' });
  assert.equal(refundRt.getSnapshot().budget.remaining, 5);
  assert.equal(refundRt.removeEntity(rev.eventId, rp.entityId).ok, true);
  assert.equal(refundRt.getSnapshot().budget.remaining, 8);
  assert.equal(refundRt.getSnapshot().budget.ledger.at(-1).direction, 'refund');
});

test('radius bounds validation rejects out-of-bounds placement without spending tokens', () => {
  const clock = makeClock(100);
  const rt = createStorytellerEventsRuntime({ clock: clock.now, tokenBudget: 50 });
  const ev = rt.createEvent({
    title: 'Arena',
    center: { x: 100, y: 10, z: -50 },
    radius: 25,
    phase: 'active',
  });
  assert.equal(ev.ok, true);
  const spentAfterCreate = rt.getSnapshot().budget.spent;

  // Exact boundary (distance === 25) is allowed
  const okProp = rt.placeProp(ev.eventId, {
    label: 'North Pillar',
    position: { x: 125, y: 10, z: -50 },
  });
  assert.equal(okProp.ok, true);
  assert.equal(okProp.entity.distanceFromCenter, 25);

  const spentAfterProp = rt.getSnapshot().budget.spent;

  // Beyond radius is rejected without token charge
  const badProp = rt.placeProp(ev.eventId, {
    label: 'Far Pillar',
    position: { x: 126, y: 10, z: -50 },
  });
  assert.equal(badProp.ok, false);
  assert.equal(badProp.error, 'out-of-bounds');
  assert.equal(rt.getSnapshot().budget.spent, spentAfterProp);

  const badActor = rt.spawnActor(ev.eventId, {
    label: 'Far NPC',
    position: { x: 100, y: 40, z: -50 },
  });
  assert.equal(badActor.ok, false);
  assert.equal(badActor.error, 'out-of-bounds');

  const badFx = rt.triggerEffect(ev.eventId, {
    label: 'Far Spark',
    position: { x: 100, y: 10, z: -80 },
  });
  assert.equal(badFx.ok, false);
  assert.equal(badFx.error, 'out-of-bounds');
  assert.equal(rt.getSnapshot().budget.spent, spentAfterProp);
  assert.ok(spentAfterProp > spentAfterCreate);
});

test('prop/NPC/effect placement wires CombatEffectTracker and phase gating', () => {
  const clock = makeClock(500);
  const rt = createStorytellerEventsRuntime({ clock: clock.now, tokenBudget: 100 });
  const ev = rt.createEvent({ title: 'Parade', center: { x: 0, y: 0, z: 0 }, radius: 40 });
  assert.equal(ev.ok, true);
  assert.equal(ev.event.phase, 'draft');

  // Draft allows prop & actor staging, forbids effects until active
  const p1 = rt.placeProp(ev.eventId, { label: 'Float', template: 'object/tangible/storyteller/float.iff' });
  const a1 = rt.spawnActor(ev.eventId, { label: 'Marcher', role: 'entertainer', behavior: 'patrol' });
  const draftFx = rt.triggerEffect(ev.eventId, { label: 'Premature Fireworks' });
  assert.equal(p1.ok, true);
  assert.equal(a1.ok, true);
  assert.equal(draftFx.ok, false);
  assert.equal(draftFx.error, 'event-not-active');

  // Activate -> effects work
  assert.equal(rt.setEventPhase(ev.eventId, 'active').ok, true);
  const locFx = rt.triggerEffect(ev.eventId, {
    label: 'Burst',
    effectType: 'loc',
    effectName: 'clienteffect/firework_01.cef',
    position: { x: 5, y: 2, z: -5 },
    ttlMs: 4000,
  });
  const objFx = rt.triggerEffect(ev.eventId, {
    label: 'Aura',
    effectType: 'object',
    effectName: 'clienteffect/aura.cef',
    targetObjectId: '123456',
    ttlMs: 6000,
  });
  assert.equal(locFx.ok, true);
  assert.equal(objFx.ok, true);
  assert.equal(rt.getSnapshot().activeCombatEffects.length, 2);

  // Removing object effect stops it in CombatEffectTracker
  assert.equal(rt.removeEntity(ev.eventId, objFx.entityId).ok, true);
  assert.equal(rt.getSnapshot().activeCombatEffects.length, 1);

  // Music effect tracks activeMusic
  const musicFx = rt.triggerEffect(ev.eventId, {
    label: 'Cantina Theme',
    effectType: 'music',
    effectName: 'sound/music_cantina.snd',
    loop: true,
  });
  assert.equal(musicFx.ok, true);
  assert.equal(rt.getSnapshot().activeMusic.musicName, 'sound/music_cantina.snd');
  assert.equal(rt.getSnapshot().activeMusic.loop, true);
});

test('deterministic TTL countdowns, pause/resume freeze, read-only preview, and expiry', () => {
  const clock = makeClock(1000);
  const rt = createStorytellerEventsRuntime({ clock: clock.now, tokenBudget: 100 });

  const ev = rt.createEvent({ title: 'Timed Raid', ttlMs: 10_000 });
  assert.equal(ev.ok, true);
  const p = rt.placeProp(ev.eventId, { label: 'Flare', ttlMs: 3_000 });
  assert.equal(p.ok, true);

  // Draft does not tick TTL
  assert.equal(rt.tick(5000).expiredCount, 0);
  assert.equal(rt.getSnapshot(5000).events[0].remainingMs, 10_000);
  assert.equal(rt.getSnapshot(5000).events[0].props[0].remainingMs, 3_000);

  // Activate at t=5000 -> event expires at 15000, prop at 8000
  clock.set(5000);
  assert.equal(rt.setEventPhase(ev.eventId, 'active').ok, true);

  // Read-only snapshot preview at t=9000 does not mutate state
  const preview = rt.getSnapshot(9000);
  assert.equal(preview.events[0].remainingMs, 6000);
  assert.equal(preview.events[0].props[0].expired, true);
  assert.equal(rt.getSnapshot().events[0].props.length, 1);

  // Pause at t=7000 -> remaining: event 8000ms, prop 1000ms
  clock.set(7000);
  assert.equal(rt.setEventPhase(ev.eventId, 'paused').ok, true);
  assert.equal(rt.tick(12_000).expiredCount, 0);
  assert.equal(rt.getSnapshot().events[0].remainingMs, 8000);
  assert.equal(rt.getSnapshot().events[0].props[0].remainingMs, 1000);

  // Resume at t=12000 -> event expires at 20000, prop expires at 13000
  clock.set(12_000);
  assert.equal(rt.setEventPhase(ev.eventId, 'active').ok, true);
  assert.equal(rt.tick(12_999).expiredCount, 0);
  const propExp = rt.tick(13_000);
  assert.equal(propExp.expiredCount, 1);
  assert.deepEqual(propExp.expiredEntities, [p.entityId]);
  assert.equal(rt.getSnapshot().events[0].props.length, 0);

  // Backwards tick is clamped safely and does not resurrect
  const backTick = rt.tick(1000);
  assert.equal(backTick.ok, true);
  assert.equal(backTick.nowMs, 13_000);

  // Event expires at t=20000
  const evExp = rt.tick(20_000);
  assert.equal(evExp.expiredCount, 1);
  assert.deepEqual(evExp.expiredEvents, [ev.eventId]);
  assert.equal(rt.getSnapshot().events[0].phase, 'ended');
  assert.equal(rt.getSnapshot().totals.expiredEvents, 1);
});

test('phase FSM enforces valid transitions and closes cleanly', () => {
  const clock = makeClock(0);
  const rt = createStorytellerEventsRuntime({ clock: clock.now });
  const ev = rt.createEvent({ title: 'FSM Test' });

  // Invalid from draft
  assert.equal(rt.setEventPhase(ev.eventId, 'paused').error, 'invalid-phase-transition');
  assert.equal(rt.setEventPhase(ev.eventId, 'draft').error, 'invalid-phase-transition');
  assert.equal(rt.setEventPhase(ev.eventId, 'bogus').error, 'invalid-phase');

  // draft -> active -> paused -> active -> ended
  assert.equal(rt.setEventPhase(ev.eventId, 'active').ok, true);
  assert.equal(rt.setEventPhase(ev.eventId, 'draft').error, 'invalid-phase-transition');
  assert.equal(rt.setEventPhase(ev.eventId, 'paused').ok, true);
  assert.equal(rt.placeProp(ev.eventId, { label: 'Blocked While Paused' }).error, 'event-not-editable');
  assert.equal(rt.triggerEffect(ev.eventId, { label: 'Blocked While Paused' }).error, 'event-not-active');
  assert.equal(rt.setEventPhase(ev.eventId, 'active').ok, true);
  assert.equal(rt.placeProp(ev.eventId, { label: 'Cleanup Prop' }).ok, true);
  assert.equal(rt.closeEvent(ev.eventId).ok, true);

  // Ended clears entities and forbids further transitions
  assert.equal(rt.getSnapshot().events[0].phase, 'ended');
  assert.equal(rt.getSnapshot().events[0].entityCount, 0);
  assert.equal(rt.setEventPhase(ev.eventId, 'active').error, 'invalid-phase-transition');
  assert.equal(rt.closeEvent(ev.eventId).error, 'already-ended');
});

test('prototype-key, non-finite, bounded cap, deep-freeze, and subscriber guards', () => {
  const clock = makeClock(0);
  const rt = createStorytellerEventsRuntime({
    clock: clock.now,
    maxEvents: 2,
    maxPropsPerEvent: 2,
    maxTotalEntities: 3,
    tokenBudget: 100,
  });

  // Prototype-key guards
  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(rt.createEvent({ id: badKey }).error, 'forbidden-key');
    assert.equal(rt.createEvent({ metadata: { [badKey]: 'x' } }).error, 'forbidden-key');
  }
  const polluted = JSON.parse('{"title":"Evil","__proto__":{"polluted":true}}');
  assert.equal(rt.createEvent(polluted).ok, false);
  assert.equal(({}).polluted, undefined);

  // Non-finite guards
  assert.equal(rt.createEvent({ radius: NaN }).error, 'invalid-radius');
  assert.equal(rt.createEvent({ radius: Infinity }).error, 'invalid-radius');
  assert.equal(rt.createEvent({ center: { x: NaN, y: 0, z: 0 } }).error, 'invalid-position');
  assert.equal(rt.tick(NaN).error, 'invalid-now-ms');
  assert.equal(rt.tick(Infinity).error, 'invalid-now-ms');

  const ev1 = rt.createEvent({ title: 'Cap Event 1', phase: 'active' });
  const ev2 = rt.createEvent({ title: 'Cap Event 2', phase: 'active' });
  assert.equal(ev1.ok, true);
  assert.equal(ev2.ok, true);
  assert.equal(rt.createEvent({ title: 'Cap Event 3' }).error, 'event-limit');

  assert.equal(rt.placeProp(ev1.eventId, { label: 'P1', yaw: NaN }).error, 'non-finite');
  assert.equal(rt.placeProp(ev1.eventId, { label: 'P1', scale: Infinity }).error, 'invalid-scale');
  assert.equal(rt.placeProp(ev1.eventId, { label: 'P1' }).ok, true);
  assert.equal(rt.placeProp(ev1.eventId, { label: 'P2' }).ok, true);
  assert.equal(rt.placeProp(ev1.eventId, { label: 'P3' }).error, 'prop-limit');
  assert.equal(rt.placeProp(ev2.eventId, { label: 'P4' }).ok, true);
  assert.equal(rt.spawnActor(ev2.eventId, { label: 'Over Global' }).error, 'entity-limit');

  // Deep freeze immutability
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.events), true);
  assert.equal(Object.isFrozen(snap.events[0].center), true);
  assert.equal(Object.isFrozen(snap.budget.ledger), true);
  assert.throws(() => { snap.events[0].title = 'mutated'; }, TypeError);
  assert.throws(() => { snap.events[0].center.x = 999; }, TypeError);
  assert.throws(() => { snap.budget.ledger.push({}); }, TypeError);

  // Subscriber isolation & idempotent unsubscribe
  let received = 0;
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe(() => { received += 1; });
  rt.reset();
  assert.equal(received, 1);
  assert.equal(rt.getSnapshot().events.length, 0);
  unsubGood();
  unsubGood(); // idempotent
  unsubBad();
  rt.createEvent({ title: 'After unsub' });
  assert.equal(received, 1);
});

test('mountStorytellerEventsPanel renders tabs, handles interactions, resists XSS, and destroys idempotently', () => {
  const clock = makeClock(100);
  const rt = createStorytellerEventsRuntime({ clock: clock.now, tokenBudget: 50 });
  const doc = makeMockDocument();
  const container = doc.createElement('div');

  const panel = mountStorytellerEventsPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'storyteller-events');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'storyteller-events');
  assert.equal(container.children.length, 1);

  const tabs = findAll(panel.el, (n) => n.getAttribute('role') === 'tab');
  assert.equal(tabs.length, STORYTELLER_PANEL_TABS.length);
  assert.deepEqual(tabs.map((t) => t.textContent), ['Active Events', 'Props & NPCs', 'Token Budget']);

  // Create event with XSS payload
  const xssTitle = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const titleInput = findOne(panel.el, (n) => n.className === 'pse-input-title');
  const createBtn = findOne(panel.el, (n) => n.dataset.action === 'create-event');
  titleInput.value = xssTitle;
  createBtn.dispatchEvent('click');

  assert.equal(rt.getSnapshot().events.length, 1);
  assert.ok(collectText(panel.el).includes(xssTitle));
  assert.equal(findAll(panel.el, (n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);

  // Start event via phase toggle button
  const startBtn = findOne(panel.el, (n) => n.dataset.action === 'phase-toggle' && n.dataset.targetPhase === 'active');
  assert.ok(startBtn);
  startBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().events[0].phase, 'active');

  // Switch to Props & NPCs tab and place prop, spawn NPC, trigger effect
  tabs[1].dispatchEvent('click');
  const labelInput = findOne(panel.el, (n) => n.className === 'pse-input-entity-label');
  labelInput.value = '<b>Stage</b>';
  findOne(panel.el, (n) => n.dataset.action === 'place-prop').dispatchEvent('click');
  labelInput.value = 'Band Leader';
  findOne(panel.el, (n) => n.dataset.action === 'spawn-actor').dispatchEvent('click');
  labelInput.value = 'Spotlight';
  findOne(panel.el, (n) => n.dataset.action === 'trigger-effect').dispatchEvent('click');

  assert.equal(rt.getSnapshot().events[0].entityCount, 3);
  assert.equal(findAll(panel.el, (n) => n.tagName === 'B').length, 0);

  // Out-of-bounds triggers error banner without crashing
  const xInput = findOne(panel.el, (n) => n.className === 'pse-input-x');
  xInput.value = '999';
  findOne(panel.el, (n) => n.dataset.action === 'place-prop').dispatchEvent('click');
  const statusEl = findOne(panel.el, (n) => n.className === 'pse-status');
  assert.equal(statusEl.hidden, false);
  assert.equal(statusEl.dataset.statusKind, 'error');

  // Remove one entity
  const removeBtn = findOne(panel.el, (n) => n.dataset.action === 'remove-entity');
  removeBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().events[0].entityCount, 2);

  // Switch to Token Budget tab
  tabs[2].dispatchEvent('click');
  const progressBar = findOne(panel.el, (n) => n.getAttribute('role') === 'progressbar');
  assert.ok(Number(progressBar.getAttribute('aria-valuenow')) > 0);

  // End event via End button
  tabs[0].dispatchEvent('click');
  const endBtn = findOne(panel.el, (n) => n.dataset.action === 'end-event');
  endBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().events[0].phase, 'ended');

  // Idempotent destroy removes listeners & detaches DOM node
  const prevRoot = panel.el;
  assert.ok(totalListeners(prevRoot) > 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(totalListeners(prevRoot), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
});

test('static hygiene: zero unsafe sinks in public panel and zero Node-only usage', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-storyteller-events.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-storyteller-events.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-storyteller-events.test.js'), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(runtimeSrc), [], 'runtime must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(panelSrc), [], 'panel must have zero Node-only usage');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\s*(?:=|\()|\bnew\s+Function\s*\(/;
  assert.equal(unsafeSinkRe.test(panelSrc), false, 'panel must not use unsafe DOM/JS sinks');
  assert.equal(unsafeSinkRe.test(runtimeSrc), false, 'runtime must not use unsafe DOM/JS sinks');

  assert.equal(/\bMath\.random\s*\(/.test(runtimeSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(panelSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false);
});

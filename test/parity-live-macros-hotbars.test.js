import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  CM_CODES,
  parseObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  MAX_MACRO_DEPTH,
  TOOLBAR_SLOT_COUNT,
  createMacrosHotbarsRuntime,
  parseMacroScript,
} from '../lib/parity/live-macros-hotbars.js';
import { mountMacrosHotbarsPanel } from '../public/parity-macros-hotbars.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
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
    this.listeners.get(event)?.delete(handler);
  }

  click() {
    for (const handler of [...(this.listeners.get('click') ?? [])]) {
      handler({ type: 'click', target: this });
    }
  }

  listenerCount(event) {
    return this.listeners.get(event)?.size ?? 0;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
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

test('constants and parseMacroScript parse slash commands deterministically', () => {
  assert.equal(TOOLBAR_SLOT_COUNT, 24);
  assert.equal(MAX_MACRO_DEPTH, 8);

  const script = [
    '# comment line',
    '/target 555001',
    '/pause 1.5',
    '/ui action toggleInventory',
    '/attack primary',
    '/say "hello; world"',
    '/burstRun fast',
    '/macro followup',
    'plain speech',
  ].join('\n');

  const parsed = parseMacroScript(script);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.count, 8);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.steps), true);

  assert.equal(parsed.steps[0].type, 'target');
  assert.equal(parsed.steps[0].target, '555001');
  assert.equal(parsed.steps[1].type, 'pause');
  assert.equal(parsed.steps[1].seconds, 1.5);
  assert.equal(parsed.steps[1].durationMs, 1500);
  assert.equal(parsed.steps[2].type, 'uiAction');
  assert.equal(parsed.steps[2].action, 'toggleInventory');
  assert.equal(parsed.steps[3].type, 'attack');
  assert.equal(parsed.steps[3].params, 'primary');
  assert.equal(parsed.steps[4].type, 'say');
  assert.equal(parsed.steps[4].text, 'hello; world');
  assert.equal(parsed.steps[5].type, 'command');
  assert.equal(parsed.steps[5].command, 'burstrun');
  assert.equal(parsed.steps[6].type, 'macro');
  assert.equal(parsed.steps[6].macroName, 'followup');
  assert.equal(parsed.steps[7].type, 'say');
  assert.equal(parsed.steps[7].text, 'plain speech');

  // Semicolon separation and invalid pause clamping
  const semi = parseMacroScript('/pause -3; /pause 999; /say ok');
  assert.equal(semi.count, 3);
  assert.equal(semi.steps[0].durationMs, 0);
  assert.equal(semi.steps[1].durationMs, 600_000);
  assert.equal(semi.warnings.length, 2);

  // Non-string script rejected cleanly
  const bad = parseMacroScript(null);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'invalid_script');
  assert.equal(bad.count, 0);
});

test('all 24 toolbar slots across 2 rows and 9 pet toolbar slots work cleanly', () => {
  const rt = createMacrosHotbarsRuntime({ playerId: '9001', targetId: '42' });

  for (let slot = 0; slot < 24; slot += 1) {
    const res = rt.setSlot(0, slot, {
      kind: 'action',
      actionId: `skill_${slot}`,
      label: `S${slot}`,
    });
    assert.equal(res.ok, true);
    assert.equal(res.slot, slot);
  }

  // Out-of-bounds slots rejected
  assert.equal(rt.setSlot(0, -1, { kind: 'action', actionId: 'x' }).ok, false);
  assert.equal(rt.setSlot(0, 24, { kind: 'action', actionId: 'x' }).ok, false);
  assert.equal(rt.setSlot(99, 0, { kind: 'action', actionId: 'x' }).ok, false);
  assert.equal(rt.clearSlot(0, 24), false);

  const snap = rt.getSnapshot();
  assert.equal(snap.slotCount, 24);
  assert.equal(snap.slots.length, 24);
  assert.equal(snap.slots.filter((s) => s.row === 0).length, 12);
  assert.equal(snap.slots.filter((s) => s.row === 1).length, 12);
  assert.equal(snap.slots[0].cmCode, CM_CODES.CM_uiToolbarSlot0);
  assert.equal(snap.slots[11].cmCode, CM_CODES.CM_uiToolbarSlot11);
  assert.equal(snap.slots[12].cmCode, null);

  // Trigger slot 0 and slot 23 and decode binary packet
  const trig0 = rt.triggerSlot(0, 0);
  assert.equal(trig0.ok, true);
  assert.equal(trig0.triggered, true);
  const decoded0 = parseObjControllerMessage(trig0.packet);
  assert.equal(decoded0.code, CM_CODES.CM_commandQueueEnqueue);
  assert.equal(decoded0.payload.commandHash, opcode('skill_0') >>> 0);
  assert.equal(decoded0.payload.targetId, '42');

  const trig23 = rt.triggerSlot(0, 23);
  assert.equal(trig23.ok, true);
  assert.equal(parseObjControllerMessage(trig23.packet).payload.commandHash, opcode('skill_23') >>> 0);

  // Clear slot and verify empty trigger
  assert.equal(rt.clearSlot(0, 5), true);
  assert.equal(rt.triggerSlot(0, 5).code, 'empty_slot');

  // Pet toolbar slots 0..8 map to CM_petToolbarSlot0..8 (1229..1237)
  for (let i = 0; i < 9; i += 1) {
    const petRes = rt.setPetSlot(i, {
      kind: 'action',
      actionId: `pet_cmd_${i}`,
      label: `Pet${i}`,
    });
    assert.equal(petRes.ok, true);
    assert.equal(petRes.cmCode, CM_CODES.CM_petToolbarSlot0 + i);
  }
  assert.equal(rt.setPetSlot(-1, { kind: 'action', actionId: 'bad' }).ok, false);
  assert.equal(rt.setPetSlot(9, { kind: 'action', actionId: 'bad' }).ok, false);

  const snapPet = rt.getSnapshot();
  assert.equal(snapPet.petSlotCount, 9);
  assert.equal(snapPet.petSlots.length, 9);
  assert.equal(snapPet.petSlots[0].cmCode, 1229);
  assert.equal(snapPet.petSlots[8].cmCode, 1237);

  // Clear pet slot with null
  assert.equal(rt.setPetSlot(3, null).cleared, true);
  assert.equal(rt.getSnapshot().petSlots[3].binding, null);
});

test('macro recursion, depth cap, and step-count cap prevent infinite loops', () => {
  const rt = createMacrosHotbarsRuntime();

  // Direct self-recursion
  assert.equal(rt.saveMacro('selfLoop', '/say hi\n/macro selfLoop').ok, true);
  const direct = rt.runMacro('selfLoop');
  assert.equal(direct.ok, false);
  assert.equal(direct.executed, true);
  assert.equal(direct.aborted, true);
  assert.equal(direct.abortReason, 'recursion_detected');
  assert.equal(direct.stepCount, 1);

  // Mutual recursion
  rt.saveMacro('ping', '/say ping\n/macro pong');
  rt.saveMacro('pong', '/say pong\n/macro ping');
  const mutual = rt.runMacro('ping');
  assert.equal(mutual.aborted, true);
  assert.equal(mutual.abortReason, 'recursion_detected');
  assert.equal(mutual.stepCount, 2);

  // Non-cyclic chain exceeding MAX_MACRO_DEPTH (8)
  for (let i = 0; i < 10; i += 1) {
    const next = i < 9 ? `\n/macro chain_${i + 1}` : '';
    rt.saveMacro(`chain_${i}`, `/say step_${i}${next}`);
  }
  const deep = rt.runMacro('chain_0');
  assert.equal(deep.aborted, true);
  assert.equal(deep.abortReason, 'max_depth_exceeded');
  assert.equal(deep.maxDepthReached, MAX_MACRO_DEPTH - 1);

  // Step-count cap
  const many = Array.from({ length: 40 }, (_, i) => `/say msg_${i}`).join('\n');
  rt.saveMacro('spam', many);
  const capped = rt.runMacro('spam', { maxSteps: 10 });
  assert.equal(capped.aborted, true);
  assert.equal(capped.abortReason, 'max_steps_exceeded');
  assert.equal(capped.stepCount, 10);
});

test('buildCommandPacket and macro execution produce valid round-tripping CM_commandQueueEnqueue packets', () => {
  const rt = createMacrosHotbarsRuntime({ playerId: '1001', initialNowMs: 10_000 });

  const pkt = rt.buildCommandPacket('attack', '777888', 'headshot');
  assert.ok(pkt instanceof Uint8Array);
  const parsed = parseObjControllerMessage(pkt);
  assert.equal(parsed.code, CM_CODES.CM_commandQueueEnqueue);
  assert.equal(parsed.name, 'CM_commandQueueEnqueue');
  assert.equal(parsed.target, '1001');
  assert.equal(parsed.decoded, true);
  assert.equal(parsed.payload.sequenceId, 1);
  assert.equal(parsed.payload.commandHash, opcode('attack') >>> 0);
  assert.equal(parsed.payload.targetId, '777888');
  assert.equal(parsed.payload.params, 'headshot');

  // Invalid command and targetId rejected
  assert.throws(() => rt.buildCommandPacket('', '1', ''), TypeError);
  assert.throws(() => rt.buildCommandPacket('__proto__', '1', ''), TypeError);
  assert.throws(() => rt.buildCommandPacket('attack', 'not-an-id', ''), TypeError);

  // Macro plan packets round-trip cleanly
  rt.saveMacro('opener', '/target 555666\n/pause 1.25\n/ui action toggleCombat\n/attack\n/say Engaging!');
  const run = rt.runMacro('opener');
  assert.equal(run.ok, true);
  assert.equal(run.aborted, false);
  assert.equal(run.totalDurationMs, 1250);
  assert.equal(run.stepCount, 5);
  assert.equal(run.packets.length, 3);

  const decodedTarget = parseObjControllerMessage(run.packets[0]);
  const decodedAttack = parseObjControllerMessage(run.packets[1]);
  const decodedSay = parseObjControllerMessage(run.packets[2]);
  assert.equal(decodedTarget.payload.commandHash, opcode('target') >>> 0);
  assert.equal(decodedTarget.payload.targetId, '555666');
  assert.equal(decodedAttack.payload.commandHash, opcode('attack') >>> 0);
  assert.equal(decodedAttack.payload.targetId, '555666');
  assert.equal(decodedSay.payload.commandHash, opcode('say') >>> 0);
  assert.equal(decodedSay.payload.params, 'Engaging!');

  // Sequence numbers strictly monotonic across packets
  assert.ok(decodedTarget.payload.sequenceId < decodedAttack.payload.sequenceId);
  assert.ok(decodedAttack.payload.sequenceId < decodedSay.payload.sequenceId);

  // Reset restores initial state and sequence counter
  rt.reset();
  const afterReset = rt.getSnapshot();
  assert.equal(afterReset.macros.length, 0);
  assert.equal(afterReset.sequence, 1);
  assert.equal(afterReset.lastRun, null);
  assert.equal(afterReset.slots.every((s) => s.binding === null), true);
  assert.equal(afterReset.petSlots.every((s) => s.binding === null), true);
});

test('prototype-key safety rejects __proto__, constructor, and prototype across all entrypoints', () => {
  const rt = createMacrosHotbarsRuntime();
  const badKeys = ['__proto__', 'constructor', 'prototype'];

  for (const key of badKeys) {
    assert.equal(rt.saveMacro(key, '/say nope').ok, false);
    assert.equal(rt.deleteMacro(key).ok, false);
    assert.equal(rt.runMacro(key).ok, false);
    assert.equal(rt.setSlot(0, 0, { kind: 'action', actionId: key }).ok, false);
    assert.equal(rt.setSlot(0, 0, { kind: 'item', itemKey: key }).ok, false);
    assert.equal(rt.setSlot(0, 0, { kind: 'macro', macroName: key }).ok, false);
    assert.equal(rt.setPetSlot(0, { kind: 'action', actionId: key }).ok, false);

    const parsed = parseMacroScript(`/macro ${key}`);
    assert.equal(parsed.steps[0].type, 'invalid');
    assert.equal(parsed.warnings.length, 1);
  }

  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
  assert.equal(rt.getSnapshot().macros.length, 0);
  assert.equal(Object.isFrozen(rt.getSnapshot()), true);
});

test('static sink check confirms zero unsafe DOM or dynamic code execution sinks', () => {
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-macros-hotbars.js'), 'utf8');
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-macros-hotbars.js'), 'utf8');
  const forbidden = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];

  for (const re of forbidden) {
    assert.equal(re.test(panelSrc), false, `public/parity-macros-hotbars.js matched forbidden sink ${re}`);
    assert.equal(re.test(runtimeSrc), false, `lib/parity/live-macros-hotbars.js matched forbidden sink ${re}`);
  }
});

test('mountMacrosHotbarsPanel renders 24-slot 2-row toolbar, pet toolbar, macro editor, updates, and destroys cleanly', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createMacrosHotbarsRuntime({ playerId: '42', targetId: '99' });

  rt.setSlot(0, 0, { kind: 'action', actionId: 'attack', label: 'Attack' });
  rt.setPetSlot(0, { kind: 'action', actionId: 'petFollow', label: 'Follow' });

  const mounted = mountMacrosHotbarsPanel(container, rt, { document: doc });
  assert.equal(mounted.el.dataset.parityFeature, 'macros-hotbars');
  assert.equal(container.children.length, 1);

  const row0Buttons = mounted.el.findAll((el) => el.dataset.row === '0' && el.tagName === 'BUTTON');
  const row1Buttons = mounted.el.findAll((el) => el.dataset.row === '1' && el.tagName === 'BUTTON');
  const petButtons = mounted.el.findAll((el) => el.dataset.petSlot !== undefined);
  assert.equal(row0Buttons.length, 12);
  assert.equal(row1Buttons.length, 12);
  assert.equal(petButtons.length, 9);
  assert.match(row0Buttons[0].textContent, /Attack/);
  assert.match(petButtons[0].textContent, /Follow/);

  // Save and run macro via UI controls
  const nameInput = mounted.el.findAll((el) => el.dataset.role === 'macro-name')[0];
  const scriptInput = mounted.el.findAll((el) => el.dataset.role === 'macro-script')[0];
  const saveBtn = mounted.el.findAll((el) => el.dataset.action === 'save-macro')[0];
  const runBtn = mounted.el.findAll((el) => el.dataset.action === 'run-macro')[0];

  nameInput.value = 'greet';
  scriptInput.value = '/pause 0.5\n/say Hello galaxy';
  saveBtn.click();

  const savedItems = mounted.el.findAll((el) => el.dataset.macroName === 'greet' && el.tagName === 'LI');
  assert.equal(savedItems.length, 1);

  runBtn.click();
  const planSummary = mounted.el.findAll((el) => el.dataset.role === 'plan-summary')[0];
  assert.match(planSummary.textContent, /greet/);
  assert.match(planSummary.textContent, /2 steps/);

  // Trigger current slot button invokes runtime
  const currentRow0Buttons = mounted.el.findAll((el) => el.dataset.row === '0' && el.tagName === 'BUTTON');
  currentRow0Buttons[0].click();
  assert.equal(rt.getSnapshot().lastTrigger?.actionId, 'attack');

  // Delete macro via saved item delete button
  const delBtn = mounted.el.findAll((el) => el.dataset.action === 'delete-macro')[0];
  delBtn.click();
  assert.equal(rt.getSnapshot().macros.length, 0);

  // Destroy detaches, unsubscribes, clears listeners, and stops future updates
  mounted.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(saveBtn.listenerCount('click'), 0);
  assert.equal(runBtn.listenerCount('click'), 0);

  const summaryEl = mounted.el.findAll((el) => el.dataset.role === 'summary')[0];
  const before = summaryEl.textContent;
  mounted.update(rt.getSnapshot());
  rt.saveMacro('afterDestroy', '/say ignored');
  assert.equal(summaryEl.textContent, before);

  // Second destroy is a safe no-op
  mounted.destroy();
});

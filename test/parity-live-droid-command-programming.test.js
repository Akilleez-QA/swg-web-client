import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LoginError, opcode } from '../lib/login.js';
import {
  CONTROLLER_WAVE5_CODES,
  encodeDroidCommandProgramming,
  parseDroidCommandProgramming,
} from '../lib/parity/controller-wave5.js';
import { SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import {
  getParityControllerOwner,
  parseParityControllerPayload,
} from '../lib/parity/index.js';
import {
  DEFAULT_DROID_PHRASES,
  DROID_COMMAND_PROGRAMMING_CODE,
  DROID_COMMAND_PROGRAMMING_LIMITS,
  DROID_COMMAND_PROGRAMMING_NAME,
  DROID_COMMAND_PROGRAMMING_OWNER,
  createDroidCommandProgrammingRuntime,
} from '../lib/parity/live-droid-command-programming.js';
import { mountDroidCommandProgrammingPanel } from '../public/parity-droid-command-programming.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const OBJ_CONTROLLER_MESSAGE_OPCODE = opcode('ObjControllerMessage');

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.maxLength = 0;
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

  dispatch(event) {
    for (const handler of [...(this.listeners.get(event) ?? [])]) {
      handler({ type: event, target: this });
    }
  }

  click() {
    this.dispatch('click');
  }

  totalListeners() {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    for (const child of this.children) count += child.totalListeners();
    return count;
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.findAll(predicate, out);
    return out;
  }

  findByRole(role) {
    return this.findAll((node) => node.getAttribute('data-role') === role)[0] ?? null;
  }

  findAllByRole(role) {
    return this.findAll((node) => node.getAttribute('data-role') === role);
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

function makeObjControllerEnvelope(code, payload, { flags = 0x23, target = 2000n, value = 0 } = {}) {
  const header = new Uint8Array(26);
  const view = new DataView(header.buffer);
  view.setUint16(0, 5, true);
  view.setUint32(2, OBJ_CONTROLLER_MESSAGE_OPCODE, true);
  view.setUint32(6, flags, true);
  view.setInt32(10, code, true);
  view.setBigInt64(14, BigInt(target), true);
  view.setFloat32(22, value, true);
  const out = new Uint8Array(header.byteLength + payload.byteLength);
  out.set(header, 0);
  out.set(payload, header.byteLength);
  return out;
}

function assertDeepFrozen(value, path = 'root', seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} must be frozen`);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDeepFrozen(value[i], `${path}[${i}]`, seen);
    }
    return;
  }
  for (const key of Object.keys(value)) {
    assertDeepFrozen(value[key], `${path}.${key}`, seen);
  }
}

test('wires CM_droidCommandProgramming (1078) metadata, owner, SAFE_KEY_RE, and DroidCommandModel', () => {
  assert.equal(DROID_COMMAND_PROGRAMMING_CODE, CONTROLLER_WAVE5_CODES.CM_droidCommandProgramming);
  assert.equal(DROID_COMMAND_PROGRAMMING_CODE, 1078);
  assert.equal(DROID_COMMAND_PROGRAMMING_NAME, 'CM_droidCommandProgramming');
  assert.equal(DROID_COMMAND_PROGRAMMING_OWNER, getParityControllerOwner(1078));
  assert.equal(DROID_COMMAND_PROGRAMMING_OWNER, 'controller-wave5');
  assert.ok(DEFAULT_DROID_PHRASES.length >= 4);

  const rt = createDroidCommandProgrammingRuntime({ clock: () => 100 });
  assert.equal(Object.isFrozen(rt), true);
  const snap = rt.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.code, 1078);
  assert.equal(snap.type, 'CM_droidCommandProgramming');
  assert.equal(snap.owner, 'controller-wave5');
  assert.equal(snap.slotCount, DROID_COMMAND_PROGRAMMING_LIMITS.maxSlots);
  assert.equal(snap.model.stored, true);
  for (const slot of snap.slots) {
    assert.equal(SAFE_KEY_RE.test(slot.key), true, `slot key ${slot.key} must match SAFE_KEY_RE`);
  }
});

test('real binary CM_droidCommandProgramming (1078) round-trip via raw payload and ObjControllerMessage envelope', () => {
  let now = 1000;
  const rt = createDroidCommandProgrammingRuntime({ clock: () => now });

  const wirePayload = encodeDroidCommandProgramming({
    commands: ['/follow', '/stay', '/guard'],
    chipsToAdd: ['1001', '1002'],
    chipsToRemove: ['1003'],
    droidControlDevice: '2000',
  });
  const applied = rt.applyPacket(Uint8Array.from(wirePayload));
  assert.equal(applied.ok, true);
  assert.equal(applied.code, 1078);
  assert.equal(applied.commandCount, 3);
  assert.equal(applied.droidControlDevice, '2000');

  const snap1 = rt.getSnapshot();
  assertDeepFrozen(snap1);
  assert.equal(snap1.droidControlDevice, '2000');
  assert.deepEqual(snap1.commands, ['/follow', '/stay', '/guard']);
  assert.deepEqual(snap1.chipsToAdd, ['1001', '1002']);
  assert.deepEqual(snap1.chipsToRemove, ['1003']);
  assert.equal(snap1.model.stored, false);
  assert.equal(snap1.model.commands.length, 3);

  const built = rt.buildProgrammingPacket('2000');
  assert.equal(built instanceof Uint8Array, true);
  assert.deepEqual(parseDroidCommandProgramming(built), {
    code: 1078,
    type: 'CM_droidCommandProgramming',
    commands: ['/follow', '/stay', '/guard'],
    chipsToAdd: ['1001', '1002'],
    chipsToRemove: ['1003'],
    droidControlDevice: '2000',
  });
  assert.deepEqual(parseParityControllerPayload(1078, built), {
    code: 1078,
    type: 'CM_droidCommandProgramming',
    commands: ['/follow', '/stay', '/guard'],
    chipsToAdd: ['1001', '1002'],
    chipsToRemove: ['1003'],
    droidControlDevice: '2000',
  });

  // ObjControllerMessage 26-byte envelope round-trip
  now = 2000;
  const secondPayload = encodeDroidCommandProgramming({
    commands: ['/attack', '/patrol'],
    chipsToAdd: ['3001'],
    chipsToRemove: [],
    droidControlDevice: '4000',
  });
  const env = makeObjControllerEnvelope(1078, secondPayload, { target: 4000n });
  const envRes = rt.applyPacket(env);
  assert.equal(envRes.ok, true);
  assert.deepEqual(rt.getSnapshot().commands, ['/attack', '/patrol']);
  assert.equal(rt.getSnapshot().droidControlDevice, '4000');

  // Wrong opcode inside ObjControllerMessage envelope
  const wrongEnv = makeObjControllerEnvelope(1080, new Uint8Array(8), { target: 4000n });
  assert.equal(rt.applyPacket(wrongEnv).code, 'wrong_opcode');

  // Truncated / malformed / non-Uint8Array packets
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])).code, 'protocol_error');
  assert.equal(rt.applyPacket(new Uint8Array(0)).code, 'invalid_packet');
  assert.equal(rt.applyPacket('not-bytes').code, 'invalid_packet');
  assert.equal(rt.applyPacket(null).code, 'invalid_packet');

  // Trailing garbage byte
  const trailing = new Uint8Array(secondPayload.byteLength + 1);
  trailing.set(secondPayload, 0);
  trailing[secondPayload.byteLength] = 0xff;
  assert.equal(rt.applyPacket(trailing).code, 'protocol_error');

  // State remains intact after rejected packets
  assert.deepEqual(rt.getSnapshot().commands, ['/attack', '/patrol']);
});

test('slot selection, phrase/memory/duplicate/unsafe/prototype-key/non-finite guards, and reset', () => {
  const rt = createDroidCommandProgrammingRuntime({
    slotCount: 4,
    maxMemoryBytes: 24,
    maxHistory: 3,
    clock: () => 50,
  });

  // selectSlot validation
  assert.equal(rt.selectSlot(2).ok, true);
  assert.equal(rt.getSnapshot().selectedSlot, 2);
  assert.equal(rt.selectSlot(-1).ok, false);
  assert.equal(rt.selectSlot(4).ok, false);
  assert.equal(rt.selectSlot(1.5).ok, false);
  assert.equal(rt.selectSlot(NaN).ok, false);
  assert.equal(rt.selectSlot(Infinity).ok, false);
  assert.equal(rt.selectSlot('0').ok, false);

  // assignPhrase + UTF-8 memory accounting
  assert.equal(rt.assignPhrase(0, '/follow').ok, true); // 7 bytes
  assert.equal(rt.assignPhrase(1, '/stay').ok, true);   // 5 bytes (total 12)
  assert.equal(rt.getSnapshot().usedMemoryBytes, 12);
  assert.equal(rt.getSnapshot().remainingMemoryBytes, 12);

  // Duplicate phrase guard (case-insensitive) across different slots
  assert.equal(rt.assignPhrase(2, '/FOLLOW').code, 'duplicate_phrase');
  // Same-slot reassignment allowed
  assert.equal(rt.assignPhrase(0, '/follow').ok, true);

  // Unsafe phrase guards
  for (const bad of [
    '',
    '   ',
    '<script>alert(1)</script>',
    'javascript:void(0)',
    'bad\u0000cmd',
    'bidi\u202Ecmd',
    '\ud800lone',
    '__proto__',
    'constructor',
    'prototype',
  ]) {
    const res = rt.assignPhrase(2, bad);
    assert.equal(res.ok, false, `Expected rejection for phrase: ${JSON.stringify(bad)}`);
  }

  // Memory budget exceeded atomically
  const tooBig = rt.assignPhrase(2, '/extremelylongcommand'); // 21 bytes + 12 = 33 > 24
  assert.equal(tooBig.code, 'memory_exceeded');
  assert.equal(rt.getSnapshot().slots[2].occupied, false);
  assert.equal(rt.getSnapshot().usedMemoryBytes, 12);

  // Multi-byte UTF-8 byte counting (3 bytes per char: 'é' is 2 bytes)
  assert.equal(rt.assignPhrase(2, 'éééé').ok, true); // 8 bytes (total 20)
  assert.equal(rt.getSnapshot().usedMemoryBytes, 20);
  assert.equal(rt.assignPhrase(3, 'ééé').code, 'memory_exceeded'); // +6 = 26 > 24

  // clearSlot frees memory & syncs DroidCommandModel
  assert.equal(rt.clearSlot(1).ok, true);
  assert.equal(rt.getSnapshot().usedMemoryBytes, 15);
  assert.equal(rt.getSnapshot().model.commands.length, 2);

  // applyMessage prototype-key & shape guards
  const protoObj = JSON.parse('{"__proto__":{},"code":1078,"commands":[],"chipsToAdd":[],"chipsToRemove":[],"droidControlDevice":"1"}');
  assert.equal(rt.applyMessage(protoObj).code, 'invalid_message');
  assert.equal(rt.applyMessage({ code: 999, commands: [], chipsToAdd: [], chipsToRemove: [], droidControlDevice: '1' }).code, 'wrong_opcode');
  assert.equal(rt.applyMessage({ code: 1078, type: 'WrongType', commands: [], chipsToAdd: [], chipsToRemove: [], droidControlDevice: '1' }).code, 'wrong_type');
  assert.equal(rt.applyMessage({ code: 1078, commands: new Array(1), chipsToAdd: [], chipsToRemove: [], droidControlDevice: '1' }).code, 'invalid_commands');
  assert.equal(rt.applyMessage({ code: 1078, commands: ['a', 'b', 'c', 'd', 'e'], chipsToAdd: [], chipsToRemove: [], droidControlDevice: '1' }).code, 'slot_overflow');
  assert.equal(rt.applyMessage({ code: 1078, commands: ['/ok'], chipsToAdd: ['0'], chipsToRemove: [], droidControlDevice: '1' }).code, 'invalid_chip_id');
  assert.equal(rt.applyMessage({ code: 1078, commands: ['/ok'], chipsToAdd: [], chipsToRemove: [], droidControlDevice: NaN }).code, 'invalid_droid_id');

  // Envelope form { code: 1078, payload }
  assert.equal(rt.applyMessage({
    code: 1078,
    payload: {
      commands: ['/guard'],
      chipsToAdd: ['77'],
      chipsToRemove: [],
      droidControlDevice: '88',
    },
  }).ok, true);
  assert.deepEqual(rt.getSnapshot().commands, ['/guard']);

  // History bounded cap
  assert.ok(rt.getSnapshot().history.length <= 3);

  // buildProgrammingPacket error guards
  assert.throws(() => rt.buildProgrammingPacket(0), LoginError);
  assert.throws(() => rt.buildProgrammingPacket(-5), LoginError);
  assert.throws(() => rt.buildProgrammingPacket(NaN), LoginError);
  assert.throws(() => rt.buildProgrammingPacket('abc'), LoginError);
  assert.throws(() => rt.buildProgrammingPacket('88', new Array(2)), LoginError);
  assert.throws(() => rt.buildProgrammingPacket('88', ['/dup', '/DUP']), LoginError);
  assert.throws(() => rt.buildProgrammingPacket('88', ['<script>']), LoginError);
  assert.throws(() => rt.buildProgrammingPacket('88', { commands: ['/ok'], chipsToAdd: ['notanid'] }), LoginError);

  const customPacket = rt.buildProgrammingPacket('999', [
    { phrase: '/heal', chipId: '500' },
    '/repair',
  ]);
  assert.deepEqual(parseDroidCommandProgramming(customPacket), {
    code: 1078,
    type: 'CM_droidCommandProgramming',
    commands: ['/heal', '/repair'],
    chipsToAdd: ['500'],
    chipsToRemove: [],
    droidControlDevice: '999',
  });

  // Subscribe isolation and error handling
  const seenRevisions = [];
  const unsubBad = rt.subscribe(() => {
    throw new Error('boom');
  });
  const unsubGood = rt.subscribe((s) => seenRevisions.push(s.revision));
  assert.equal(rt.assignPhrase(1, '/stay').ok, true);
  assert.equal(seenRevisions.length, 1);
  unsubGood();
  unsubGood(); // idempotent
  unsubBad();
  assert.equal(rt.assignPhrase(2, '/patrol').ok, true);
  assert.equal(seenRevisions.length, 1);

  // Reset
  const resetSnap = rt.reset();
  assertDeepFrozen(resetSnap);
  assert.equal(resetSnap.occupiedCount, 0);
  assert.equal(resetSnap.droidControlDevice, null);
  assert.equal(resetSnap.usedMemoryBytes, 0);
  assert.equal(resetSnap.history.length, 0);
  assert.equal(resetSnap.model.stored, true);
  assert.equal(resetSnap.model.commands.length, 0);
});

test('mock-DOM mount, slot editing, Commit/Clear, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createDroidCommandProgrammingRuntime({
    slotCount: 4,
    droidControlDevice: '2000',
    clock: () => 25,
  });

  const committed = [];
  const panel = mountDroidCommandProgrammingPanel(container, rt, {
    document: doc,
    onCommit: (bytes, snap) => committed.push({ bytes, snap }),
  });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'droid-command-programming');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'droid-command-programming');
  assert.equal(panel.el.parentNode, container);

  const slotButtons = panel.el.findAllByRole('slot-item');
  assert.equal(slotButtons.length, 4);

  // Select slot 1 (index 1) and save phrase
  slotButtons[1].click();
  assert.equal(rt.getSnapshot().selectedSlot, 1);

  const input = panel.el.findByRole('phrase-input');
  const saveBtn = panel.el.findByRole('save-slot-btn');
  const clearBtn = panel.el.findByRole('clear-slot-btn');
  const commitBtn = panel.el.findByRole('commit-btn');
  const statusEl = panel.el.findByRole('status-message');

  input.value = '/follow';
  saveBtn.click();
  assert.deepEqual(rt.getSnapshot().commands, ['/follow']);
  assert.equal(panel.el.findAllByRole('slot-item')[1].getAttribute('data-occupied'), 'true');
  assert.match(statusEl.textContent, /Saved slot #2/);

  // Commit produces real CM_droidCommandProgramming binary
  commitBtn.click();
  assert.equal(committed.length, 1);
  assert.equal(committed[0].bytes instanceof Uint8Array, true);
  assert.deepEqual(parseDroidCommandProgramming(committed[0].bytes), {
    code: 1078,
    type: 'CM_droidCommandProgramming',
    commands: ['/follow'],
    chipsToAdd: [],
    chipsToRemove: [],
    droidControlDevice: '2000',
  });
  assert.match(statusEl.textContent, /Committed CM_droidCommandProgramming \(1078\)/);

  // Clear slot
  clearBtn.click();
  assert.equal(rt.getSnapshot().occupiedCount, 0);
  assert.equal(input.value, '');

  // Commit without device ID displays error cleanly without throwing
  rt.reset();
  commitBtn.click();
  assert.equal(statusEl.getAttribute('data-ok'), 'false');

  // XSS safety: direct update(snapshot) with hostile strings renders strictly via textContent
  const xssSnap = {
    ...rt.getSnapshot(),
    droidControlDevice: '<img src=x onerror=alert(1)>',
    slots: [
      {
        index: 0,
        key: 'slot_0',
        phrase: '<script>alert("xss")</script>',
        byteLength: 29,
        occupied: true,
        selected: true,
      },
    ],
    lastError: '<svg onload=alert(1)>',
  };
  panel.update(xssSnap);
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT').length, 0);
  assert.equal(panel.el.findAll((n) => n.tagName === 'IMG').length, 0);
  assert.equal(panel.el.findAll((n) => n.tagName === 'SVG').length, 0);
  assert.equal(panel.el.findByRole('device-badge').textContent, 'Device: <img src=x onerror=alert(1)>');
  assert.equal(statusEl.textContent, '<svg onload=alert(1)>');

  // Idempotent destroy removes listeners, detaches element, and ignores subsequent calls
  assert.ok(panel.el.totalListeners() > 0);
  panel.destroy();
  assert.equal(panel.el.totalListeners(), 0);
  assert.equal(panel.el.parentNode, null);
  panel.destroy();
  panel.update(rt.getSnapshot());
  saveBtn.click();
  clearBtn.click();
  commitBtn.click();
  assert.equal(rt.getSnapshot().occupiedCount, 0);
});

test('static hygiene: zero Node imports, zero Buffer, zero unsafe sinks, zero forbidden terms', () => {
  const runtimePath = join(REPO_ROOT, 'lib/parity/live-droid-command-programming.js');
  const uiPath = join(REPO_ROOT, 'public/parity-droid-command-programming.js');
  const testPath = join(REPO_ROOT, 'test/parity-live-droid-command-programming.test.js');

  const runtimeSrc = readFileSync(runtimePath, 'utf8');
  const uiSrc = readFileSync(uiPath, 'utf8');
  const testSrc = readFileSync(testPath, 'utf8');
  const bannedWordRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');

  for (const [label, src] of [
    ['lib/parity/live-droid-command-programming.js', runtimeSrc],
    ['public/parity-droid-command-programming.js', uiSrc],
  ]) {
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${label} must not import node:*`);
    assert.equal(/\bimport\s*\(\s*['"]node:/.test(src), false, `${label} must not dynamically import node:*`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(scanNodeOnlyUsage(src).length, 0, `${label} must pass scanNodeOnlyUsage`);
    assert.equal(bannedWordRe.test(src), false, `${label} must not contain banned term`);
  }

  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(uiSrc), false, `public/parity-droid-command-programming.js matched unsafe sink ${re}`);
    assert.equal(re.test(runtimeSrc), false, `lib/parity/live-droid-command-programming.js matched unsafe sink ${re}`);
  }

  const randomRe = new RegExp(`\\b${'Math' + '.random'}\\s*\\(`);
  assert.equal(randomRe.test(testSrc), false, 'test must not use non-deterministic RNG');
  assert.equal(bannedWordRe.test(testSrc), false, 'test must not contain banned term');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  encodeAINodeInfo,
  encodeAIPathInfo,
  encodeCloseHolocronMessage,
  encodeCreateClientPathMessage,
  encodeDebugTransformMessage,
  encodeDestroyClientPathMessage,
  encodeGodClientSaveBuildoutArea,
  encodeNewbieTutorialEnableHudElement,
  encodeNewbieTutorialHighlightUIElement,
  encodeNewbieTutorialRequest,
  encodeNewbieTutorialSetToolbarElement,
  encodeOpenHolocronToPageMessage,
  parseNewbieTutorialRequest,
} from '../lib/parity/tutorial-holocron-messages.js';
import {
  DEFAULT_LIMITS,
  HOLOCRON_TUTORIAL_MESSAGE_NAMES,
  TUTORIAL_HUD_ELEMENTS,
  createHolocronTutorialRuntime,
} from '../lib/parity/live-holocron-tutorial.js';
import { mountHolocronTutorialPanel } from '../public/parity-holocron-tutorial.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function encodePlayCutSceneMessage(cutSceneName) {
  const text = Buffer.from(cutSceneName, 'utf8');
  const header = Buffer.alloc(8);
  header.writeUInt16LE(2, 0);
  header.writeUInt32LE(opcode('PlayCutSceneMessage'), 2);
  header.writeUInt16LE(text.length, 6);
  return Buffer.concat([header, text]);
}

function encodeUnknownOpcodePacket() {
  const buf = Buffer.alloc(6);
  buf.writeUInt16LE(1, 0);
  buf.writeUInt32LE(0xdeadbeef, 2);
  return buf;
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.hidden = false;
    this.disabled = false;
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
    if (this.disabled) return;
    for (const handler of [...(this.listeners.get('click') ?? [])]) {
      handler({ type: 'click', target: this });
    }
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

  allText() {
    const parts = [];
    if (this.textContent) parts.push(this.textContent);
    for (const child of this.children) parts.push(child.allText());
    return parts.join(' ');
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

test('runtime exports expected frozen surface and deeply frozen null-proto snapshots', () => {
  assert.ok(Object.isFrozen(DEFAULT_LIMITS));
  assert.ok(Object.isFrozen(HOLOCRON_TUTORIAL_MESSAGE_NAMES));
  assert.ok(HOLOCRON_TUTORIAL_MESSAGE_NAMES.includes('OpenHolocronToPageMessage'));
  assert.ok(HOLOCRON_TUTORIAL_MESSAGE_NAMES.includes('PlayCutSceneMessage'));
  assert.deepEqual([...TUTORIAL_HUD_ELEMENTS], ['chatbox', 'hambar', 'toolbar', 'buttonbar']);

  const rt = createHolocronTutorialRuntime();
  assert.ok(Object.isFrozen(rt));
  for (const name of [
    'applyPacket',
    'applyMessage',
    'openPage',
    'closeHolocron',
    'setHudEnabled',
    'highlightElement',
    'setToolbarElement',
    'skipCutscene',
    'buildTutorialRequest',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof rt[name], 'function', `missing method ${name}`);
  }

  const snap = rt.getSnapshot();
  assert.ok(Object.isFrozen(snap));
  assert.ok(Object.isFrozen(snap.holocron));
  assert.ok(Object.isFrozen(snap.cutscenes));
  assert.equal(Object.getPrototypeOf(snap.hudElements), null);
  assert.equal(Object.getPrototypeOf(snap.highlightMap), null);
  assert.equal(Object.getPrototypeOf(snap.toolbarSlots), null);
  assert.equal(Object.getPrototypeOf(snap.aiNodes), null);
  assert.equal(Object.getPrototypeOf(snap.aiPaths), null);
  assert.throws(() => { snap.holocron.open = true; }, TypeError);
  assert.throws(() => { snap.tutorialSteps.push({}); }, TypeError);
});

test('real binary wire codec round-trip across all holocron, tutorial, debug transform, and cutscene messages', () => {
  const rt = createHolocronTutorialRuntime();

  assert.equal(rt.applyPacket(encodeOpenHolocronToPageMessage({ page: 'combat_basics' })).applied, true);
  assert.equal(rt.getSnapshot().holocron.open, true);
  assert.equal(rt.getSnapshot().holocron.page, 'combat_basics');

  assert.equal(rt.applyPacket(encodeCloseHolocronMessage()).applied, true);
  assert.equal(rt.getSnapshot().holocron.open, false);
  assert.equal(rt.getSnapshot().holocron.page, null);

  assert.equal(rt.applyPacket(encodeNewbieTutorialRequest({ request: 'open_inventory' })).applied, true);
  assert.equal(rt.getSnapshot().lastRequest, 'open_inventory');
  assert.equal(rt.getSnapshot().tutorialSteps.length, 1);

  const outbound = rt.buildTutorialRequest('equip_weapon');
  assert.ok(outbound instanceof Uint8Array);
  assert.equal(Buffer.isBuffer(outbound), false);
  assert.deepEqual(parseNewbieTutorialRequest(outbound), {
    type: 'NewbieTutorialRequest',
    request: 'equip_weapon',
  });
  assert.equal(rt.getSnapshot().lastRequest, 'equip_weapon');
  assert.equal(rt.applyPacket(outbound).applied, true);

  assert.equal(rt.applyPacket(encodeNewbieTutorialEnableHudElement({
    name: 'all',
    enable: false,
    blinkTime: 2.5,
  })).applied, true);
  for (const el of TUTORIAL_HUD_ELEMENTS) {
    assert.deepEqual(rt.getSnapshot().hudElements[el], { enabled: false, blinkTime: 2.5 });
  }

  assert.equal(rt.applyPacket(encodeNewbieTutorialHighlightUIElement({
    time: 4.0,
    widgetPath: '/MainHud/Toolbar/Slot0',
  })).applied, true);
  assert.equal(rt.getSnapshot().highlights.length, 1);
  assert.equal(rt.getSnapshot().highlights[0].element, '/MainHud/Toolbar/Slot0');
  assert.equal(rt.getSnapshot().highlights[0].time, 4.0);
  assert.equal(rt.getSnapshot().highlights[0].source, 'wire');

  assert.equal(rt.applyPacket(encodeNewbieTutorialSetToolbarElement({
    slot: 3,
    commandName: 'attack',
    object: '1000000000001',
  })).applied, true);
  assert.deepEqual(rt.getSnapshot().toolbarSlots['3'], {
    slot: 3,
    commandName: 'attack',
    object: '1000000000001',
  });

  // Subarray with non-zero byteOffset
  const rawTransform = encodeDebugTransformMessage({
    transform: {
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      position: { x: 10.5, y: 20.25, z: -5.0 },
    },
    cellId: '42',
  });
  const padded = Buffer.concat([Buffer.from([0xaa, 0xbb, 0xcc]), rawTransform, Buffer.from([0xdd])]);
  const view = new Uint8Array(padded.buffer, padded.byteOffset + 3, rawTransform.length);
  assert.equal(rt.applyPacket(view).applied, true);
  assert.deepEqual(rt.getSnapshot().debugTransform, {
    cellId: '42',
    transform: {
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      position: { x: 10.5, y: 20.25, z: -5 },
    },
  });
  assert.equal(rt.getSnapshot().transformHistory.length, 1);

  assert.equal(rt.applyPacket(encodeCreateClientPathMessage({
    pointList: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }],
  })).applied, true);
  assert.equal(rt.getSnapshot().clientPath.length, 2);

  assert.equal(rt.applyPacket(encodeDestroyClientPathMessage()).applied, true);
  assert.equal(rt.getSnapshot().clientPath.length, 0);

  assert.equal(rt.applyPacket(encodeAINodeInfo({
    nodeId: 7,
    location: { x: 1, y: 0, z: 2 },
    parent: 0,
    children: [8],
    siblings: [],
    nodeType: 1,
    level: 2,
  })).applied, true);
  assert.equal(rt.getSnapshot().aiNodes['7'].nodeId, 7);

  assert.equal(rt.applyPacket(encodeAIPathInfo({
    objectId: '9001',
    nodes: [{ node: 7, state: 3 }],
  })).applied, true);
  assert.equal(rt.getSnapshot().aiPaths['9001'][0].node, 7);

  assert.equal(rt.applyPacket(encodeGodClientSaveBuildoutArea({
    scene: 'tatooine',
    area: 'mos_eisley',
    serverRows: [],
    clientRows: [],
  })).applied, true);
  assert.equal(rt.getSnapshot().lastBuildoutSave.scene, 'tatooine');

  assert.equal(rt.applyPacket(encodePlayCutSceneMessage('intro_flyby')).applied, true);
  assert.equal(rt.getSnapshot().cutscenes.active.cutSceneName, 'intro_flyby');

  // Unknown & malformed packets
  assert.deepEqual(rt.applyPacket(encodeUnknownOpcodePacket()), { applied: false, reason: 'unknown' });
  assert.deepEqual(rt.applyPacket(new Uint8Array([1, 2])), { applied: false, reason: 'protocol' });
  assert.deepEqual(rt.applyPacket('not-bytes'), { applied: false, reason: 'protocol' });
  assert.equal(rt.applyPacket(rawTransform.subarray(0, 8)).applied, false);
  assert.equal(rt.getSnapshot().stats.unknownPackets, 1);
  assert.ok(rt.getSnapshot().stats.rejectedPackets >= 3);
});

test('cutscene queue playback, skip progression, direct controls, and reset', () => {
  const rt = createHolocronTutorialRuntime({ maxCutsceneQueue: 2, maxCutsceneHistory: 2 });

  assert.deepEqual(rt.skipCutscene(), { skipped: false, reason: 'no-active-cutscene' });

  rt.applyPacket(encodePlayCutSceneMessage('cs_1'));
  rt.applyPacket(encodePlayCutSceneMessage('cs_2'));
  rt.applyPacket(encodePlayCutSceneMessage('cs_3'));
  rt.applyPacket(encodePlayCutSceneMessage('cs_4')); // drops cs_2 (oldest queued)

  let snap = rt.getSnapshot();
  assert.equal(snap.cutscenes.active.cutSceneName, 'cs_1');
  assert.deepEqual(snap.cutscenes.queue.map((q) => q.cutSceneName), ['cs_3', 'cs_4']);
  assert.equal(snap.cutscenes.droppedCount, 1);

  const skip1 = rt.skipCutscene();
  assert.equal(skip1.skipped, true);
  assert.equal(skip1.skippedCutscene.cutSceneName, 'cs_1');
  assert.equal(skip1.nextCutscene.cutSceneName, 'cs_3');

  rt.skipCutscene();
  rt.skipCutscene();
  snap = rt.getSnapshot();
  assert.equal(snap.cutscenes.active, null);
  assert.equal(snap.cutscenes.queue.length, 0);
  assert.equal(snap.cutscenes.skippedCount, 3);
  assert.equal(snap.cutscenes.history.length, 2);

  // Direct stop via empty cutSceneName
  rt.applyPacket(encodePlayCutSceneMessage('cs_stop_me'));
  assert.equal(rt.getSnapshot().cutscenes.active.cutSceneName, 'cs_stop_me');
  rt.applyPacket(encodePlayCutSceneMessage(''));
  assert.equal(rt.getSnapshot().cutscenes.active, null);

  // Direct helpers
  assert.equal(rt.openPage('crafting').applied, true);
  assert.equal(rt.setHudEnabled('toolbar', false).applied, true);
  assert.equal(rt.highlightElement('toolbar', true).applied, true);
  assert.equal(rt.highlightElement('chatbox', true).applied, true);
  assert.equal(rt.highlightElement('toolbar', false).applied, true);
  assert.deepEqual(rt.getSnapshot().highlights.map((h) => h.element), ['chatbox']);
  assert.equal(rt.setToolbarElement(0, 'lootAll').applied, true);
  assert.equal(rt.closeHolocron().applied, true);

  rt.reset();
  snap = rt.getSnapshot();
  assert.equal(snap.holocron.open, false);
  assert.equal(snap.highlights.length, 0);
  assert.equal(snap.tutorialSteps.length, 0);
  assert.equal(snap.cutscenes.history.length, 0);
  assert.equal(snap.debugTransform, null);
  assert.equal(snap.stats.seq, 0);
});

test('prototype-key guards, non-finite guards, bounded caps, and subscriber isolation', () => {
  const rt = createHolocronTutorialRuntime({
    maxHighlights: 2,
    maxTutorialSteps: 2,
    maxTransforms: 2,
    maxSubscribers: 2,
  });

  for (const badKey of ['__proto__', 'constructor', 'prototype', ' __PROTO__ ', 'Constructor']) {
    assert.equal(rt.openPage(badKey).applied, false);
    assert.equal(rt.setHudEnabled(badKey, true).applied, false);
    assert.equal(rt.highlightElement(badKey, true).applied, false);
    assert.equal(rt.setToolbarElement(1, badKey).applied, false);
    assert.equal(rt.applyMessage({ type: 'PlayCutSceneMessage', cutSceneName: badKey }).applied, false);
    assert.throws(() => rt.buildTutorialRequest(badKey), TypeError);
  }

  // Non-finite & out-of-range guards
  assert.equal(rt.applyMessage({ type: 'NewbieTutorialEnableHudElement', name: 'chatbox', enable: true, blinkTime: Number.NaN }).applied, false);
  assert.equal(rt.applyMessage({ type: 'NewbieTutorialEnableHudElement', name: 'chatbox', enable: true, blinkTime: Number.POSITIVE_INFINITY }).applied, false);
  assert.equal(rt.applyMessage({ type: 'NewbieTutorialEnableHudElement', name: 'chatbox', enable: true, blinkTime: -1 }).applied, false);
  assert.equal(rt.applyMessage({ type: 'NewbieTutorialHighlightUIElement', widgetPath: 'hud', time: Number.NaN }).applied, false);
  assert.equal(rt.applyMessage({ type: 'NewbieTutorialHighlightUIElement', widgetPath: 'hud', time: Number.NEGATIVE_INFINITY }).applied, false);
  assert.equal(rt.setToolbarElement(-1, 'cmd').applied, false);
  assert.equal(rt.setToolbarElement(999, 'cmd').applied, false);
  assert.equal(rt.setToolbarElement(Number.NaN, 'cmd').applied, false);
  assert.equal(rt.applyMessage({
    type: 'DebugTransformMessage',
    cellId: '1',
    transform: { orientation: { x: 0, y: 0, z: 0, w: Number.NaN }, position: { x: 0, y: 0, z: 0 } },
  }).applied, false);
  assert.equal(rt.applyMessage({
    type: 'CreateClientPathMessage',
    pointList: [{ x: Number.POSITIVE_INFINITY, y: 0, z: 0 }],
  }).applied, false);

  // Bounded caps
  rt.highlightElement('a', true);
  rt.highlightElement('b', true);
  rt.highlightElement('c', true);
  assert.deepEqual(rt.getSnapshot().highlights.map((h) => h.element), ['b', 'c']);

  rt.buildTutorialRequest('s1');
  rt.buildTutorialRequest('s2');
  rt.buildTutorialRequest('s3');
  assert.deepEqual(rt.getSnapshot().tutorialSteps.map((s) => s.request), ['s2', 's3']);

  for (let i = 0; i < 4; i += 1) {
    rt.applyMessage({
      type: 'DebugTransformMessage',
      cellId: String(i),
      transform: { orientation: { x: 0, y: 0, z: 0, w: 1 }, position: { x: i, y: 0, z: 0 } },
    });
  }
  assert.deepEqual(rt.getSnapshot().transformHistory.map((t) => t.cellId), ['2', '3']);

  // Subscriber cap + error isolation + idempotent unsubscribe
  const seen = [];
  const unsubBad = rt.subscribe(() => { throw new Error('boom'); });
  const unsubGood = rt.subscribe((s) => seen.push(s.holocron.page));
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  rt.openPage('page_ok');
  assert.deepEqual(seen, ['page_ok']);
  unsubBad();
  unsubGood();
  unsubGood();
  rt.openPage('page_after_unsub');
  assert.deepEqual(seen, ['page_ok']);
});

test('panel mounts tabbed pure-DOM UI, handles actions, escapes XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createHolocronTutorialRuntime();
  const sent = [];

  const panel = mountHolocronTutorialPanel(container, rt, {
    document: doc,
    onSendPacket: (pkt) => sent.push(pkt),
  });

  assert.ok(Object.isFrozen(panel));
  assert.equal(panel.el.dataset.parityFeature, 'holocron-tutorial');
  assert.equal(container.children.length, 1);

  const tabBtns = panel.el.findAll((el) => el.attributes.get('role') === 'tab');
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Holocron', 'Tutorial Steps', 'HUD Guides', 'Cutscenes']);

  // Switch tabs
  tabBtns[1].click();
  assert.equal(tabBtns[1].getAttribute('aria-selected'), 'true');
  assert.equal(tabBtns[0].getAttribute('aria-selected'), 'false');

  // Request button emits wire packet
  const reqInput = panel.el.findAll((el) => el.dataset.role === 'tutorial-request-input')[0];
  const reqBtn = panel.el.findAll((el) => el.dataset.action === 'request-tutorial')[0];
  reqInput.value = 'open_map';
  reqBtn.click();
  assert.equal(sent.length, 1);
  assert.deepEqual(parseNewbieTutorialRequest(sent[0]), {
    type: 'NewbieTutorialRequest',
    request: 'open_map',
  });

  // Holocron open/close buttons
  tabBtns[0].click();
  const pageInput = panel.el.findAll((el) => el.dataset.role === 'holocron-page-input')[0];
  const openBtn = panel.el.findAll((el) => el.dataset.action === 'open-page')[0];
  const closeBtn = panel.el.findAll((el) => el.dataset.action === 'close-holocron')[0];
  pageInput.value = 'jedi_intro';
  openBtn.click();
  assert.equal(rt.getSnapshot().holocron.page, 'jedi_intro');
  closeBtn.click();
  assert.equal(rt.getSnapshot().holocron.open, false);

  // Highlights + HUD toggle + XSS payloads
  const xss = '<img src=x onerror=alert(1)><script>evil()</script>';
  rt.openPage(xss);
  rt.highlightElement(xss, true);
  rt.setHudEnabled('chatbox', false);
  rt.applyPacket(encodePlayCutSceneMessage(xss));
  rt.setToolbarElement(2, xss);

  const badges = panel.el.findAll((el) => el.dataset.role === 'highlight-badge');
  assert.equal(badges.length, 1);
  assert.ok(badges[0].allText().includes(xss));
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG' || el.tagName === 'SCRIPT').length, 0);

  // Skip cutscene button
  const skipBtn = panel.el.findAll((el) => el.dataset.action === 'skip-cutscene')[0];
  assert.equal(skipBtn.disabled, false);
  skipBtn.click();
  assert.equal(rt.getSnapshot().cutscenes.active, null);
  assert.equal(skipBtn.disabled, true);

  // Clear highlight button
  const clearHlBtn = panel.el.findAll((el) => el.dataset.action === 'clear-highlight')[0];
  clearHlBtn.click();
  assert.equal(rt.getSnapshot().highlights.length, 0);

  // Toggle HUD button
  const toggleBtn = panel.el.findAll((el) => el.dataset.action === 'toggle-hud' && el.dataset.element === 'chatbox')[0];
  toggleBtn.click();
  assert.equal(rt.getSnapshot().hudElements.chatbox.enabled, true);

  // Idempotent destroy
  const rootEl = panel.el;
  assert.ok(rootEl.totalListeners() > 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(rootEl.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  rt.openPage('after_destroy');
  assert.equal(container.children.length, 0);
});

test('static hygiene: zero unsafe sinks in public module and zero Node-only APIs or host paths', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-holocron-tutorial.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-holocron-tutorial.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-holocron-tutorial.js must have zero unsafe sinks');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib/parity/live-holocron-tutorial.js must be free of Node-only APIs');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public/parity-holocron-tutorial.js must be free of Node-only APIs');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib module contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public module contains host path');
});

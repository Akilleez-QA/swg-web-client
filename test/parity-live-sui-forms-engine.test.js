import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  encodeSuiCreatePageMessage,
  encodeSuiUpdatePageMessage,
  encodeSuiForceClosePage,
  encodeSuiEventNotification,
  parseSuiEventNotification,
} from '../lib/parity/core-world-messages.js';
import {
  SUI_COMMAND_TYPES,
} from '../lib/parity/sui-page-model.js';
import { encodeObjControllerMessage } from '../lib/parity/controller-messages.js';
import { encodeCreateSaga } from '../lib/parity/controller-wave3.js';
import {
  encodeOpenRatingWindow,
  encodeRatingFinished,
} from '../lib/parity/controller-wave6.js';
import { encodeFormDataForEdit } from '../lib/parity/controller-wave7.js';
import {
  SUI_FORM_KINDS,
  SUI_FORM_CM_CODES,
  classifySuiPageKind,
  createSuiFormsEngineRuntime,
} from '../lib/parity/live-sui-forms-engine.js';
import { mountSuiFormsEnginePanel } from '../public/parity-sui-forms-engine.js';

// --- Minimal pure-JS mock DOM for node:test ---
function createMockDocument() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.disabled = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.ownerDocument = doc;
    }

    get firstChild() {
      return this.children[0] ?? null;
    }

    setAttribute(name, value) {
      this.attributes.set(String(name), String(value));
    }

    getAttribute(name) {
      return this.attributes.get(String(name)) ?? null;
    }

    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      this.children.push(child);
      child.parentNode = this;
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
      if (this.parentNode) {
        this.parentNode.removeChild(this);
      }
    }

    replaceChildren(...nodes) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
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

    dispatch(type, extra = {}) {
      const ev = {
        type,
        target: this,
        preventDefault() {},
        ...extra,
      };
      const set = this.listeners.get(type);
      if (set) {
        for (const fn of Array.from(set)) fn(ev);
      }
    }
  }

  const doc = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  return doc;
}

function findAll(root, pred, out = []) {
  if (!root) return out;
  if (pred(root)) out.push(root);
  for (const child of root.children ?? []) {
    findAll(child, pred, out);
  }
  return out;
}

function findOne(root, pred) {
  return findAll(root, pred)[0] ?? null;
}

function totalListeners(root) {
  let count = 0;
  for (const node of findAll(root, () => true)) {
    for (const set of node.listeners.values()) count += set.size;
  }
  return count;
}

function makeClock(start = 1000) {
  let now = start;
  return {
    now: () => now,
    tick: (ms = 100) => {
      now += ms;
      return now;
    },
  };
}

function buildObjControllerPacket(code, rawPayload, target = '12345') {
  return encodeObjControllerMessage({
    code,
    target,
    value: 0,
    rawPayload,
  });
}

test('initial state, frozen immutable snapshots, subscribe/unsubscribe, and reset', () => {
  const clk = makeClock(500);
  const rt = createSuiFormsEngineRuntime({ clock: clk.now });
  const snap0 = rt.getSnapshot();
  assert.equal(snap0.pageCount, 0);
  assert.equal(snap0.selectedPageId, null);
  assert.equal(snap0.selectedPage, null);
  assert.equal(snap0.outOfRangeCount, 0);
  assert.equal(Object.isFrozen(snap0), true);
  assert.equal(Object.isFrozen(snap0.pages), true);
  assert.equal(Object.isFrozen(snap0.history), true);
  assert.throws(() => { snap0.pageCount = 99; }, TypeError);
  assert.throws(() => { snap0.pages.push({}); }, TypeError);

  const seen = [];
  const unsub = rt.subscribe((s) => seen.push(s.pageCount));
  clk.tick(50);
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 10,
    pageName: 'Script.messageBox',
    commands: [
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['bg.caption.lblTitle', 'Text'], parametersWide: ['Notice'] },
    ],
    associatedObjectId: '1',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));
  assert.deepEqual(seen, [1]);

  // Nested snapshot immutability check.
  const snap1 = rt.getSnapshot();
  assert.throws(() => { snap1.selectedPage.title = 'hack'; }, TypeError);
  assert.throws(() => { snap1.selectedPage.buttons.push({}); }, TypeError);
  assert.throws(() => { snap1.selectedPage.associatedLocation.x = 999; }, TypeError);

  unsub();
  unsub(); // idempotent
  rt.reset();
  assert.deepEqual(seen, [1]);
  assert.equal(rt.getSnapshot().pageCount, 0);
  assert.equal(rt.getSnapshot().packetCount, 0);
});

test('wire SUI lifecycle: create, update (ignores subscribeToEvent on update), event notification, and force close', () => {
  const clk = makeClock(100);
  const rt = createSuiFormsEngineRuntime({ clock: clk.now });

  const createRes = rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 42,
    pageName: 'Script.listBox',
    commands: [
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['bg.caption.lblTitle', 'Text'], parametersWide: ['Select Destination'] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['Prompt.lblPrompt', 'Text'], parametersWide: ['Pick a starport:'] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['List', 'ListBox', 'lstList'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_addDataItem, parametersNarrow: ['List.lstList', '0'], parametersWide: ['Mos Eisley'] },
      { type: SUI_COMMAND_TYPES.SCT_addDataItem, parametersNarrow: ['List.lstList', '1'], parametersWide: ['Theed'] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnOk', '1', 'onOk', 'List.lstList', 'SelectedRow'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnCancel', '1', 'onCancel'], parametersWide: [] },
    ],
    associatedObjectId: '777',
    associatedLocation: { x: 10, y: 0, z: 20 },
    maxRangeFromObject: 32,
  }));
  assert.equal(createRes.applied, true);
  assert.equal(createRes.pageId, 42);

  let snap = rt.getSnapshot();
  assert.equal(snap.selectedPage.kind, SUI_FORM_KINDS.LISTBOX);
  assert.equal(snap.selectedPage.title, 'Select Destination');
  assert.equal(snap.selectedPage.prompt, 'Pick a starport:');
  assert.equal(snap.selectedPage.listItems.length, 2);
  assert.equal(snap.selectedPage.listItems[0].value, 'Mos Eisley');
  assert.equal(snap.selectedPage.subscriptions.length, 2);

  // Update clears and replaces data items, and MUST ignore SCT_subscribeToEvent per C++ parity.
  clk.tick(20);
  const updateRes = rt.applyPacket(encodeSuiUpdatePageMessage({
    pageId: 42,
    pageName: 'Script.listBox',
    commands: [
      { type: SUI_COMMAND_TYPES.SCT_clearDataSource, parametersNarrow: ['List.lstList'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_addDataItem, parametersNarrow: ['List.lstList', '0'], parametersWide: ['Coronet'] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnEvil', '1', 'ignoredCallback'], parametersWide: [] },
    ],
    associatedObjectId: '777',
    associatedLocation: { x: 10, y: 0, z: 20 },
    maxRangeFromObject: 32,
  }));
  assert.equal(updateRes.applied, true);
  snap = rt.getSnapshot();
  assert.equal(snap.selectedPage.listItems.length, 1);
  assert.equal(snap.selectedPage.listItems[0].value, 'Coronet');
  assert.equal(snap.selectedPage.subscriptions.length, 2);

  // Missing page update returns applied: false, missing: true.
  const missingUpd = rt.applyPacket(encodeSuiUpdatePageMessage({
    pageId: 999,
    pageName: 'Script.messageBox',
    commands: [],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));
  assert.equal(missingUpd.applied, false);
  assert.equal(missingUpd.missing, true);

  // Observe SuiEventNotification packet.
  const evtRes = rt.applyPacket(encodeSuiEventNotification({
    pageId: 42,
    subscribedEventIndex: 0,
    subscribedProperties: ['0'],
  }));
  assert.equal(evtRes.applied, true);

  // Force close page.
  const closeRes = rt.applyPacket(encodeSuiForceClosePage(42));
  assert.equal(closeRes.applied, true);
  assert.equal(closeRes.closed, true);
  assert.equal(rt.getSnapshot().pageCount, 0);
  assert.equal(rt.getSnapshot().selectedPageId, null);
});

test('multi-page stack classifies all 6 SUI kinds, caps maxPages, and switches selection', () => {
  const rt = createSuiFormsEngineRuntime({ maxPages: 6 });

  const defs = [
    { pageId: 1, pageName: 'Script.messageBox', expected: SUI_FORM_KINDS.MESSAGEBOX, commands: [] },
    { pageId: 2, pageName: 'Script.listBox', expected: SUI_FORM_KINDS.LISTBOX, commands: [] },
    { pageId: 3, pageName: 'Script.inputBox', expected: SUI_FORM_KINDS.INPUTBOX, commands: [] },
    { pageId: 4, pageName: 'Script.transfer', expected: SUI_FORM_KINDS.TRANSFERBOX, commands: [] },
    { pageId: 5, pageName: 'Script.colorPicker', expected: SUI_FORM_KINDS.COLORPICKER, commands: [] },
    { pageId: 6, pageName: 'Script.customWidget', expected: SUI_FORM_KINDS.CUSTOM, commands: [] },
  ];

  for (const d of defs) {
    rt.applyPacket(encodeSuiCreatePageMessage({
      pageId: d.pageId,
      pageName: d.pageName,
      commands: d.commands,
      associatedObjectId: '0',
      associatedLocation: { x: 0, y: 0, z: 0 },
      maxRangeFromObject: 0,
    }));
  }

  let snap = rt.getSnapshot();
  assert.equal(snap.pageCount, 6);
  for (const d of defs) {
    const found = snap.pages.find((p) => p.pageId === d.pageId);
    assert.ok(found);
    assert.equal(found.kind, d.expected);
  }
  assert.equal(classifySuiPageKind('Script.unknown', [{ path: 'transaction.txtInputFrom', type: 'Slider', dataItems: [] }]), SUI_FORM_KINDS.TRANSFERBOX);

  // Switch active page.
  assert.equal(rt.selectPage(3), true);
  assert.equal(rt.getSnapshot().selectedPageId, 3);
  assert.equal(rt.selectPage(999), false);

  // Adding a 7th page evicts oldest (page 1).
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 7,
    pageName: 'Script.messageBox',
    commands: [],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));
  snap = rt.getSnapshot();
  assert.equal(snap.pageCount, 6);
  assert.equal(snap.pages.some((p) => p.pageId === 1), false);
  assert.equal(snap.pages.some((p) => p.pageId === 7), true);
  assert.equal(snap.selectedPageId, 7);

  // Closing selected page falls back to top of remaining stack (page 6).
  assert.equal(rt.closePage(7), true);
  assert.equal(rt.getSnapshot().selectedPageId, 6);
  assert.equal(rt.closePage(7), false);
});

test('real ObjControllerMessage codecs: CM_formDataForEdit (1000), CM_createSaga (1244), CM_openRatingWindow (1245), CM_ratingFinished (1246)', () => {
  const rt = createSuiFormsEngineRuntime();

  // CM_formDataForEdit (1000)
  const formPkt = buildObjControllerPacket(
    SUI_FORM_CM_CODES.CM_formDataForEdit,
    encodeFormDataForEdit({ id: '555001', text: 'field=alpha;value=42' }),
    '555001',
  );
  const formRes = rt.applyPacket(formPkt);
  assert.equal(formRes.applied, true);
  assert.equal(formRes.code, 1000);
  let snap = rt.getSnapshot();
  assert.equal(snap.lastFormEdit.id, '555001');
  assert.equal(snap.lastFormEdit.text, 'field=alpha;value=42');
  assert.equal(snap.selectedPage.inputFields.length, 1);
  assert.equal(snap.selectedPage.inputFields[0].value, 'field=alpha;value=42');

  // CM_createSaga (1244)
  const sagaPkt = buildObjControllerPacket(
    SUI_FORM_CM_CODES.CM_createSaga,
    encodeCreateSaga({
      questName: 'Krayt Hunt',
      questDescription: 'Track the canyon krayt.',
      tasks: [
        { taskType: 1, parameters: ['tatooine', 'krayt_dragon'] },
        { taskType: 2, parameters: ['krayt_pearl'] },
      ],
      rewards: '50000 credits',
      recipe: true,
      recipeOID: '888002',
      shareAmount: 1000,
    }),
    '888002',
  );
  const sagaRes = rt.applyPacket(sagaPkt);
  assert.equal(sagaRes.applied, true);
  assert.equal(sagaRes.code, 1244);
  snap = rt.getSnapshot();
  assert.equal(snap.lastSaga.questName, 'Krayt Hunt');
  assert.equal(snap.lastSaga.taskCount, 2);
  assert.equal(snap.selectedPage.listItems.length, 2);
  assert.match(snap.selectedPage.listItems[0].value, /tatooine/);

  // CM_openRatingWindow (1245)
  const openRatingPkt = buildObjControllerPacket(
    SUI_FORM_CM_CODES.CM_openRatingWindow,
    encodeOpenRatingWindow({ title: 'Rate Saga', description: 'How fun was this quest?' }),
  );
  const openRatingRes = rt.applyPacket(openRatingPkt);
  assert.equal(openRatingRes.applied, true);
  assert.equal(openRatingRes.code, 1245);
  const ratingPageId = openRatingRes.pageId;
  snap = rt.getSnapshot();
  assert.equal(snap.selectedPage.title, 'Rate Saga');
  assert.equal(snap.selectedPage.transferControls.length, 1);
  assert.equal(snap.selectedPage.transferControls[0].min, 1);
  assert.equal(snap.selectedPage.transferControls[0].max, 5);

  // CM_ratingFinished (1246) records rating and closes open rating window.
  const finishPkt = buildObjControllerPacket(
    SUI_FORM_CM_CODES.CM_ratingFinished,
    encodeRatingFinished({ value: 5 }),
  );
  const finishRes = rt.applyPacket(finishPkt);
  assert.equal(finishRes.applied, true);
  assert.equal(finishRes.code, 1246);
  assert.equal(finishRes.value, 5);
  assert.equal(finishRes.closedPageId, ratingPageId);
  snap = rt.getSnapshot();
  assert.equal(snap.lastRating.value, 5);
  assert.equal(snap.pages.some((p) => p.pageId === ratingPageId), false);

  // Unrelated CM code is ignored cleanly.
  const ignoredPkt = buildObjControllerPacket(1215, new Uint8Array(0));
  const ignoredRes = rt.applyPacket(ignoredPkt);
  assert.equal(ignoredRes.applied, false);
  assert.equal(ignoredRes.ignored, true);
});

test('isWithinRange checks cover infinite, in-range, out-of-range, objectPosition/radius, lost object, and non-finite coords', () => {
  const rt = createSuiFormsEngineRuntime();
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 100,
    pageName: 'Script.messageBox',
    commands: [],
    associatedObjectId: '500',
    associatedLocation: { x: 100, y: 0, z: 100 },
    maxRangeFromObject: 20,
  }));
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 101,
    pageName: 'Script.messageBox',
    commands: [],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));

  assert.equal(rt.checkRange(101, { x: 5000, y: 0, z: 5000 }).inRange, true);
  assert.equal(rt.checkRange(100, { x: 110, y: 0, z: 100 }).inRange, true);
  const out = rt.checkRange(100, { x: 150, y: 0, z: 100 });
  assert.equal(out.inRange, false);
  assert.equal(out.outOfRange, true);
  assert.equal(out.distance, 50);
  assert.equal(rt.getSnapshot().outOfRangeCount, 1);

  // Appearance radius brings target inside range.
  const withRadius = rt.checkRange(100, { x: 125, y: 0, z: 100 }, {
    objectPosition: { x: 100, y: 0, z: 100 },
    appearanceRadius: 10,
  });
  assert.equal(withRadius.inRange, true);
  assert.equal(withRadius.distance, 15);

  // Lost object => false.
  const lost = rt.checkRange(100, { x: 100, y: 0, z: 100 }, { objectPosition: null });
  assert.equal(lost.inRange, false);
  assert.equal(lost.reason, 'object_lost');

  // Non-finite coords => outOfRange.
  const badPos = rt.checkRange(100, { x: Number.NaN, y: 0, z: 0 });
  assert.equal(badPos.inRange, false);
  assert.equal(badPos.reason, 'invalid_position');

  // Missing page => missing_page.
  const missing = rt.checkRange(9999, { x: 0, y: 0, z: 0 });
  assert.equal(missing.checked, false);
  assert.equal(missing.reason, 'missing_page');
});

test('buildSubmit and buildCancel encode real SuiEventNotification packets with draft/override resolution', () => {
  const rt = createSuiFormsEngineRuntime({ closeOnSubmit: false });
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 77,
    pageName: 'Script.inputBox',
    commands: [
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['Prompt', 'TextBox', 'txtInput'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['Prompt.txtInput', 'Text'], parametersWide: ['default'] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnOk', '1', 'onOk', 'Prompt.txtInput', 'Text'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnCancel', '1', 'onCancel'], parametersWide: [] },
    ],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));

  assert.equal(rt.setProperty(77, 'Prompt.txtInput::Text', 'Hello SWG'), true);
  const submitPkt = rt.buildSubmit(77, 'btnOk');
  assert.equal(submitPkt instanceof Uint8Array, true);
  const decoded = parseSuiEventNotification(submitPkt);
  assert.deepEqual(decoded, {
    type: 'SuiEventNotification',
    pageId: 77,
    subscribedEventIndex: 0,
    baselineCommandCount: 1,
    subscribedProperties: ['Hello SWG'],
  });

  // Explicit props override wins over draft.
  const overridePkt = rt.buildSubmit(77, 'ok', { 'Prompt.txtInput::Text': 'OverrideVal' });
  const decodedOverride = parseSuiEventNotification(overridePkt);
  assert.deepEqual(decodedOverride.subscribedProperties, ['OverrideVal']);

  // Cancel packet uses index 1.
  const cancelPkt = rt.buildCancel(77);
  const decodedCancel = parseSuiEventNotification(cancelPkt);
  assert.equal(decodedCancel.pageId, 77);
  assert.equal(decodedCancel.subscribedEventIndex, 1);

  // closeOnSubmit closes page automatically.
  const rtAuto = createSuiFormsEngineRuntime({ closeOnSubmit: true });
  rtAuto.applyPacket(encodeSuiCreatePageMessage({
    pageId: 88,
    pageName: 'Script.messageBox',
    commands: [],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));
  rtAuto.buildSubmit(88, 'ok');
  assert.equal(rtAuto.getSnapshot().pageCount, 0);
});

test('prototype-key, non-finite, and malformed-packet guards', () => {
  const rt = createSuiFormsEngineRuntime();
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 5,
    pageName: 'Script.inputBox',
    commands: [],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));

  for (const badPath of ['__proto__.polluted', 'constructor.prototype', 'a.prototype.b', 'txt::__proto__']) {
    assert.throws(() => rt.setProperty(5, badPath, 'x'), TypeError);
  }
  for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(() => rt.setProperty(5, 'Prompt.txtInput::Text', badVal), RangeError);
  }
  assert.throws(() => rt.buildSubmit(5, '__proto__'), TypeError);
  assert.throws(() => rt.buildSubmit(5, 'ok', { ['constructor']: 'x' }), TypeError);
  assert.throws(() => rt.buildSubmit(5, 'ok', { 'Prompt.txtInput': Number.NaN }), RangeError);
  assert.throws(() => rt.applyPacket(new Uint8Array([1, 2, 3])));
  assert.equal(rt.applyMessage({ type: '__proto__' }).applied, false);
  assert.equal(rt.applyMessage(null).applied, false);
  assert.equal(Object.prototype.polluted, undefined);
});

test('mock-DOM panel mount, page switch, dynamic widgets, out-of-range banner, XSS safety, and idempotent destroy', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createSuiFormsEngineRuntime();
  const sentPackets = [];

  const panel = mountSuiFormsEnginePanel(container, rt, {
    document: doc,
    onSendPacket: (pkt) => sentPackets.push(pkt),
  });
  assert.equal(panel.el.dataset.parityFeature, 'sui-forms-engine');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'sui-forms-engine');

  const xssTitle = '<script>alert("title")</script>';
  const xssPrompt = '<img src=x onerror=alert(1)>';
  const xssItem = '<svg onload=alert(2)>Cantina</svg>';

  // Page 1: listbox with XSS text
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 11,
    pageName: 'Script.listBox',
    commands: [
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['bg.caption.lblTitle', 'Text'], parametersWide: [xssTitle] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['Prompt.lblPrompt', 'Text'], parametersWide: [xssPrompt] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['List', 'ListBox', 'lstList'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_addDataItem, parametersNarrow: ['List.lstList', '0'], parametersWide: [xssItem] },
      { type: SUI_COMMAND_TYPES.SCT_addDataItem, parametersNarrow: ['List.lstList', '1'], parametersWide: ['Starport'] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnOk', '1', 'onOk', 'List.lstList', 'SelectedRow'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnCancel', '1', 'onCancel'], parametersWide: [] },
    ],
    associatedObjectId: '10',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 15,
  }));

  // Page 2: input + transfer slider + color picker
  rt.applyPacket(encodeSuiCreatePageMessage({
    pageId: 12,
    pageName: 'Script.transfer',
    commands: [
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['bg.caption.lblTitle', 'Text'], parametersWide: ['Transfer Credits'] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['Prompt', 'TextBox', 'txtInputNote'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['Prompt.txtInputNote', 'Text'], parametersWide: ['Memo'] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['transaction', 'Slider', 'txtInputFrom'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['transaction.txtInputFrom', 'Minimum'], parametersWide: ['0'] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['transaction.txtInputFrom', 'Maximum'], parametersWide: ['500'] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['transaction.txtInputFrom', 'Value'], parametersWide: ['100'] },
      { type: SUI_COMMAND_TYPES.SCT_addChildWidget, parametersNarrow: ['color', 'ColorPicker', 'colPicker'], parametersWide: [] },
      { type: SUI_COMMAND_TYPES.SCT_setProperty, parametersNarrow: ['color.colPicker', 'SelectedColor'], parametersWide: ['12'] },
      { type: SUI_COMMAND_TYPES.SCT_subscribeToEvent, parametersNarrow: ['btnOk', '1', 'onTransferOk', 'transaction.txtInputFrom', 'Value'], parametersWide: [] },
    ],
    associatedObjectId: '0',
    associatedLocation: { x: 0, y: 0, z: 0 },
    maxRangeFromObject: 0,
  }));

  // Interact with page 2 slider & input & submit.
  const slider = findOne(panel.el, (n) => n.dataset?.role === 'slider-input');
  assert.ok(slider);
  slider.value = '250';
  slider.dispatch('input');
  const txtInput = findOne(panel.el, (n) => n.dataset?.role === 'text-input');
  assert.ok(txtInput);
  txtInput.value = 'Updated memo';
  txtInput.dispatch('change');
  const okBtn = findOne(panel.el, (n) => n.dataset?.action === 'ok');
  okBtn.dispatch('click');
  assert.equal(sentPackets.length, 1);
  assert.deepEqual(parseSuiEventNotification(sentPackets[0]).subscribedProperties, ['250']);

  // Switch back to page 1 via switcher button and verify XSS literal textContent + zero unsafe elements.
  const tabs = findAll(panel.el, (n) => n.dataset?.action === 'select-page');
  assert.equal(tabs.length, 2);
  tabs[0].dispatch('click');
  assert.equal(rt.getSnapshot().selectedPageId, 11);

  const titleEl = findOne(panel.el, (n) => n.dataset?.role === 'dialog-title');
  const promptEl = findOne(panel.el, (n) => n.dataset?.role === 'dialog-prompt');
  const options = findAll(panel.el, (n) => n.dataset?.role === 'list-option');
  assert.equal(titleEl.textContent, xssTitle);
  assert.equal(promptEl.textContent, xssPrompt);
  assert.equal(options[0].textContent, xssItem);
  assert.equal(findAll(panel.el, (n) => ['SCRIPT', 'IMG', 'SVG', 'IFRAME'].includes(n.tagName)).length, 0);

  // Select second list option and submit.
  options[1].dispatch('click');
  const okBtn1 = findOne(panel.el, (n) => n.dataset?.action === 'ok');
  okBtn1.dispatch('click');
  assert.equal(sentPackets.length, 2);
  assert.deepEqual(parseSuiEventNotification(sentPackets[1]).subscribedProperties, ['1']);

  // Out-of-range warning banner toggles on.
  rt.checkRange(11, { x: 40, y: 0, z: 0 });
  const banner = findOne(panel.el, (n) => n.dataset?.role === 'out-of-range-banner');
  assert.match(banner.textContent, /Out of range/i);
  assert.match(banner.className, /psfe-visible/);

  // Cancel button emits cancel packet.
  const cancelBtn = findOne(panel.el, (n) => n.dataset?.action === 'cancel');
  cancelBtn.dispatch('click');
  assert.equal(sentPackets.length, 3);
  assert.equal(parseSuiEventNotification(sentPackets[2]).subscribedEventIndex, 1);

  // Destroy is idempotent and cleans up DOM & listeners.
  assert.ok(totalListeners(panel.el) > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(totalListeners(panel.el), 0);
});

test('static security sink, zero-Node-dep, and pure-ESM checks', () => {
  const forbiddenSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  const nodeOnlyPatterns = [
    /from\s+['"]node:/,
    /\bBuffer\b/,
    /\brequire\s*\(/,
    /\bprocess\.env\b/,
    /\bMath\.random\s*\(/,
  ];
  for (const rel of [
    '../lib/parity/live-sui-forms-engine.js',
    '../public/parity-sui-forms-engine.js',
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const re of forbiddenSinks) {
      assert.equal(re.test(src), false, `${rel} matched forbidden sink ${re}`);
    }
    for (const re of nodeOnlyPatterns) {
      assert.equal(re.test(src), false, `${rel} matched Node-only/non-deterministic token ${re}`);
    }
  }
  const panelSrc = readFileSync(new URL('../public/parity-sui-forms-engine.js', import.meta.url), 'utf8');
  assert.equal(/\bimport\s+/.test(panelSrc), false, 'public/parity-sui-forms-engine.js must have zero imports');
});

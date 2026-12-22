import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CM_FLAGS,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  encodeNextStageReady,
  encodeExperimentResult,
  encodeNextCraftingStageResult,
  encodeModData,
  encodeCancelMod,
} from '../lib/parity/controller-wave4.js';
import { encodeOpenRecipe } from '../lib/parity/controller-wave7.js';
import {
  BUFF_BUILDER_ORIGIN,
  DEFAULT_CONTROLLER_FLAGS,
  CRAFTING_BUFF_MESSAGE_NAMES,
  encodeBuffBuilderStartMessage,
  encodeBuffBuilderChangeMessage,
  encodeCommoditiesItemTypeListRequest,
  encodeCommoditiesResourceTypeListRequest,
} from '../lib/parity/crafting-buff-messages.js';
import {
  CRAFTING_STAGES,
  CRAFTING_STAGE_MOD_CODES,
  CRAFTING_STAGE_MOD_CODE_LIST,
  QUALITY_ATTRIBUTES,
  DEFAULT_LIMITS,
  createCraftingStageModsRuntime,
} from '../lib/parity/live-crafting-stage-mods.js';
import { mountCraftingStageModsPanel } from '../public/parity-crafting-stage-mods.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function frameCtrl(code, target, rawPayload) {
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code,
    target,
    value: 0,
    rawPayload,
  });
}

function assertDeepFrozen(value, path = 'root', seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.ok(Object.isFrozen(value), `Expected frozen object at ${path}`);
  for (const key of Reflect.ownKeys(value)) {
    assertDeepFrozen(value[key], `${path}.${String(key)}`, seen);
  }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.disabled = false;
    this.dataset = {};
    this.style = {};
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

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  click() {
    for (const fn of [...(this.listeners.get('click') ?? [])]) {
      fn({ target: this, currentTarget: this });
    }
  }

  findAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) {
      child.findAll(predicate, out);
    }
    return out;
  }

  allText() {
    let text = this.textContent ?? '';
    for (const child of this.children) {
      text += child.allText();
    }
    return text;
  }

  totalListeners() {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    for (const child of this.children) count += child.totalListeners();
    return count;
  }
}

function makeMockDocument() {
  const doc = {
    createElement(tagName) {
      return new MockElement(tagName, doc);
    },
  };
  return doc;
}

test('all 6 CM_* crafting stage/mod/recipe codecs round-trip via applyPacket', () => {
  const rt = createCraftingStageModsRuntime();
  assert.ok(Object.isFrozen(rt));
  assert.deepEqual(CRAFTING_STAGE_MOD_CODE_LIST, [269, 275, 446, 553, 554, 1248]);
  assert.deepEqual(CRAFTING_STAGES, ['idle', 'draft', 'assembly', 'experiment', 'customize', 'summary']);
  assert.deepEqual(QUALITY_ATTRIBUTES, ['OQ', 'SR', 'PE', 'DR', 'CD', 'FL', 'HR', 'MA', 'UT']);

  // 1. CM_openRecipe (1248) transitions idle -> draft and records recipe
  const rOpen = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_openRecipe,
    1001n,
    encodeOpenRecipe({ id: 900100200n }),
  ));
  assert.equal(rOpen.ok, true);
  assert.equal(rOpen.code, 1248);
  assert.equal(rt.getSnapshot().activeRecipeId, '900100200');
  assert.equal(rt.getSnapshot().stage, 'draft');

  // 2. CM_nextStageReady (269)
  const rReady = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_nextStageReady,
    1001n,
    encodeNextStageReady({ requestId: 7, success: true, sequenceId: 3 }),
  ));
  assert.equal(rReady.ok, true);
  assert.equal(rReady.code, 269);
  assert.equal(rt.getSnapshot().nextStageReady, true);
  assert.equal(rt.getSnapshot().lastRequestId, 7);
  assert.equal(rt.getSnapshot().lastSequenceId, 3);

  // 3. CM_nextCraftingStageResult (446): response 0 advances draft -> assembly
  const rNextOk = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_nextCraftingStageResult,
    1001n,
    encodeNextCraftingStageResult({ requestId: 8, response: 0, sequenceId: 4 }),
  ));
  assert.equal(rNextOk.ok, true);
  assert.equal(rt.getSnapshot().stage, 'assembly');
  assert.equal(rt.getSnapshot().nextStageReady, false);

  // Non-zero response does not advance stage
  const rNextFail = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_nextCraftingStageResult,
    1001n,
    encodeNextCraftingStageResult({ requestId: 9, response: 2, sequenceId: 5 }),
  ));
  assert.equal(rNextFail.ok, true);
  assert.equal(rt.getSnapshot().stage, 'assembly');

  // 4. CM_experimentResult (275): success & failure counts
  const rExpOk = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_experimentResult,
    1001n,
    encodeExperimentResult({ requestId: 10, response: 1, sequenceId: 6 }),
  ));
  assert.equal(rExpOk.ok, true);
  assert.equal(rExpOk.label, 'critical_success');

  const rExpFail = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_experimentResult,
    1001n,
    encodeExperimentResult({ requestId: 11, response: 6, sequenceId: 7 }),
  ));
  assert.equal(rExpFail.ok, true);
  assert.equal(rExpFail.label, 'failure');

  // 5. CM_modData (553) adds mod and raises probabilities
  const beforeMod = rt.computeSuccessChance();
  const rMod = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_modData,
    1001n,
    encodeModData({ modCrc: 0x12345678, value: 45.5 }),
  ));
  assert.equal(rMod.ok, true);
  assert.equal(rMod.code, 553);
  const afterMod = rt.computeSuccessChance();
  assert.ok(afterMod.assembly > beforeMod.assembly);
  assert.ok(afterMod.experiment > beforeMod.experiment);

  // 6. CM_cancelMod (554) removes matching CRC mod and restores probabilities
  const rCancel = rt.applyPacket(frameCtrl(
    CRAFTING_STAGE_MOD_CODES.CM_cancelMod,
    1001n,
    encodeCancelMod({ value: 0x12345678 }),
  ));
  assert.equal(rCancel.ok, true);
  assert.equal(rCancel.removed, true);
  assert.equal(rt.getSnapshot().modCount, 0);
  assert.equal(rt.computeSuccessChance().assembly, beforeMod.assembly);

  const snap = rt.getSnapshot();
  assert.deepEqual(snap.stats.cmCounts, {
    269: 1,
    275: 2,
    446: 2,
    553: 1,
    554: 1,
    1248: 1,
  });
  assert.equal(snap.stats.experimentCount, 2);
  assert.equal(snap.stats.successCount, 1);
  assert.equal(snap.stats.failureCount, 1);
  assertDeepFrozen(snap);
});

test('crafting-buff-messages exports integrate via applyPacket and constants re-export cleanly', () => {
  const rt = createCraftingStageModsRuntime();
  assert.equal(typeof DEFAULT_CONTROLLER_FLAGS, 'number');
  assert.ok(Array.isArray(CRAFTING_BUFF_MESSAGE_NAMES) && CRAFTING_BUFF_MESSAGE_NAMES.length > 0);
  assert.equal(BUFF_BUILDER_ORIGIN.O_BUFFER, 0);

  const rItems = rt.applyPacket(encodeCommoditiesItemTypeListRequest({ version: 'items-v4' }));
  assert.equal(rItems.ok, true);
  const rRes = rt.applyPacket(encodeCommoditiesResourceTypeListRequest({ version: 'res-v9' }));
  assert.equal(rRes.ok, true);

  const rStart = rt.applyPacket(encodeBuffBuilderStartMessage({ bufferId: 500n, recipientId: 600n }));
  assert.equal(rStart.ok, true);
  const rChange = rt.applyPacket(encodeBuffBuilderChangeMessage({
    bufferId: 500n,
    recipientId: 600n,
    startingTime: 10,
    bufferRequiredCredits: 2500,
    accepted: true,
    origin: BUFF_BUILDER_ORIGIN.O_BUFFER,
    components: [{ name: 'crafting_assembly', count: 2, expertiseModifier: 1 }],
  }));
  assert.equal(rChange.ok, true);

  const snap = rt.getSnapshot();
  assert.deepEqual(snap.commodityVersions, { itemTypes: 'items-v4', resourceTypes: 'res-v9' });
  assert.equal(snap.buffSession.active, false);
  assert.equal(snap.buffSession.accepted, true);
  assert.equal(snap.buffSession.credits, 2500);
  assert.equal(snap.buffSession.componentCount, 1);
});

test('quality weighting and success probabilities are deterministic and strictly clamped', () => {
  const lowOpts = {
    complexity: 100,
    attributes: { OQ: 10, SR: 10, PE: 10, DR: 10, CD: 10, FL: 10, HR: 10, MA: 10, UT: 10 },
  };
  const highOpts = {
    complexity: 1,
    attributes: { OQ: 1000, SR: 1000, PE: 1000, DR: 1000, CD: 1000, FL: 1000, HR: 1000, MA: 1000, UT: 1000 },
  };

  const rtLow = createCraftingStageModsRuntime(lowOpts);
  const rtHigh = createCraftingStageModsRuntime(highOpts);
  const rtHigh2 = createCraftingStageModsRuntime(highOpts);

  // Determinism
  assert.deepEqual(rtHigh.computeSuccessChance(), rtHigh2.computeSuccessChance());

  const pLow = rtLow.computeSuccessChance();
  const pHigh = rtHigh.computeSuccessChance();
  assert.ok(pHigh.qualityScore > pLow.qualityScore);
  assert.ok(pHigh.weightedQuality > pLow.weightedQuality);
  assert.ok(pHigh.assembly > pLow.assembly);
  assert.ok(pHigh.experiment > pLow.experiment);

  // Extreme negative & positive mods clamp to [0, 1] and critical to [0, 0.25]
  rtLow.applyMod('assembly_penalty', -500);
  rtLow.applyMod('experiment_penalty', -500);
  const pFloor = rtLow.computeSuccessChance();
  assert.equal(pFloor.assembly, 0);
  assert.equal(pFloor.experiment, 0);
  assert.equal(pFloor.critical, 0);
  assert.equal(pFloor.failure, 1);

  rtHigh.applyMod('artisan_assembly', 500);
  rtHigh.applyMod('artisan_experimentation', 500);
  rtHigh.selectStage('experiment');
  const pCeil = rtHigh.computeSuccessChance();
  assert.equal(pCeil.assembly, 1);
  assert.equal(pCeil.experiment, 1);
  assert.equal(pCeil.critical, 0.25);
  assert.equal(pCeil.active, 1);
  assert.equal(pCeil.failure, 0);

  // Updating resource weights via applyMessage
  const rWeights = rtHigh.applyMessage({
    type: 'resourceWeights',
    weights: { OQ: 1, SR: 0, PE: 0, DR: 0, CD: 0, FL: 0, HR: 0, MA: 0, UT: 0 },
    values: { OQ: 250 },
  });
  assert.equal(rWeights.ok, true);
  assert.equal(rtHigh.computeSuccessChance().weightedQuality, 250);
});

test('prototype-key, non-finite, malformed packet, and bounded cap guards hold', () => {
  const rt = createCraftingStageModsRuntime({
    limits: { maxMods: 3, maxHistory: 4, maxRecipes: 2, maxSubscribers: 2 },
  });

  // Prototype-pollution & non-finite rejections
  for (const badKey of ['__proto__', 'constructor', 'prototype', '   ', '']) {
    assert.equal(rt.applyMod(badKey, 10).ok, false);
  }
  for (const badVal of [NaN, Infinity, -Infinity, '10', null]) {
    assert.equal(rt.applyMod('assembly', badVal).ok, false);
    assert.equal(rt.setComplexity(badVal).ok, false);
  }
  assert.equal(rt.selectStage('nonexistent').ok, false);
  assert.equal(rt.applyMessage({ type: 'CM_modData', modCrc: 42, value: NaN }).ok, false);
  assert.equal(rt.applyMessage({ type: 'CM_modData', modCrc: -1, value: 5 }).ok, false);
  assert.equal(rt.applyMessage({ type: 'resourceWeights', weights: { ['__proto__']: 1 } }).ok, false);
  assert.equal(rt.applyMessage({ type: 'resourceWeights', weights: { constructor: 1 } }).ok, false);
  assert.equal(rt.applyMessage({ type: 'attribute', key: 'OQ', value: Infinity }).ok, false);

  // Mod cap enforcement
  assert.equal(rt.applyMod('mod_1', 1).ok, true);
  assert.equal(rt.applyMod('mod_2', 2).ok, true);
  assert.equal(rt.applyMod('mod_3', 3).ok, true);
  assert.equal(rt.applyMod('mod_4', 4).code, 'mod_cap_exceeded');
  assert.equal(rt.applyMod('mod_1', 10).ok, true); // updating existing succeeds

  // Recipe & history caps
  rt.applyMessage({ type: 'CM_openRecipe', id: '100' });
  rt.applyMessage({ type: 'CM_openRecipe', id: '200' });
  rt.applyMessage({ type: 'CM_openRecipe', id: '300' });
  assert.deepEqual(rt.getSnapshot().recipes, ['200', '300']);
  assert.ok(rt.getSnapshot().history.length <= 4);

  // Subscriber cap
  const unsub1 = rt.subscribe(() => {});
  const unsub2 = rt.subscribe(() => {});
  assert.throws(() => rt.subscribe(() => {}), RangeError);
  unsub1();
  unsub2();

  // Malformed / unknown packets do not corrupt state
  assert.equal(rt.applyPacket(null).ok, false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2])).ok, false);
  assert.equal(rt.applyPacket(frameCtrl(999999, 1n, new Uint8Array([0]))).code, 'unsupported_controller_code');
  assert.equal(rt.applyPacket(new Uint8Array([1, 0, 0xde, 0xad, 0xbe, 0xef])).code, 'unknown_packet');
  assert.equal(rt.getSnapshot().stats.malformedPackets, 2);
  assert.equal(rt.getSnapshot().stats.unknownPackets, 2);

  // Reset restores defaults cleanly
  const resetSnap = rt.reset();
  assert.equal(resetSnap.modCount, 0);
  assert.equal(resetSnap.recipes.length, 0);
  assert.equal(resetSnap.stage, 'idle');
  assert.ok(DEFAULT_LIMITS.maxMods >= 1);
  assertDeepFrozen(resetSnap);
});

test('mock-DOM panel mount, interaction, XSS safety, and idempotent destroy', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const rt = createCraftingStageModsRuntime();
  const panel = mountCraftingStageModsPanel(container, rt, { document: doc });

  assert.ok(Object.isFrozen(panel));
  assert.equal(panel.el.dataset.parityFeature, 'crafting-stage-mods');
  assert.equal(container.children.length, 1);

  // Stage tracker buttons
  const stageBtns = panel.el.findAll((el) => el.dataset.role === 'stage-btn');
  assert.deepEqual(stageBtns.map((b) => b.dataset.stage), CRAFTING_STAGES);
  stageBtns[3].click(); // experiment
  assert.equal(rt.getSnapshot().stage, 'experiment');
  assert.equal(stageBtns[3].getAttribute('aria-pressed'), 'true');

  // Complexity input
  const compInput = panel.el.findAll((el) => el.dataset.role === 'complexity-input')[0];
  const compBtn = panel.el.findAll((el) => el.dataset.action === 'set-complexity')[0];
  compInput.value = '42';
  compBtn.click();
  assert.equal(rt.getSnapshot().complexity, 42);
  assert.ok(panel.el.findAll((el) => el.dataset.role === 'complexity-readout')[0].textContent.includes('42'));

  // Mod input + XSS payload renders strictly as textContent
  const xss = '<img src=x onerror=alert(1)><script>evil()</script>';
  const keyInput = panel.el.findAll((el) => el.dataset.role === 'mod-key-input')[0];
  const valInput = panel.el.findAll((el) => el.dataset.role === 'mod-value-input')[0];
  const applyBtn = panel.el.findAll((el) => el.dataset.action === 'apply-mod')[0];
  keyInput.value = xss;
  valInput.value = '25';
  applyBtn.click();

  const modRows = panel.el.findAll((el) => el.dataset.role === 'mod-row');
  assert.equal(modRows.length, 1);
  assert.ok(modRows[0].textContent.includes(xss));
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG' || el.tagName === 'SCRIPT').length, 0);

  // All 9 weighted attribute bars present
  const attrRows = panel.el.findAll((el) => el.dataset.role === 'attribute-row');
  assert.deepEqual(attrRows.map((r) => r.dataset.attr), QUALITY_ATTRIBUTES);

  // Reset button
  const resetBtn = panel.el.findAll((el) => el.dataset.action === 'reset')[0];
  resetBtn.click();
  assert.equal(rt.getSnapshot().modCount, 0);
  assert.equal(rt.getSnapshot().stage, 'idle');

  // Idempotent destroy cleans listeners and detaches element
  const rootEl = panel.el;
  assert.ok(rootEl.totalListeners() > 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(rootEl.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  rt.applyMod('after_destroy', 5);
  assert.equal(container.children.length, 0);
});

test('static hygiene: zero unsafe sinks, zero Node-only APIs, zero host paths, zero forbidden branding', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-crafting-stage-mods.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-crafting-stage-mods.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-crafting-stage-mods.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-crafting-stage-mods.js must have zero unsafe sinks');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must be free of Node-only APIs');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public module must be free of Node-only APIs');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib module contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public module contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test module contains host path');

  const forbiddenBrandRe = new RegExp(`\\b${'leg' + 'ends'}\\b`, 'i');
  assert.equal(forbiddenBrandRe.test(libSrc), false, 'lib module contains forbidden brand');
  assert.equal(forbiddenBrandRe.test(pubSrc), false, 'public module contains forbidden brand');
  assert.equal(forbiddenBrandRe.test(testSrc), false, 'test module contains forbidden brand');
});

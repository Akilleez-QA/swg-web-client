import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CM_FLAGS,
  encodeObjControllerMessage,
} from '../lib/parity/controller-messages.js';
import {
  CONTROLLER_WAVE2_CODES,
  encodeDraftSchematics,
  encodeCraftFillSlot,
  encodeCraftEmptySlot,
  encodeCraftExperiment,
} from '../lib/parity/controller-wave2.js';
import {
  CONTROLLER_WAVE3_CODES,
  encodeDraftSlots,
  encodeResourceWeights,
  encodeNextCraftingStage,
  encodeCraftCustomization,
  encodeCreatePrototype,
  encodeCraftingResult,
} from '../lib/parity/controller-wave3.js';
import {
  encodeBuffBuilderStartMessage,
  encodeBuffBuilderChangeMessage,
  BUFF_BUILDER_ORIGIN,
} from '../lib/parity/crafting-buff-messages.js';
import {
  RESOURCE_ATTRIBUTES,
  computeWeightedScore,
  createCraftingBenchRuntime,
} from '../lib/parity/live-crafting-bench.js';
import { mountCraftingBenchPanel } from '../public/parity-crafting-bench.js';

function objCtrl(code, target, rawPayload) {
  return encodeObjControllerMessage({
    flags: CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT,
    code,
    target,
    value: 0,
    rawPayload,
  });
}

function makeMockDocument() {
  const forbidHtml = (prop) => () => {
    throw new Error(`Forbidden DOM property accessed: ${prop}`);
  };

  function makeNode(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: '',
      textContent: '',
      value: '',
      disabled: false,
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      get firstChild() {
        return this.children[0] ?? null;
      },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
          this.children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      replaceChildren(...next) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        for (const c of next) this.appendChild(c);
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      setAttribute(name, val) {
        attrs.set(name, String(val));
      },
      getAttribute(name) {
        return attrs.get(name) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(type) {
        for (const fn of [...(listeners.get(type) ?? [])]) {
          fn({ type, target: this });
        }
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      findAll(predicate, out = []) {
        if (predicate(this)) out.push(this);
        for (const c of this.children) c.findAll(predicate, out);
        return out;
      },
    };
    Object.defineProperty(node, 'innerHTML', { get: forbidHtml('innerHTML'), set: forbidHtml('innerHTML') });
    Object.defineProperty(node, 'outerHTML', { get: forbidHtml('outerHTML'), set: forbidHtml('outerHTML') });
    Object.defineProperty(node, 'insertAdjacentHTML', { get: forbidHtml('insertAdjacentHTML') });
    return node;
  }

  return {
    createElement(tag) {
      return makeNode(tag);
    },
  };
}

test('RESOURCE_ATTRIBUTES exposes all 11 SWG attributes and computeWeightedScore handles math, missing attrs, and non-finite rejection', () => {
  assert.deepEqual(
    RESOURCE_ATTRIBUTES,
    ['OQ', 'CD', 'CR', 'DR', 'ER', 'FL', 'HR', 'MA', 'PE', 'SR', 'UT'],
  );
  assert.equal(Object.isFrozen(RESOURCE_ATTRIBUTES), true);

  // Full weighted calculation: (900*3 + 600*2 + 750*5) / 10 = (2700 + 1200 + 3750) / 10 = 765
  const fullScore = computeWeightedScore(
    { OQ: 900, CD: 600, CR: 500, DR: 500, ER: 500, FL: 500, HR: 500, MA: 500, PE: 500, SR: 500, UT: 750 },
    { OQ: 3, CD: 2, UT: 5 },
  );
  assert.equal(fullScore, 765);

  // Missing weighted attribute re-normalizes over present attributes
  const partialScore = computeWeightedScore(
    { OQ: 820 },
    { OQ: 50, FL: 50 },
  );
  assert.equal(partialScore, 820);

  // All weighted attributes missing or zero total weight yields 0
  assert.equal(computeWeightedScore({}, { OQ: 50, UT: 50 }), 0);
  assert.equal(computeWeightedScore({ OQ: 900 }, {}), 0);

  // Reject NaN, Infinity, -Infinity, negative values, and non-objects
  assert.throws(() => computeWeightedScore({ OQ: Number.NaN }, { OQ: 1 }), RangeError);
  assert.throws(() => computeWeightedScore({ OQ: Number.POSITIVE_INFINITY }, { OQ: 1 }), RangeError);
  assert.throws(() => computeWeightedScore({ OQ: Number.NEGATIVE_INFINITY }, { OQ: 1 }), RangeError);
  assert.throws(() => computeWeightedScore({ OQ: -10 }, { OQ: 1 }), RangeError);
  assert.throws(() => computeWeightedScore({ OQ: 500 }, { OQ: Number.NaN }), RangeError);
  assert.throws(() => computeWeightedScore({ OQ: 500 }, { OQ: Number.POSITIVE_INFINITY }), RangeError);
  assert.throws(() => computeWeightedScore({ OQ: 500 }, { OQ: -5 }), RangeError);
  assert.throws(() => computeWeightedScore(null, { OQ: 1 }), TypeError);
  assert.throws(() => computeWeightedScore({ OQ: 500 }, null), TypeError);
});

test('crafting bench runtime processes real binary crafting and buff ObjControllerMessage packets end-to-end', () => {
  const runtime = createCraftingBenchRuntime({
    experimentBudget: 6,
    resources: [
      { id: '9001', name: 'Doonium', stats: { OQ: 900, UT: 800, CD: 600 } },
      { id: '9002', name: 'Axidite', stats: { OQ: 500, UT: 400, CD: 300 } },
    ],
  });

  const events = [];
  const unsub = runtime.subscribe((snap) => events.push(snap));

  const toolId = '4001';
  const stationId = '4002';
  const manfSchemId = '4003';
  const protoId = '4004';

  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_draftSchematicsMessage,
    toolId,
    encodeDraftSchematics({
      toolId,
      stationId,
      schematics: [{ serverCrc: 0x1010, sharedCrc: 0x2020, category: 2 }],
    }),
  ));

  // resource index 8 = OQ (weight 2), resource index 10 = UT (weight 1)
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_resourceWeights,
    toolId,
    encodeResourceWeights({
      serverCrc: 0x1010,
      sharedCrc: 0x2020,
      assemblyWeights: [
        { attribute: 0, slot: -1, weights: [{ resource: 8, weight: 2 }, { resource: 10, weight: 1 }] },
      ],
      resourceMaxWeights: [
        { attribute: 0, slot: -1, weights: [{ resource: 8, weight: 2 }, { resource: 10, weight: 1 }] },
      ],
    }),
  ));

  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_draftSlotsMessage,
    toolId,
    encodeDraftSlots({
      toolId,
      manfSchemId,
      prototypeId: protoId,
      volume: 1,
      canManufacture: true,
      slots: [
        {
          name: { table: 'craft_weapon_ingredients_n', index: 0, name: 'barrel' },
          optional: false,
          hardpoint: '',
          options: [
            {
              name: { table: 'craft_weapon_ingredients_n', index: 0, name: 'metal' },
              ingredient: 'metal',
              type: 0,
              amountNeeded: 10,
            },
          ],
        },
        {
          name: { table: 'craft_weapon_ingredients_n', index: 1, name: 'grip' },
          optional: true,
          hardpoint: '',
          options: [
            {
              name: { table: 'craft_weapon_ingredients_n', index: 1, name: 'ore' },
              ingredient: 'ore',
              type: 0,
              amountNeeded: 10,
            },
          ],
        },
      ],
    }),
  ));

  assert.equal(runtime.getSnapshot().stage, 'draft');
  assert.equal(runtime.getSnapshot().slots.length, 2);
  assert.equal(runtime.getSnapshot().activeWeights.OQ, 2);
  assert.equal(runtime.getSnapshot().activeWeights.UT, 1);

  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_fillSchematicSlotMessage,
    toolId,
    encodeCraftFillSlot({ ingredient: '9001', slot: 0, option: 0, sequenceId: 1 }),
  ));

  const previewAfterSlot0 = runtime.computePreview();
  assert.equal(previewAfterSlot0.hasStats, true);
  assert.equal(previewAfterSlot0.filledSlots, 1);
  // (900*2 + 800*1) / 3 = 2600 / 3
  assert.ok(Math.abs(previewAfterSlot0.overallScore - (2600 / 3)) < 1e-6);

  // Fill then empty optional slot 1
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_fillSchematicSlotMessage,
    toolId,
    encodeCraftFillSlot({ ingredient: '9002', slot: 1, option: 0, sequenceId: 2 }),
  ));
  assert.equal(runtime.computePreview().filledSlots, 2);

  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_emptySchematicSlotMessage,
    toolId,
    encodeCraftEmptySlot({ slot: 1, targetContainer: '5000', sequenceId: 3 }),
  ));
  assert.equal(runtime.computePreview().filledSlots, 1);

  // Advance draft -> assembly -> experiment
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_nextCraftingStage,
    toolId,
    encodeNextCraftingStage({ sequenceId: 4 }),
  ));
  assert.equal(runtime.getSnapshot().stage, 'assembly');

  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE2_CODES.CM_experimentMessage,
    toolId,
    encodeCraftExperiment({
      sequenceId: 5,
      experiments: [{ attributeIndex: 0, experimentPoints: 4 }],
      coreLevel: 10,
    }),
  ));
  assert.equal(runtime.getSnapshot().stage, 'experiment');
  assert.equal(runtime.getSnapshot().experimentation.spent, 4);
  assert.equal(runtime.getSnapshot().experimentation.remaining, 2);

  // Customize -> prototype -> result
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_setCustomizationData,
    toolId,
    encodeCraftCustomization({
      name: 'Precision Barrel',
      appearance: 0,
      itemCount: 1,
      customizations: [{ property: 2, value: 88 }],
    }),
  ));
  assert.equal(runtime.getSnapshot().stage, 'customize');
  assert.equal(runtime.getSnapshot().customization.prop_2, 88);

  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_createPrototype,
    toolId,
    encodeCreatePrototype({ sequenceId: 6 }),
  ));
  assert.equal(runtime.getSnapshot().stage, 'summary');

  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_craftingResult,
    toolId,
    encodeCraftingResult({ requestId: 42, response: 0, sequenceId: 7 }),
  ));
  assert.equal(runtime.getSnapshot().result.type, 'CM_craftingResult');
  assert.equal(runtime.getSnapshot().result.requestId, 42);
  assert.equal(runtime.getSnapshot().result.response, 0);

  // BuffBuilder packets decoded via crafting-buff-messages.js
  runtime.applyPacket(encodeBuffBuilderStartMessage({
    bufferId: '6001',
    recipientId: '6002',
  }));
  assert.equal(runtime.getSnapshot().buffs.active, true);

  runtime.applyPacket(encodeBuffBuilderChangeMessage({
    bufferId: '6001',
    recipientId: '6002',
    bufferRequiredCredits: 5000,
    accepted: true,
    origin: BUFF_BUILDER_ORIGIN.O_SERVER,
    components: [{ name: 'crafting_assembly', count: 2, expertiseModifier: 1 }],
  }));
  assert.equal(runtime.getSnapshot().buffs.accepted, true);
  assert.equal(runtime.getSnapshot().buffs.credits, 5000);
  assert.equal(runtime.getSnapshot().buffs.components.length, 1);

  assert.ok(events.length >= 8);
  assert.equal(Object.isFrozen(runtime.getSnapshot()), true);
  assert.equal(Object.isFrozen(runtime.getSnapshot().preview), true);

  unsub();
});

test('experimentation cap is strictly enforced without mutating prior allocations', () => {
  const runtime = createCraftingBenchRuntime({
    experimentBudget: 5,
    schematics: [
      {
        id: 'dl44',
        name: 'DL-44 Blaster',
        experimentBudget: 5,
        slots: [{ key: 'frame', name: 'Frame', required: true, quantity: 5 }],
        properties: [{ label: 'Damage' }, { label: 'Speed' }],
        weights: { OQ: 50, UT: 50 },
      },
    ],
    resources: [{ id: 'res_1', name: 'Steel', stats: { OQ: 950, UT: 850 } }],
  });

  assert.equal(runtime.selectSchematic('dl44').ok, true);
  assert.equal(runtime.fillSlot(0, 'res_1', 5).ok, true);

  const okFirst = runtime.setExperimentation(0, 3);
  assert.equal(okFirst.ok, true);
  assert.equal(okFirst.spent, 3);
  assert.equal(okFirst.remaining, 2);

  // Exceeding cap on another property is rejected cleanly
  const overCap = runtime.setExperimentation(1, 3);
  assert.equal(overCap.ok, false);
  assert.equal(overCap.code, 'experiment_cap_exceeded');
  assert.equal(runtime.getSnapshot().experimentation.spent, 3);
  assert.equal(runtime.getSnapshot().experimentation.remaining, 2);

  // Reject invalid values
  assert.equal(runtime.setExperimentation(0, -1).ok, false);
  assert.equal(runtime.setExperimentation(0, 1.5).ok, false);
  assert.equal(runtime.setExperimentation(0, Number.NaN).ok, false);
  assert.equal(runtime.setExperimentation(0, Number.POSITIVE_INFINITY).ok, false);

  // Reallocating within cap works
  assert.equal(runtime.setExperimentation(0, 2).ok, true);
  assert.equal(runtime.setExperimentation(1, 3).ok, true);
  assert.equal(runtime.getSnapshot().experimentation.spent, 5);
  assert.equal(runtime.getSnapshot().experimentation.remaining, 0);
  assert.equal(runtime.getSnapshot().experimentation.riskPercent, 100);

  runtime.reset();
  assert.equal(runtime.getSnapshot().stage, 'idle');
  assert.equal(runtime.getSnapshot().experimentation.spent, 0);
});

test('mountCraftingBenchPanel mounts pure DOM, supports schematic/slot/experiment controls, updates live, and destroys cleanly', () => {
  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const runtime = createCraftingBenchRuntime({
    schematics: [
      {
        id: 'carbine_1',
        name: 'CDEF Carbine',
        experimentBudget: 4,
        slots: [{ key: 'casing', name: 'Casing', required: true, quantity: 8 }],
        properties: [{ label: 'Damage' }],
        weights: { OQ: 2, CD: 1 },
      },
    ],
    resources: [
      { id: 'r100', name: 'Doonium', stats: { OQ: 900, CD: 600 } },
    ],
  });

  const panel = mountCraftingBenchPanel(container, runtime, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'crafting-bench');
  assert.equal(container.children.length, 1);

  // 11 attribute preview bars rendered
  const attrBars = panel.el.findAll((n) => n.dataset.role === 'attribute-bar');
  assert.equal(attrBars.length, 11);

  // Select schematic via button click
  const schemButtons = panel.el.findAll((n) => n.dataset.role === 'schematic-button');
  assert.equal(schemButtons.length, 1);
  schemButtons[0].dispatchEvent('click');
  assert.equal(runtime.getSnapshot().stage, 'draft');

  // Fill slot via inputs + Fill button
  const resInput = panel.el.findAll((n) => n.dataset.role === 'slot-resource-input')[0];
  const qtyInput = panel.el.findAll((n) => n.dataset.role === 'slot-qty-input')[0];
  resInput.value = 'r100';
  qtyInput.value = '8';
  panel.el.findAll((n) => n.dataset.role === 'slot-fill-button')[0].dispatchEvent('click');

  assert.equal(runtime.getSnapshot().slots[0].filled, true);
  const overallLabel = panel.el.findAll((n) => n.dataset.role === 'overall-score')[0];
  // (900*2 + 600*1) / 3 = 800.0
  assert.match(overallLabel.textContent, /800\.0/);

  // Increment experimentation via button
  panel.el.findAll((n) => n.dataset.role === 'experiment-inc')[0].dispatchEvent('click');
  assert.equal(runtime.getSnapshot().experimentation.spent, 1);
  const expSummary = panel.el.findAll((n) => n.dataset.role === 'experiment-summary')[0];
  assert.match(expSummary.textContent, /Points: 1\/4/);

  // Apply crafting result packet and verify summary updates
  runtime.applyPacket(objCtrl(
    CONTROLLER_WAVE3_CODES.CM_craftingResult,
    '4001',
    encodeCraftingResult({ requestId: 9, response: 0, sequenceId: 1 }),
  ));
  const resultEl = panel.el.findAll((n) => n.dataset.role === 'result-summary')[0];
  assert.match(resultEl.textContent, /response=0/);

  // Destroy is idempotent and detaches cleanly
  const trackedButton = panel.el.findAll((n) => n.dataset.role === 'slot-empty-button')[0];
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(trackedButton.listenerCount('click'), 0);
});

test('public/parity-crafting-bench.js contains zero unsafe HTML or dynamic code sinks', () => {
  const srcPath = fileURLToPath(new URL('../public/parity-crafting-bench.js', import.meta.url));
  const src = readFileSync(srcPath, 'utf8');
  for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(src.includes(forbidden), false, `Forbidden sink in parity-crafting-bench.js: ${forbidden}`);
  }
});

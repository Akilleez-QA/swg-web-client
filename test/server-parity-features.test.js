import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PARITY_RUNTIME_KEYS,
  PARITY_FEATURE_KEYS,
  PARITY_FEATURE_KEYS_COMMITTED,
  PARITY_FEATURE_KEYS_STAGED,
  PARITY_FEATURE_REGISTRY,
  createLiveBridgeOrchestrator,
} from '../lib/parity/live-bridge-orchestrator.js';
import {
  PARITY_FEATURE_PANEL_KEYS,
  PARITY_HEADLESS_FEATURES,
  PARITY_FEATURE_PANEL_REGISTRY,
  mountParityFeatures,
} from '../public/parity-feature-mount.js';
import { buildAllScenarios } from '../lib/parity/protocol-simulator.js';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const FEATURE_MOUNT_PATH = join(REPO_ROOT, 'public/parity-feature-mount.js');

function createMockElement(tagName, ownerDocument) {
  const attrs = new Map();
  const children = [];
  const el = {
    tagName: String(tagName).toUpperCase(),
    className: '',
    textContent: '',
    ownerDocument,
    parentNode: null,
    children,
    setAttribute(name, value) {
      attrs.set(String(name), String(value));
    },
    getAttribute(name) {
      return attrs.has(String(name)) ? attrs.get(String(name)) : null;
    },
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      child.parentNode = el;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx === -1) return null;
      children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    queryAll(predicate, out = []) {
      if (predicate(el)) out.push(el);
      for (const child of children) {
        if (child && typeof child.queryAll === 'function') {
          child.queryAll(predicate, out);
        }
      }
      return out;
    },
  };
  return el;
}

function createMockDocument() {
  const doc = {
    createElement(tag) {
      return createMockElement(tag, doc);
    },
  };
  const body = createMockElement('body', doc);
  doc.body = body;
  return { doc, body };
}

test('default orchestrator preserves exact 8-tier behavior when options.features is omitted', () => {
  const orch = createLiveBridgeOrchestrator();

  assert.deepEqual(PARITY_RUNTIME_KEYS, [
    'worldEnv',
    'hud',
    'interaction',
    'combat',
    'character',
    'economy',
    'galaxy',
    'space',
  ]);
  assert.deepEqual(Object.keys(orch.runtimes), PARITY_RUNTIME_KEYS);
  assert.deepEqual(orch.enabledFeatures, []);
  assert.deepEqual(Object.keys(orch.features), []);

  const snap = orch.getSnapshot();
  assert.equal(Object.hasOwn(snap, 'features'), false);
  assert.equal(Object.hasOwn(snap.stats, 'ticksRun'), false);
  assert.deepEqual(Object.keys(snap.tiers), PARITY_RUNTIME_KEYS);

  const scenarios = buildAllScenarios();
  const pktRes = orch.ingestPacket(scenarios[0].packets[0].bytes);
  assert.equal(pktRes.ok, true);
  assert.deepEqual(pktRes.errors, []);

  // tick() is a safe no-op when no features are enabled.
  const tickRes = orch.tick(16);
  assert.equal(tickRes.ok, true);
  assert.deepEqual(tickRes.ticked, []);
  assert.deepEqual(tickRes.errors, []);
  assert.equal(orch.getFeatureSnapshot('terrainStream'), null);
});

test('PARITY_FEATURE_KEYS registry exposes all 59 Wave 9C keys with accurate special names', () => {
  assert.equal(PARITY_FEATURE_KEYS_COMMITTED.length, 32);
  assert.equal(PARITY_FEATURE_KEYS_STAGED.length, 27);
  assert.equal(PARITY_FEATURE_KEYS.length, 59);
  assert.equal(Object.isFrozen(PARITY_FEATURE_KEYS), true);
  assert.equal(Object.isFrozen(PARITY_FEATURE_REGISTRY), true);
  assert.deepEqual(PARITY_FEATURE_PANEL_KEYS, PARITY_FEATURE_KEYS);
  assert.deepEqual(PARITY_HEADLESS_FEATURES, ['terrainStream']);

  assert.equal(PARITY_FEATURE_REGISTRY.housingStructures.factory, 'createHousingRuntime');
  assert.equal(PARITY_FEATURE_REGISTRY.housingStructures.panelMount, 'mountHousingPanel');
  assert.equal(PARITY_FEATURE_REGISTRY.jtlShipyard.factory, 'createShipyardRuntime');
  assert.equal(PARITY_FEATURE_REGISTRY.jtlShipyard.panelMount, 'mountShipyardPanel');
  assert.equal(PARITY_FEATURE_REGISTRY.minimapCanvas.factory, 'createMinimapRuntime');
  assert.equal(PARITY_FEATURE_REGISTRY.minimapCanvas.panelMount, 'mountMinimapPanel');

  assert.equal(PARITY_FEATURE_REGISTRY.terrainStream.panelFile, null);
  assert.equal(PARITY_FEATURE_REGISTRY.terrainStream.panelMount, null);
  assert.equal(PARITY_FEATURE_PANEL_REGISTRY.terrainStream.panelFile, null);
  assert.equal(PARITY_FEATURE_REGISTRY.protocolHarness.supportsPacket, true);
  assert.equal(PARITY_FEATURE_REGISTRY.protocolHarness.supportsMessage, false);
});

test('opt-in feature activation wires shortened factories, tick fan-out, and deepFreeze snapshots', () => {
  const orch = createLiveBridgeOrchestrator({
    features: [
      'housingStructures',
      'jtlShipyard',
      'minimapCanvas',
      'buffCooldownHud',
      'protocolHarness',
      'terrainStream',
    ],
  });

  assert.deepEqual(orch.enabledFeatures, [
    'housingStructures',
    'jtlShipyard',
    'minimapCanvas',
    'buffCooldownHud',
    'protocolHarness',
    'terrainStream',
  ]);
  assert.equal(Object.isFrozen(orch.features), true);
  assert.deepEqual(Object.keys(orch.runtimes), PARITY_RUNTIME_KEYS);

  const snap = orch.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.features), true);
  assert.equal(Object.isFrozen(snap.features.housingStructures), true);
  assert.equal(Object.isFrozen(snap.features.jtlShipyard), true);
  assert.equal(Object.isFrozen(snap.features.terrainStream), true);
  assert.equal(snap.stats.ticksRun, 0);

  // Feature-specific snapshot accessor returns a deep-frozen copy.
  const minimapSnap = orch.getFeatureSnapshot('minimapCanvas');
  assert.ok(minimapSnap && typeof minimapSnap === 'object');
  assert.equal(Object.isFrozen(minimapSnap), true);
  assert.throws(() => {
    minimapSnap.mode = 'mutated';
  }, TypeError);

  // Disabled feature returns null from getFeatureSnapshot & is rejected by dispatchAction.
  assert.equal(orch.getFeatureSnapshot('audioFx'), null);
  assert.equal(orch.dispatchAction('audioFx', 'getSnapshot').ok, false);

  // tick() fans out strictly to features implementing tick() without errors.
  const tickRes = orch.tick(100);
  assert.equal(tickRes.ok, true);
  assert.deepEqual(tickRes.errors, []);
  assert.deepEqual(tickRes.ticked, ['buffCooldownHud']);
  assert.equal(tickRes.snapshot.stats.ticksRun, 1);

  // Packet/message ingestion skips packet-less and message-less features cleanly.
  const scenarios = buildAllScenarios();
  const pktRes = orch.ingestPacket(scenarios[0].packets[0].bytes);
  assert.equal(pktRes.ok, true);
  assert.deepEqual(pktRes.errors, []);

  const msgRes = orch.ingestMessage({ type: 'ServerTimeMessage', timeSeconds: 420 });
  assert.equal(msgRes.ok, true);
  assert.deepEqual(msgRes.errors, []);

  // Object-map opt-in syntax works identically.
  const orchMap = createLiveBridgeOrchestrator({
    features: { housingStructures: true, audioFx: false },
  });
  assert.deepEqual(orchMap.enabledFeatures, ['housingStructures']);
});

test('unknown keys and prototype keys are rejected in orchestrator and feature mount', () => {
  const { doc, body } = createMockDocument();

  for (const bad of ['__proto__', 'constructor', 'prototype', 'toString', 'notARealFeature', 'hud']) {
    assert.throws(
      () => createLiveBridgeOrchestrator({ features: [bad] }),
      RangeError,
      `orchestrator array should reject ${bad}`,
    );
    const map = Object.create(null);
    map[bad] = true;
    assert.throws(
      () => createLiveBridgeOrchestrator({ features: map }),
      RangeError,
      `orchestrator map should reject ${bad}`,
    );
    assert.throws(
      () => mountParityFeatures(body, { document: doc, features: [bad] }),
      RangeError,
      `mountParityFeatures should reject ${bad}`,
    );
  }

  assert.throws(
    () => createLiveBridgeOrchestrator({ features: 'terrainStream' }),
    TypeError,
  );
  assert.throws(
    () => mountParityFeatures(body, { document: doc, features: 42 }),
    TypeError,
  );
});

test('headless and partial-method feature guards prevent runtime errors', () => {
  const orch = createLiveBridgeOrchestrator({
    features: ['terrainStream', 'minimapCanvas', 'protocolHarness', 'macrosHotbars', 'optionsKeybinds'],
    overrides: {
      terrainStream: {
        getSnapshot() { return { ok: true, chunks: 0 }; },
        reset() {},
      },
    },
  });

  const pktRes = orch.ingestPacket(new Uint8Array([0, 1, 2, 3, 4, 5]));
  // Core 8 may emit decode errors on synthetic bytes, but none of the headless features may error.
  const featureErrors = pktRes.errors.filter((e) => orch.enabledFeatures.includes(e.tier));
  assert.deepEqual(featureErrors, []);

  const msgRes = orch.ingestMessage({ type: 'BiographyUpdate', text: 'guard test' });
  const msgFeatureErrors = msgRes.errors.filter((e) => orch.enabledFeatures.includes(e.tier));
  assert.deepEqual(msgFeatureErrors, []);

  const tickRes = orch.tick(50);
  assert.equal(tickRes.ok, true);
  assert.deepEqual(tickRes.ticked, []);
  assert.deepEqual(tickRes.errors, []);

  const resetSnap = orch.reset();
  assert.equal(resetSnap.stats.ticksRun, 0);
  assert.deepEqual(resetSnap.features.terrainStream, { ok: true, chunks: 0 });
});

test('mock-DOM mount, update, fault isolation, headless skip, and idempotent destroy', () => {
  const { doc, body } = createMockDocument();
  const events = [];

  const handle = mountParityFeatures(body, {
    document: doc,
    title: 'SWG Source Features',
    features: ['housingStructures', 'terrainStream', 'jtlShipyard', 'audioFx'],
    runtimes: {
      housingStructures: { name: 'housing-rt' },
      jtlShipyard: { name: 'shipyard-rt' },
    },
    modules: {
      housingStructures: {
        mountHousingPanel(slot, rt) {
          events.push(`mount:housing:${rt.name}`);
          const label = doc.createElement('span');
          label.textContent = 'Housing Ready';
          slot.appendChild(label);
          return {
            update(snap) {
              events.push(`update:housing:${snap && snap.lotCount}`);
              label.textContent = `Lots: ${snap && snap.lotCount}`;
            },
            destroy() {
              events.push('destroy:housing');
            },
          };
        },
      },
      mountShipyardPanel() {
        throw new Error('shipyard panel boom');
      },
    },
  });

  assert.equal(body.children.length, 1);
  assert.deepEqual(handle.headless, ['terrainStream']);
  assert.deepEqual(handle.skipped, ['audioFx']);
  assert.deepEqual(Object.keys(handle.mounted), ['housingStructures']);
  assert.equal(handle.errors.length, 1);
  assert.equal(handle.errors[0].featureKey, 'jtlShipyard');
  assert.equal(handle.errors[0].error, 'shipyard panel boom');

  const errorNodes = handle.el.queryAll((el) => el.className === 'parity-feature-error');
  assert.equal(errorNodes.length, 1);
  assert.equal(errorNodes[0].textContent, 'jtlShipyard: shipyard panel boom');

  handle.update({ features: { housingStructures: { lotCount: 3 } } });
  assert.ok(events.includes('update:housing:3'));

  handle.destroy();
  handle.destroy();
  assert.equal(body.children.length, 0);
  assert.equal(handle.getState().destroyed, true);
  assert.equal(events.filter((e) => e === 'destroy:housing').length, 1);
});

test('public/parity-feature-mount.js contains zero unsafe sinks, dynamic eval, or Node-only globals', () => {
  const src = readFileSync(FEATURE_MOUNT_PATH, 'utf8');
  const forbiddenPatterns = [
    ['innerHTML', /\binnerHTML\b/],
    ['outerHTML', /\bouterHTML\b/],
    ['insertAdjacentHTML', /\binsertAdjacentHTML\b/],
    ['document.write', /\bdocument\.write\b/],
    ['eval()', /\beval\s*\(/],
    ['new Function', /\bnew\s+Function\b/],
    ['process global', /\bprocess\./],
    ['Buffer global', /\bBuffer\./],
    ['require()', /\brequire\s*\(/],
    ['node: import', /['"]node:/],
  ];
  for (const [label, re] of forbiddenPatterns) {
    assert.equal(re.test(src), false, `public/parity-feature-mount.js must not contain ${label}`);
  }
});

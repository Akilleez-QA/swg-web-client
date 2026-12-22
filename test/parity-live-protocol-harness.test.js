import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import {
  BASELINE_PACKAGE_IDS,
  OBJECT_TAGS,
  VECTOR_DELTA_CMDS,
} from '../lib/parity/object-baselines.js';
import {
  encodeStfTable,
} from '../lib/parity/iff-format-helpers.js';
import {
  ArchiveWriter,
} from '../lib/parity/swg-archive-codecs.js';
import {
  listScenarios as simListScenarios,
} from '../lib/parity/protocol-simulator.js';
import {
  INSPECTOR_TABS,
  TRACKED_OBJECT_TAGS,
  createProtocolHarnessRuntime,
} from '../lib/parity/live-protocol-harness.js';
import {
  mountProtocolHarnessPanel,
} from '../public/parity-protocol-harness.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

function makeObjectEnvelope(msgName, targetId, wireTag, packageId, payloadBytes) {
  const w = new ArchiveWriter();
  w.u16(5)
    .u32(opcode(msgName))
    .i64(targetId)
    .u8(wireTag.charCodeAt(0))
    .u8(wireTag.charCodeAt(1))
    .u8(wireTag.charCodeAt(2))
    .u8(wireTag.charCodeAt(3))
    .u8(packageId)
    .u32(payloadBytes.byteLength)
    .raw(payloadBytes);
  return w.toUint8Array();
}

function writeWide(w, str) {
  w.u32(str.length);
  for (let i = 0; i < str.length; i += 1) {
    w.u16(str.charCodeAt(i));
  }
}

function writeAscii(w, str) {
  const enc = new TextEncoder().encode(str);
  w.u16(enc.byteLength).raw(enc);
}

function buildScltBaselinePkg6(targetId, label) {
  const p = new ArchiveWriter();
  p.u16(4); // authServerProcessId, descriptionStringId, cellLabel, labelLocationOffset
  p.u32(1);
  writeAscii(p, 'cell_d');
  p.u32(0);
  writeAscii(p, 'main');
  writeWide(p, label);
  p.f32(0).f32(0).f32(0);
  return makeObjectEnvelope('BaselinesMessage', targetId, OBJECT_TAGS.SCLT, BASELINE_PACKAGE_IDS.SHARED_NP, p.toUint8Array());
}

function buildScltDeltaLabelPkg6(targetId, label) {
  const p = new ArchiveWriter();
  p.u16(1).u16(2); // 1 field: index 2 (cellLabel)
  writeWide(p, label);
  return makeObjectEnvelope('DeltasMessage', targetId, OBJECT_TAGS.SCLT, BASELINE_PACKAGE_IDS.SHARED_NP, p.toUint8Array());
}

function buildTanoBaselinePkg3(targetId, name, count = 1) {
  const p = new ArchiveWriter();
  p.u16(13);
  p.f32(1.0); // complexity
  writeAscii(p, 'item_n');
  p.u32(0);
  writeAscii(p, 'crate');
  writeWide(p, name); // objectName
  p.i32(2); // volume
  p.u32(0); // pvpFactionId
  p.i32(0); // pvpType
  writeAscii(p, ''); // appearanceData
  p.u32(0).u32(0); // components (empty AutoDeltaSet)
  p.i32(0); // condition
  p.i32(count); // count
  p.i32(0); // damageTaken
  p.i32(500); // maxHitPoints
  p.u8(1); // visible
  return makeObjectEnvelope('BaselinesMessage', targetId, OBJECT_TAGS.TANO, BASELINE_PACKAGE_IDS.SHARED, p.toUint8Array());
}

function buildTanoDeltaComponentsWithGap(targetId, revision, compId) {
  const p = new ArchiveWriter();
  p.u16(1).u16(7); // field 7 = components (AutoDeltaSet<int32>)
  p.u32(1).u32(revision); // count=1, revision=<gap>
  p.u8(1).i32(compId); // SET_DELTA_CMDS.INSERT = 1
  return makeObjectEnvelope('DeltasMessage', targetId, OBJECT_TAGS.TANO, BASELINE_PACKAGE_IDS.SHARED, p.toUint8Array());
}

function buildCreoBaselineComponentsGap(targetId, revision) {
  const p = new ArchiveWriter();
  p.u16(1).u16(21); // attributes vector in CREO pkg6
  p.u32(1).u32(revision).u8(VECTOR_DELTA_CMDS.SET).u16(0).i32(123);
  return makeObjectEnvelope('DeltasMessage', targetId, OBJECT_TAGS.CREO, BASELINE_PACKAGE_IDS.SHARED_NP, p.toUint8Array());
}

function assertDeepFrozen(val, seen = new WeakSet()) {
  if (val === null || typeof val !== 'object') return;
  if (seen.has(val)) return;
  seen.add(val);
  assert.equal(Object.isFrozen(val), true, 'Expected object to be frozen');
  for (const key of Object.keys(val)) {
    assertDeepFrozen(val[key], seen);
  }
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.className = '';
      this.textContent = '';
      this.type = '';
      this.value = '';
      this.selected = false;
      this.hidden = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this._listeners = new Map();
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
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
    addEventListener(type, fn) {
      let set = this._listeners.get(type);
      if (!set) {
        set = new Set();
        this._listeners.set(type, set);
      }
      set.add(fn);
    }
    removeEventListener(type, fn) {
      const set = this._listeners.get(type);
      if (set) set.delete(fn);
    }
    dispatchEvent(type, ev = {}) {
      const set = this._listeners.get(type);
      if (!set) return;
      const eventObj = { type, target: this, preventDefault() {}, ...ev };
      for (const fn of [...set]) fn(eventObj);
    }
    queryByAttr(attr, val) {
      const out = [];
      const walk = (node) => {
        if (node.getAttribute(attr) === val) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    queryByData(key, val) {
      const out = [];
      const walk = (node) => {
        if (node.dataset && node.dataset[key] === val) out.push(node);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return out;
    }
    collectText() {
      const parts = [];
      const walk = (node) => {
        if (node.textContent) parts.push(node.textContent);
        for (const c of node.children) walk(c);
      };
      walk(this);
      return parts.join(' | ');
    }
    listenerCount() {
      let total = 0;
      for (const set of this._listeners.values()) total += set.size;
      for (const c of this.children) total += c.listenerCount();
      return total;
    }
  }

  const document = {
    createElement(tag) {
      return new MockElement(tag);
    },
  };
  return { document, MockElement };
}

test('createProtocolHarnessRuntime returns frozen 12-method API and lists all 7 scenarios', () => {
  const runtime = createProtocolHarnessRuntime();
  assert.equal(Object.isFrozen(runtime), true);
  assert.deepEqual(Object.keys(runtime).sort(), [
    'applyObjectPacket',
    'applyPacket',
    'clearHistory',
    'decodeStf',
    'getObjectState',
    'getSnapshot',
    'listScenarios',
    'reset',
    'roundTripArchive',
    'runScenario',
    'stepNext',
    'subscribe',
  ]);
  assert.deepEqual([...INSPECTOR_TABS], ['scenarios', 'trace', 'objects', 'archive']);
  assert.equal(TRACKED_OBJECT_TAGS.TANO, OBJECT_TAGS.TANO);
  assert.equal(TRACKED_OBJECT_TAGS.SCLT, OBJECT_TAGS.SCLT);

  const scenarios = runtime.listScenarios();
  assert.equal(scenarios.length, 7);
  assert.deepEqual([...scenarios], simListScenarios());
  assert.equal(Object.isFrozen(scenarios), true);

  const snap = runtime.getSnapshot();
  assertDeepFrozen(snap);
  assert.equal(snap.coverage.wireMessages, 250);
  assert.equal(snap.coverage.controllerCodecs, 174);
  assert.equal(snap.coverage.objectTags, 17);
});

test('all 7 protocol-simulator scenarios run end-to-end with zero failures', () => {
  const runtime = createProtocolHarnessRuntime();
  const scenarios = runtime.listScenarios();

  for (const name of scenarios) {
    const result = runtime.runScenario(name);
    assert.equal(result.ok, true, `Scenario ${name} failed: ${JSON.stringify(result.roundTrip?.errors)}`);
    assert.equal(result.name, name);
    assert.equal(result.failed, 0);
    assert.equal(result.decoded, result.total);
    assert.equal(result.roundTrip.failed, 0);
    assert.equal(result.roundTrip.decoded, result.roundTrip.total);

    const snap = runtime.getSnapshot();
    assert.equal(snap.activeScenario, name);
    assert.equal(snap.scenarioComplete, true);
    assert.equal(snap.history.length, result.total);
    assertDeepFrozen(snap);
  }

  // Unknown scenario & prototype keys fail gracefully.
  assert.equal(runtime.runScenario('__proto__').ok, false);
  assert.equal(runtime.runScenario('constructor').ok, false);
  assert.equal(runtime.runScenario('no-such-scenario').ok, false);
});

test('indoor-dungeon populates TANO/SCLT ObjectDeltaAccumulator state, deltas, and destroyed tombstone', () => {
  const runtime = createProtocolHarnessRuntime();
  const res = runtime.runScenario('indoor-dungeon');
  assert.equal(res.ok, true);
  assert.equal(res.activeScene, 'dungeon1');
  assert.deepEqual(res.tanoIds, ['1000005']);
  assert.deepEqual(res.scltIds, ['1000002']);

  const cell = runtime.getObjectState('1000002');
  assert.equal(cell.tagName, 'SCLT');
  assert.equal(cell.wireTag, OBJECT_TAGS.SCLT);
  assert.equal(cell.fields.cellLabel, 'Inner Sanctum'); // delta updated from 'Entry Chamber'
  assert.equal(cell.destroyed, false);

  const crate = runtime.getObjectState('1000005');
  assert.equal(crate.tagName, 'TANO');
  assert.equal(crate.wireTag, OBJECT_TAGS.TANO);
  assert.equal(crate.fields.objectName, 'Supply Crate');
  assert.equal(crate.fields.count, 3);
  assert.equal(crate.fields.maxHitPoints, 250);
  assert.equal(crate.destroyed, true);

  const snap = runtime.getSnapshot();
  assert.equal(snap.tanoCount, 1);
  assert.equal(snap.scltCount, 1);
  assert.equal(snap.tagCounts[OBJECT_TAGS.TANO], 1);
  assert.equal(snap.tagCounts[OBJECT_TAGS.SCLT], 1);

  // Forbidden / invalid object IDs return null cleanly.
  assert.equal(runtime.getObjectState('__proto__'), null);
  assert.equal(runtime.getObjectState('constructor'), null);
  assert.equal(runtime.getObjectState('prototype'), null);
  assert.equal(runtime.getObjectState(NaN), null);
  assert.equal(runtime.getObjectState(null), null);
});

test('stepNext advances one packet at a time and stops cleanly at scenario end', () => {
  const runtime = createProtocolHarnessRuntime();
  const first = runtime.stepNext();
  assert.equal(first.ok, true);
  assert.equal(first.index, 0);
  assert.equal(first.done, false);
  assert.equal(runtime.getSnapshot().history.length, 1);

  let steps = 1;
  let last = first;
  while (!last.done && steps < 100) {
    last = runtime.stepNext();
    assert.equal(last.ok, true);
    steps += 1;
  }
  assert.equal(last.done, true);
  assert.equal(steps, last.total);

  const extra = runtime.stepNext();
  assert.equal(extra.ok, false);
  assert.equal(extra.done, true);
  assert.equal(extra.error, 'scenario_complete');
});

test('applyObjectPacket merges TANO/SCLT baselines, deltas, revision gaps, and rejects malformed inputs', () => {
  const runtime = createProtocolHarnessRuntime();

  const scltBase = runtime.applyObjectPacket(buildScltBaselinePkg6('9001', 'Alpha Cell'));
  assert.equal(scltBase.ok, true);
  assert.equal(scltBase.tagName, 'SCLT');
  assert.equal(scltBase.applied, true);
  assert.equal(scltBase.objectState.fields.cellLabel, 'Alpha Cell');

  const scltDelta = runtime.applyObjectPacket(buildScltDeltaLabelPkg6('9001', 'Beta Cell'));
  assert.equal(scltDelta.ok, true);
  assert.equal(scltDelta.objectState.fields.cellLabel, 'Beta Cell');

  const tanoBase = runtime.applyObjectPacket(buildTanoBaselinePkg3('9002', 'Field Kit', 4));
  assert.equal(tanoBase.ok, true);
  assert.equal(tanoBase.tagName, 'TANO');
  assert.equal(tanoBase.objectState.fields.objectName, 'Field Kit');

  // Revision gap on AutoDeltaSet components (expected rev 0 -> received 5).
  const tanoGap = runtime.applyObjectPacket(buildTanoDeltaComponentsWithGap('9002', 5, 77));
  assert.equal(tanoGap.ok, true);
  assert.equal(tanoGap.objectState.gaps.length, 1);
  assert.equal(tanoGap.objectState.gaps[0].fieldName, 'components');
  assert.equal(tanoGap.objectState.gaps[0].received, 5);

  // Offset Uint8Array view works cleanly without Buffer assumption.
  const baseBytes = buildCreoBaselineComponentsGap('9003', 3);
  const padded = new Uint8Array(baseBytes.byteLength + 10);
  padded.set(baseBytes, 7);
  const view = padded.subarray(7, 7 + baseBytes.byteLength);
  const creoRes = runtime.applyObjectPacket(view);
  assert.equal(creoRes.ok, true);
  assert.equal(creoRes.tagName, 'CREO');

  // Malformed, truncated, non-object, and non-Uint8Array inputs fail safely.
  assert.equal(runtime.applyObjectPacket(new Uint8Array([1, 2])).ok, false);
  assert.equal(runtime.applyObjectPacket('not-bytes').ok, false);
  assert.equal(runtime.applyPacket(null).ok, false);
  assert.equal(runtime.applyPacket(new Uint8Array(3)).ok, false);

  const nonObj = new ArchiveWriter().u16(1).u32(opcode('CmdSceneReady')).toUint8Array();
  assert.equal(runtime.applyObjectPacket(nonObj).error, 'not_object_message');
});

test('roundTripArchive round-trips ArchiveReader/ArchiveWriter types and enforces guards', () => {
  const runtime = createProtocolHarnessRuntime({ maxArchiveFields: 24 });
  const res = runtime.roundTripArchive({
    fields: [
      { name: 'flag', type: 'bool', value: true },
      { name: 'byte', type: 'u8', value: 250 },
      { name: 'word', type: 'u16', value: 65000 },
      { name: 'dword', type: 'u32', value: 0xdeadbeef },
      { name: 'sint', type: 'i32', value: -42 },
      { name: 'id64', type: 'i64', value: '9007199254740993' },
      { name: 'speed', type: 'f32', value: 3.5 },
      { name: 'label', type: 'string', value: 'Mos Eisley' },
      { name: 'wide', type: 'unicode', value: 'Cantina ♪' },
      { name: 'netId', type: 'networkId', value: '1234567890123' },
      { name: 'sid', type: 'stringId', value: { table: 'item_n', textIndex: 7, text: 'blaster' } },
      { name: 'pos', type: 'vector', value: { x: 1, y: 2.5, z: -3 } },
      { name: 'rot', type: 'quaternion', value: { x: 0, y: 0, z: 0, w: 1 } },
      { name: 'xform', type: 'transform', value: { rotation: { x: 0, y: 0, z: 0, w: 1 }, position: { x: 10, y: 20, z: 30 } } },
      { name: 'loc', type: 'location', value: { coordinates: { x: 5, y: 6, z: 7 }, cell: '0', sceneIdCrc: 42 } },
      { name: 'avatar', type: 'chatAvatarId', value: { gameCode: 'SWG', cluster: 'tatooine', name: 'alden' } },
      { name: 'bits', type: 'bitArray', value: { numBits: 12, bytes: [0xab, 0x0f] } },
    ],
  });

  assert.equal(res.ok, true);
  assert.equal(res.matched, true);
  assert.equal(res.remaining, 0);
  assert.equal(res.fields.length, 17);
  for (const f of res.fields) {
    assert.equal(f.matched, true, `Field ${f.name} (${f.type}) mismatch`);
  }
  assertDeepFrozen(res);

  // Guard checks: non-finite float, prototype key, out-of-range int, sparse array.
  assert.equal(runtime.roundTripArchive({ fields: [{ name: 'bad', type: 'f32', value: NaN }] }).ok, false);
  assert.equal(runtime.roundTripArchive({ fields: [{ name: 'bad', type: 'f32', value: Infinity }] }).ok, false);
  assert.equal(runtime.roundTripArchive({ fields: [{ name: '__proto__', type: 'u8', value: 1 }] }).ok, false);
  assert.equal(runtime.roundTripArchive({ fields: [{ name: 'constructor', type: 'u8', value: 1 }] }).ok, false);
  assert.equal(runtime.roundTripArchive({ fields: [{ name: 'oob', type: 'u8', value: 999 }] }).ok, false);
  const sparse = [];
  sparse[1] = { type: 'u8', value: 1 };
  assert.equal(runtime.roundTripArchive({ fields: sparse }).ok, false);
});

test('iff-format-helpers integration: IFF build/validate/readSafeCString and STF encode/parse/format XSS safety', () => {
  const runtime = createProtocolHarnessRuntime();

  const iffOk = runtime.roundTripArchive({
    kind: 'iff',
    formType: 'TEST',
    chunks: [
      { tag: 'INFO', cstring: 'Mos Eisley' },
      { tag: 'DATA', text: 'hello' },
    ],
  });
  assert.equal(iffOk.ok, true);
  assert.equal(iffOk.validation.ok, true);
  assert.equal(iffOk.validation.formType, 'TEST');
  assert.equal(iffOk.validation.chunkCount, 3); // FORM + 2 chunks
  assert.equal(iffOk.cstrings[0].result.ok, true);
  assert.equal(iffOk.cstrings[0].result.value, 'Mos Eisley');

  // Truncated C-string maxLength fails safely.
  const iffBadCstr = runtime.roundTripArchive({
    kind: 'iff',
    formType: 'TEST',
    chunks: [{ tag: 'INFO', cstring: 'TooLongString', maxLength: 4 }],
  });
  assert.equal(iffBadCstr.ok, false);
  assert.equal(iffBadCstr.cstrings[0].result.error, 'max_length_exceeded');

  // STF round-trip with XSS payload & prototype key in proseArgs.
  const stfRt = runtime.roundTripArchive({
    kind: 'stf',
    entries: [
      { id: 1, key: 'greet', value: 'Hello %TT {name}' },
      { id: 2, key: 'xss', value: '<script>alert(1)</script>' },
    ],
    previewKey: 'greet',
    proseArgs: {
      TT: '<b>Pilot</b>',
      name: 'Alden',
      __proto__: 'EVIL',
      constructor: 'BAD',
    },
  });
  assert.equal(stfRt.ok, true);
  assert.equal(stfRt.count, 2);
  assert.equal(stfRt.preview, 'Hello &lt;b&gt;Pilot&lt;/b&gt; Alden');
  assert.equal(stfRt.entries[1].formatted, '&lt;script&gt;alert(1)&lt;/script&gt;');

  // Direct decodeStf call + invalid input.
  const rawStf = encodeStfTable([{ id: 10, key: 'welcome', value: 'Welcome {user}' }]);
  const decoded = runtime.decodeStf(rawStf, { proseArgs: { user: 'Mara' } });
  assert.equal(decoded.ok, true);
  assert.equal(decoded.count, 1);
  assert.equal(decoded.preview, 'Welcome Mara');

  assert.equal(runtime.decodeStf(new Uint8Array([0, 1, 2])).ok, false);
  assert.equal(runtime.decodeStf('bad-input').ok, false);
});

test('bounded caps, clearHistory, reset, and isolated subscribe lifecycle', () => {
  const runtime = createProtocolHarnessRuntime({ maxHistory: 5, maxSubscribers: 2 });

  const seen = [];
  const unsub1 = runtime.subscribe((snap) => seen.push(snap.stats.totalPackets));
  const unsub2 = runtime.subscribe(() => {
    throw new Error('boom listener');
  });
  assert.throws(() => runtime.subscribe(() => {}), RangeError);

  runtime.runScenario('indoor-dungeon');
  assert.equal(runtime.getSnapshot().history.length, 5);
  assert.ok(seen.length >= 1);

  runtime.clearHistory();
  assert.equal(runtime.getSnapshot().history.length, 0);
  assert.equal(runtime.getSnapshot().objects.length, 0);
  assert.equal(runtime.getSnapshot().activeScenario, 'indoor-dungeon');

  // Double unsubscribe is idempotent.
  unsub1();
  unsub1();
  unsub2();
  const countAfterUnsub = seen.length;
  runtime.reset();
  assert.equal(seen.length, countAfterUnsub);
  assert.equal(runtime.getSnapshot().activeScenario, null);
  assert.equal(runtime.getSnapshot().stats.totalPackets, 0);
});

test('mountProtocolHarnessPanel renders 4 tabs, Run/Step/Clear, TANO/SCLT filter, XSS textContent, and idempotent destroy', () => {
  const { document } = createMockDom();
  const container = document.createElement('div');
  const runtime = createProtocolHarnessRuntime();
  const panel = mountProtocolHarnessPanel(container, runtime, { document });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'protocol-harness');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'protocol-harness');
  assert.equal(container.children.length, 1);

  // All 4 tabs present.
  const tabBtns = panel.el.queryByAttr('role', 'tab');
  assert.deepEqual(
    tabBtns.map((b) => b.textContent),
    ['Scenarios', 'Packet Trace', 'Objects (TANO/SCLT)', 'Archive/IFF'],
  );

  // Switch to Packet Trace tab via click and keyboard arrow.
  tabBtns[1].dispatchEvent('click');
  assert.equal(tabBtns[1].getAttribute('aria-selected'), 'true');
  assert.equal(panel.el.queryByData('panel', 'trace')[0].hidden, false);
  assert.equal(panel.el.queryByData('panel', 'scenarios')[0].hidden, true);
  tabBtns[1].dispatchEvent('keydown', { key: 'ArrowRight' });
  assert.equal(tabBtns[2].getAttribute('aria-selected'), 'true');

  // Run & Step & Clear controls.
  const runBtn = panel.el.queryByData('role', 'run-btn')[0];
  runBtn.dispatchEvent('click');
  assert.match(panel.el.collectText(), /Scene: dungeon1/);
  assert.match(panel.el.collectText(), /TANO: 1/);
  assert.match(panel.el.collectText(), /SCLT: 1/);

  // Filter objects strictly to SCLT.
  const scltFilter = panel.el.queryByData('tagFilter', 'SCLT')[0];
  scltFilter.dispatchEvent('click');
  const objPanel = panel.el.queryByData('panel', 'objects')[0];
  assert.match(objPanel.collectText(), /Inner Sanctum/);
  assert.equal(/Supply Crate/.test(objPanel.collectText()), false);

  // Clear control clears trace & objects.
  panel.el.queryByData('role', 'clear-btn')[0].dispatchEvent('click');
  assert.equal(runtime.getSnapshot().history.length, 0);

  // Step control advances one packet.
  panel.el.queryByData('role', 'step-btn')[0].dispatchEvent('click');
  assert.equal(runtime.getSnapshot().history.length, 1);

  // XSS payload rendered strictly as literal textContent (TANO) and HTML-escaped (STF).
  const xssPayload = '<img src=x onerror=alert(1)>';
  runtime.applyObjectPacket(buildTanoBaselinePkg3('9999', xssPayload));
  runtime.decodeStf(encodeStfTable([{ id: 1, key: 'k', value: xssPayload }]));
  assert.ok(panel.el.queryByData('panel', 'archive')[0].collectText().includes('&lt;img src=x onerror=alert(1)&gt;'));
  panel.el.queryByData('tagFilter', 'all')[0].dispatchEvent('click');
  assert.ok(panel.el.queryByData('panel', 'objects')[0].collectText().includes(xssPayload));

  // Idempotent double destroy + post-destroy update no-op.
  const textBeforeDestroy = panel.el.collectText();
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.listenerCount(), 0);
  panel.update({ activeScene: 'should-not-render' });
  assert.equal(panel.el.collectText(), '');
  assert.notEqual(textBeforeDestroy, '');
});

test('static hygiene: zero unsafe sinks, zero node:* imports, zero Buffer, zero host paths', () => {
  const rtSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-protocol-harness.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-protocol-harness.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-protocol-harness.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write\s*\(|eval\s*\(|new\s+Function\b)/;
  const nodeImportRe = /['"]node:/;
  const bufferRefRe = /\bBuffer\b/;
  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');

  assert.equal(unsafeSinkRe.test(rtSrc), false, 'runtime contains unsafe sink');
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'UI panel contains unsafe sink');
  assert.equal(nodeImportRe.test(rtSrc), false, 'runtime must not import node:*');
  assert.equal(nodeImportRe.test(uiSrc), false, 'UI panel must not import node:*');
  assert.equal(bufferRefRe.test(rtSrc), false, 'runtime must not reference Buffer');
  assert.equal(bufferRefRe.test(uiSrc), false, 'UI panel must not reference Buffer');
  assert.equal(/^\s*import\s+/m.test(uiSrc), false, 'UI panel must have zero imports');
  assert.deepEqual(scanNodeOnlyUsage(rtSrc), [], 'runtime failed scanNodeOnlyUsage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'UI panel failed scanNodeOnlyUsage');

  assert.equal(/\bMath\.random\s*\(/.test(rtSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(uiSrc), false);
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false);
  assert.equal(/\bDate\.now\s*\(/.test(rtSrc), false);
  assert.equal(/\bDate\.now\s*\(/.test(uiSrc), false);
  assert.equal(/\bDate\.now\s*\(/.test(testSrc), false);
  assert.equal(hostPathRe.test(rtSrc), false);
  assert.equal(hostPathRe.test(uiSrc), false);
  assert.equal(hostPathRe.test(testSrc), false);

  // Confirm all required parity modules are imported.
  for (const mod of [
    './protocol-simulator.js',
    './iff-format-helpers.js',
    './swg-archive-codecs.js',
    './object-baselines.js',
    './index.js',
  ]) {
    assert.ok(rtSrc.includes(mod), `runtime missing import from ${mod}`);
  }
});

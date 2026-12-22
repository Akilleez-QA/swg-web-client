import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { opcode, Reader } from '../lib/login.js';
import { parseParityControllerPayload, parseParityObjectMessage } from '../lib/parity/index.js';
import { SURVEY_THRESHOLD_MIN, SURVEY_MAP_BUFFER } from '../lib/parity/economy-messages.js';
import { SHIP_OBJECT_TAGS } from '../lib/parity/object-baselines-ship.js';
import { CM_FLAGS } from '../lib/parity/controller-messages.js';
import {
  createHarvesterFactoryRuntime,
  HARVESTER_FACTORY_LIMITS,
} from '../lib/parity/live-harvester-factory.js';
import { mountHarvesterFactoryPanel } from '../public/parity-harvester-factory.js';

const encoder = new TextEncoder();

function concatBytes(...chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function u8(v) {
  return new Uint8Array([v & 0xff]);
}

function u16(v) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v & 0xffff, true);
  return b;
}

function u32(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, true);
  return b;
}

function i32(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, v | 0, true);
  return b;
}

function f32(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, v, true);
  return b;
}

function id64(v) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(v), true);
  return b;
}

function asciiTag(tag) {
  const b = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) b[i] = tag.charCodeAt(i);
  return b;
}

function text(s = '') {
  const raw = encoder.encode(s);
  return concatBytes(u16(raw.byteLength), raw);
}

function wide(s = '') {
  const b = new Uint8Array(s.length * 2);
  const dv = new DataView(b.buffer);
  for (let i = 0; i < s.length; i += 1) {
    dv.setUint16(i * 2, s.charCodeAt(i), true);
  }
  return concatBytes(u32(s.length), b);
}

function stringId(table, index, strText) {
  return concatBytes(text(table), u32(index), text(strText));
}

function wireMessage(name, memberCount, ...parts) {
  return concatBytes(u16(memberCount), u32(opcode(name)), ...parts);
}

function buildObjControllerPacket(code, target, payload) {
  const flags = CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT;
  return concatBytes(
    u16(5),
    u32(opcode('ObjControllerMessage')),
    u32(flags),
    i32(code),
    id64(target),
    f32(0),
    payload,
  );
}

function buildResourceListPacket(resources, surveyType = 'mineral', toolId = 9001n) {
  return wireMessage(
    'ResourceListForSurveyMessage',
    4,
    u32(resources.length),
    ...resources.map((r) => concatBytes(text(r.resourceName), id64(r.resourceId), text(r.parentClassName))),
    text(surveyType),
    id64(toolId),
  );
}

function buildSurveyPacket(samples) {
  return wireMessage(
    'SurveyMessage',
    2,
    u32(samples.length),
    ...samples.map((s) => concatBytes(f32(s.x), f32(s.y ?? 0), f32(s.z), f32(s.efficiency))),
  );
}

function buildHarvesterActivatePagePacket(harvesterId) {
  return wireMessage('ResourceHarvesterActivatePageMessage::MESSAGE_TYPE', 2, id64(harvesterId));
}

function buildHarvesterResourceDataPacket(harvesterId, resources) {
  const payload = concatBytes(
    id64(harvesterId),
    u32(resources.length),
    ...resources.map((r) => concatBytes(id64(r.id), text(r.name), text(r.parentName), u8(r.efficiency))),
  );
  return buildObjControllerPacket(234, harvesterId, payload);
}

function buildHarvesterResourceSelectPacket(harvesterId, resourceId) {
  return buildObjControllerPacket(235, harvesterId, concatBytes(id64(harvesterId), id64(resourceId)));
}

function buildHarvesterEmptyHopperPacket(harvesterId, requestId, success, sequenceId) {
  return buildObjControllerPacket(238, harvesterId, concatBytes(i32(requestId), u8(success ? 1 : 0), u8(sequenceId)));
}

function buildFcytBaselinePkg3Packet(targetId, opts = {}) {
  const payload = concatBytes(
    u16(13), // TANGIBLE_OBJECT_PKG_3 field count
    f32(opts.complexity ?? 12.5),
    stringId(opts.nameTable ?? 'factory_n', opts.nameIndex ?? 1, opts.nameText ?? 'Ore Factory'),
    wide(opts.objectName ?? 'Custom Ore Factory'),
    i32(opts.volume ?? 1),
    u32(opts.pvpFactionId ?? 0),
    i32(opts.pvpType ?? 0),
    text(opts.appearanceData ?? ''),
    u32(0), u32(0), // components empty set
    i32(opts.condition ?? 800),
    i32(opts.count ?? 4), // output crates
    i32(opts.damageTaken ?? 200),
    i32(opts.maxHitPoints ?? 1000),
    u8(opts.visible === false ? 0 : 1),
  );
  return wireMessage(
    'BaselinesMessage',
    5,
    id64(targetId),
    asciiTag(SHIP_OBJECT_TAGS.FCYT),
    u8(3),
    u32(payload.byteLength),
    payload,
  );
}

function buildFcytDeltaPkg3Packet(targetId, updates) {
  const payload = concatBytes(
    u16(updates.length),
    ...updates.map((u) => concatBytes(u16(u.index), u.bytes)),
  );
  return wireMessage(
    'DeltasMessage',
    5,
    id64(targetId),
    asciiTag(SHIP_OBJECT_TAGS.FCYT),
    u8(3),
    u32(payload.byteLength),
    payload,
  );
}

function buildRcnoBaselinePkg3Packet(targetId, quantity, resourceType) {
  const payload = concatBytes(
    u16(15), // TANGIBLE_OBJECT_PKG_3 (13) + quantity + resourceType
    f32(1),
    stringId('res', 0, 'Steel'),
    wide('Steel Container'),
    i32(1),
    u32(0),
    i32(0),
    text(''),
    u32(0), u32(0),
    i32(100),
    i32(1),
    i32(0),
    i32(100),
    u8(1),
    i32(quantity),
    id64(resourceType),
  );
  return wireMessage(
    'BaselinesMessage',
    5,
    id64(targetId),
    asciiTag(SHIP_OBJECT_TAGS.RCNO),
    u8(3),
    u32(payload.byteLength),
    payload,
  );
}

function makeMockDocument({ withCanvas2d = false } = {}) {
  const canvasCalls = [];
  const forbidHtml = (prop) => () => {
    throw new Error(`Forbidden DOM sink accessed: ${prop}`);
  };

  function makeNode(tagName) {
    const listeners = new Map();
    const attrs = new Map();
    const upper = String(tagName).toUpperCase();
    const node = {
      tagName: upper,
      className: '',
      textContent: '',
      value: '',
      hidden: false,
      width: 0,
      height: 0,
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
      replaceChildren(...nodes) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
        for (const n of nodes) this.appendChild(n);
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
        const set = listeners.get(type);
        if (!set) return;
        for (const fn of [...set]) fn({ type, target: node });
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
      getContext(kind) {
        if (upper !== 'CANVAS') return null;
        if (!withCanvas2d || kind !== '2d') return null;
        return {
          fillStyle: '',
          strokeStyle: '',
          clearRect: (...a) => canvasCalls.push(['clearRect', ...a]),
          fillRect: (...a) => canvasCalls.push(['fillRect', ...a]),
          beginPath: () => canvasCalls.push(['beginPath']),
          arc: (...a) => canvasCalls.push(['arc', ...a]),
          fill: () => canvasCalls.push(['fill']),
          strokeRect: (...a) => canvasCalls.push(['strokeRect', ...a]),
        };
      },
    };
    Object.defineProperties(node, {
      innerHTML: { get: forbidHtml('innerHTML'), set: forbidHtml('innerHTML') },
      outerHTML: { get: forbidHtml('outerHTML'), set: forbidHtml('outerHTML') },
      insertAdjacentHTML: { value: forbidHtml('insertAdjacentHTML') },
    });
    return node;
  }

  return {
    canvasCalls,
    createElement: makeNode,
    document: { createElement: makeNode },
  };
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const child of node.children ?? []) {
    findAll(child, pred, out);
  }
  return out;
}

function collectText(node) {
  let textOut = node.textContent || '';
  for (const child of node.children ?? []) {
    textOut += ` ${collectText(child)}`;
  }
  return textOut;
}

function makeFixedClock(start = 1000) {
  let t = start;
  return () => {
    t += 10;
    return t;
  };
}

test('static checks: zero unsafe sinks in public UI, zero node:* imports, zero Buffer, zero host paths', () => {
  const libPath = fileURLToPath(new URL('../lib/parity/live-harvester-factory.js', import.meta.url));
  const pubPath = fileURLToPath(new URL('../public/parity-harvester-factory.js', import.meta.url));
  const libSrc = readFileSync(libPath, 'utf8');
  const pubSrc = readFileSync(pubPath, 'utf8');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;

  for (const [label, src] of [['live-harvester-factory.js', libSrc], ['parity-harvester-factory.js', pubSrc]]) {
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    assert.equal(/['"]node:[^'"]+['"]/.test(codeOnly), false, `${label} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(codeOnly), false, `${label} must not reference Buffer`);
    assert.equal(hostPathRe.test(src), false, `${label} must not contain host paths`);
  }

  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public/parity-harvester-factory.js must have zero unsafe sinks');
});

test('runtime API is frozen, snapshots are deeply frozen, subscribe/unsubscribe/reset work', () => {
  const runtime = createHarvesterFactoryRuntime({ clock: makeFixedClock() });
  assert.equal(Object.isFrozen(runtime), true);

  for (const method of [
    'applyPacket',
    'applyMessage',
    'selectHarvester',
    'setHarvesterActive',
    'selectResource',
    'selectFactory',
    'queueRun',
    'setSchematic',
    'getSnapshot',
    'subscribe',
    'reset',
  ]) {
    assert.equal(typeof runtime[method], 'function', `Expected method ${method}`);
  }

  assert.throws(() => runtime.subscribe('not-a-fn'), TypeError);

  const seen = [];
  const off = runtime.subscribe((snap) => seen.push(snap));

  runtime.applyMessage({
    type: 'HarvesterStatus',
    id: '501',
    name: 'Wind Unit',
    power: 75,
    powerMax: 100,
    maintenance: 50,
    maintenanceMax: 100,
    hopperCurrent: 120,
    hopperMax: 1000,
    extractionRate: 30,
    resourceId: '99',
    resourceName: 'Corellian Wind',
  });
  assert.equal(seen.length, 1);

  const snap = runtime.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.survey), true);
  assert.equal(Object.isFrozen(snap.harvesters.list), true);
  assert.equal(Object.isFrozen(snap.harvesters.list[0]), true);
  assert.throws(() => { snap.harvesters.list[0].power = 999; }, TypeError);
  assert.throws(() => { snap.harvesters.list.push({}); }, TypeError);

  off();
  runtime.applyMessage({ type: 'HarvesterStatus', id: '501', power: 80 });
  assert.equal(seen.length, 1);

  runtime.reset();
  const afterReset = runtime.getSnapshot();
  assert.equal(afterReset.harvesters.list.length, 0);
  assert.equal(afterReset.factories.list.length, 0);
  assert.equal(afterReset.survey.hasSurvey, false);
  assert.equal(afterReset.stats.packetsApplied, 0);
});

test('real wire codec integration: survey, harvester activate page, controller wave3, and FCYT/RCNO', () => {
  const runtime = createHarvesterFactoryRuntime({ clock: makeFixedClock() });

  // 1. ResourceListForSurveyMessage
  const resListPkt = buildResourceListPacket([
    { resourceId: 7001n, resourceName: 'Doonium', parentClassName: 'ferro_metal' },
    { resourceId: 7002n, resourceName: 'Dolovite', parentClassName: 'iron' },
  ], 'mineral', 9100n);
  assert.equal(runtime.applyPacket(resListPkt), true);

  // 2. SurveyMessage
  const surveyPkt = buildSurveyPacket([
    { x: -64, z: -64, efficiency: 0.05 }, // below SURVEY_THRESHOLD_MIN (0.1)
    { x: 0, z: 0, efficiency: 0.42 },
    { x: 64, z: 64, efficiency: 0.88 },
    { x: -64, z: 64, efficiency: 0.25 },
  ]);
  assert.equal(runtime.applyPacket(surveyPkt), true);

  // 3. ResourceHarvesterActivatePageMessage::MESSAGE_TYPE
  assert.equal(runtime.applyPacket(buildHarvesterActivatePagePacket(8001n)), true);

  // 4. ObjControllerMessage CM_clientResourceHarvesterResourceData (234) & Select (235)
  assert.equal(
    runtime.applyPacket(
      buildHarvesterResourceDataPacket(8001n, [
        { id: 7001n, name: 'Doonium', parentName: 'ferro_metal', efficiency: 88 },
        { id: 7002n, name: 'Dolovite', parentName: 'iron', efficiency: 54 },
      ]),
    ),
    true,
  );
  assert.equal(runtime.applyPacket(buildHarvesterResourceSelectPacket(8001n, 7001n)), true);

  // 5. Harvester gauges + EmptyHopperResponse (238)
  runtime.applyMessage({
    type: 'HarvesterStatus',
    id: '8001',
    power: 500,
    powerMax: 1000,
    maintenance: 300,
    maintenanceMax: 600,
    hopperCurrent: 450,
    hopperMax: 1000,
    extractionRate: 18.5,
  });
  assert.equal(runtime.applyPacket(buildHarvesterEmptyHopperPacket(8001n, 77, true, 3)), true);

  // 6. FCYT baseline & delta packets (verified directly via object-baselines-ship.js)
  const fcytBase = buildFcytBaselinePkg3Packet(9500n, {
    objectName: 'Weapon Factory Alpha',
    condition: 900,
    count: 6,
    damageTaken: 100,
    maxHitPoints: 1000,
  });
  const parsedBase = parseParityObjectMessage(fcytBase);
  assert.equal(parsedBase.objectType, 'FCYT');
  assert.equal(runtime.applyPacket(fcytBase), true);

  // Update count (field index 9 in TANGIBLE_OBJECT_PKG_3) to 11 crates
  const fcytDelta = buildFcytDeltaPkg3Packet(9500n, [{ index: 9, bytes: i32(11) }]);
  assert.equal(runtime.applyPacket(fcytDelta), true);

  // 7. RCNO baseline packet
  assert.equal(runtime.applyPacket(buildRcnoBaselinePkg3Packet(9600n, 2500, 7001n)), true);

  const snap = runtime.getSnapshot();
  assert.equal(snap.survey.hasSurvey, true);
  assert.equal(snap.survey.surveyType, 'mineral');
  assert.equal(snap.survey.surveyToolId, '9100');
  assert.equal(snap.survey.resources.length, 2);
  assert.equal(snap.survey.selectedResourceId, '7001');
  assert.equal(snap.survey.stats.pointCount, 4);
  assert.equal(snap.survey.stats.visibleCount, 3);
  assert.equal(snap.survey.stats.thresholdMin, SURVEY_THRESHOLD_MIN);
  assert.equal(snap.survey.stats.mapBuffer, SURVEY_MAP_BUFFER);
  assert.ok(Math.abs(snap.survey.stats.maxEfficiency - 0.88) < 1e-5);
  assert.ok(Math.abs(snap.survey.stats.minEfficiency - 0.05) < 1e-5);
  assert.equal(snap.survey.stats.peak.x, 64);
  assert.equal(snap.survey.stats.peak.z, 64);
  assert.equal(snap.survey.historyCount, 1);

  assert.equal(snap.harvesters.pageActive, true);
  assert.equal(snap.harvesters.pageHarvesterId, '8001');
  assert.equal(snap.harvesters.selected.resourceId, '7001');
  assert.equal(snap.harvesters.selected.resourceName, 'Doonium');
  assert.equal(snap.harvesters.selected.powerRatio, 0.5);
  assert.equal(snap.harvesters.selected.maintenanceRatio, 0.5);
  assert.equal(snap.harvesters.selected.hopperCurrent, 0); // emptied by response 238
  assert.equal(snap.harvesters.selected.lastHopperResponse.requestId, 77);
  assert.equal(snap.harvesters.selected.lastHopperResponse.success, true);

  assert.equal(snap.factories.selected.id, '9500');
  assert.equal(snap.factories.selected.name, 'Weapon Factory Alpha');
  assert.equal(snap.factories.selected.outputCrateCount, 11);
  assert.equal(snap.factories.selected.condition, 900);
  assert.equal(snap.factories.selected.maxCondition, 1000);
  assert.equal(snap.stats.packetsApplied, 9);
  assert.equal(snap.stats.packetsInvalid, 0);
});

test('harvester active/inactive toggle emits valid CM_clientResourceHarvester* packets and enforces blockers', () => {
  const runtime = createHarvesterFactoryRuntime();
  runtime.applyMessage({
    type: 'HarvesterStatus',
    id: '4200',
    power: 100,
    maintenance: 50,
    resourceId: '7001',
    resourceName: 'Doonium',
    condition: 100,
    maxCondition: 100,
  });

  const onRes = runtime.setHarvesterActive('4200', true);
  assert.equal(onRes.ok, true);
  assert.equal(onRes.active, true);
  assert.equal(onRes.code, 229);
  assert.ok(onRes.packet instanceof Uint8Array);

  // Round-trip outbound packet through real Reader + parseParityControllerPayload
  const rOn = new Reader(onRes.packet);
  assert.equal(rOn.u16(), 5);
  assert.equal(rOn.u32(), opcode('ObjControllerMessage'));
  rOn.u32(); // flags
  assert.equal(rOn.int(), 229);
  assert.equal(rOn.id(), '4200');
  rOn.float();
  const decodedOn = parseParityControllerPayload(229, rOn);
  assert.equal(decodedOn.type, 'CM_clientResourceHarvesterActivate');
  assert.equal(decodedOn.id, '4200');

  const offRes = runtime.setHarvesterActive('4200', false);
  assert.equal(offRes.ok, true);
  assert.equal(offRes.active, false);
  assert.equal(offRes.code, 230);
  const rOff = new Reader(offRes.packet);
  rOff.u16(); rOff.u32(); rOff.u32();
  assert.equal(rOff.int(), 230);
  rOff.id(); rOff.float();
  const decodedOff = parseParityControllerPayload(230, rOff);
  assert.equal(decodedOff.type, 'CM_clientResourceHarvesterDeactivate');
  assert.equal(decodedOff.id, '4200');

  // Blockers enforced via VendorHarvesterModel
  runtime.applyMessage({ type: 'HarvesterStatus', id: '4200', power: 0 });
  const noPower = runtime.setHarvesterActive('4200', true);
  assert.equal(noPower.ok, false);
  assert.equal(noPower.code, 'no_power');

  runtime.applyMessage({ type: 'HarvesterStatus', id: '4200', power: 10, maintenance: 0 });
  const noMaint = runtime.setHarvesterActive('4200', true);
  assert.equal(noMaint.ok, false);
  assert.equal(noMaint.code, 'no_maintenance');

  runtime.applyMessage({ type: 'HarvesterStatus', id: '4200', maintenance: 10, resourceId: null });
  const noRes = runtime.setHarvesterActive('4200', true);
  assert.equal(noRes.ok, false);
  assert.equal(noRes.code, 'no_resource');
});

test('factory schematics, ingredients, hopper readiness, output crates, and run queue guards', () => {
  const runtime = createHarvesterFactoryRuntime({ maxRunQueue: 50 });

  runtime.applyMessage({
    type: 'FactoryStatus',
    id: 'f1',
    name: 'Armor Mill',
    maxOutputCrates: 20,
    outputCrateCount: 5,
    schematics: [
      {
        schematicId: 'sch_plate',
        name: 'Composite Plate',
        outputPerRun: 1,
        ingredients: [
          { resourceId: 'r_iron', name: 'Iron', quantity: 10 },
          { resourceId: 'r_chem', name: 'Petrochem', quantity: 5 },
        ],
      },
      {
        schematicId: 'sch_helm',
        name: 'Composite Helm',
        outputPerRun: 1,
        ingredients: [{ resourceId: 'r_iron', name: 'Iron', quantity: 100 }],
      },
    ],
    inputHopper: [
      { resourceId: 'r_iron', name: 'Iron', current: 35, max: 1000 },
      { resourceId: 'r_chem', name: 'Petrochem', current: 20, max: 500 },
    ],
  });

  let f = runtime.getSnapshot().factories.selected;
  assert.equal(f.activeSchematicId, 'sch_plate');
  assert.equal(f.maxRunsFromHopper, 3);
  assert.equal(f.ingredientsReady, true);
  assert.equal(f.outputCrateRatio, 0.25);

  // Switch schematic
  assert.equal(runtime.setSchematic('f1', 'sch_helm').ok, true);
  f = runtime.getSnapshot().factories.selected;
  assert.equal(f.maxRunsFromHopper, 0);
  assert.equal(f.ingredientsReady, false);

  // Queue validation
  assert.equal(runtime.queueRun('f1', 0).code, 'invalid_quantity');
  assert.equal(runtime.queueRun('f1', -3).code, 'invalid_quantity');
  assert.equal(runtime.queueRun('f1', 1.5).code, 'invalid_quantity');
  assert.equal(runtime.queueRun('f1', NaN).code, 'invalid_quantity');
  assert.equal(runtime.queueRun('f1', Infinity).code, 'invalid_quantity');
  assert.equal(runtime.queueRun('f1', 10).ok, true);
  assert.equal(runtime.queueRun('f1', 41).code, 'queue_limit_exceeded');

  // Clear schematic prevents queuing
  assert.equal(runtime.setSchematic('f1', null).ok, true);
  assert.equal(runtime.queueRun('f1', 1).code, 'no_schematic');

  // Unknown schematic & output delta
  assert.equal(runtime.setSchematic('f1', 'missing').code, 'unknown_schematic');
  runtime.applyMessage({ type: 'FactoryOutput', factoryId: 'f1', delta: 4 });
  assert.equal(runtime.getSnapshot().factories.selected.outputCrateCount, 9);
});

test('security guards: prototype keys, non-finite numbers, malformed packets, and bounded caps', () => {
  const runtime = createHarvesterFactoryRuntime({
    maxSurveyPoints: 3,
    maxSurveyResources: 2,
    maxHarvesters: 2,
    maxFactories: 2,
  });

  // Prototype-key rejections
  for (const bad of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(runtime.selectHarvester(bad).ok, false);
    assert.equal(runtime.setHarvesterActive(bad, true).ok, false);
    assert.equal(runtime.selectResource(bad).ok, false);
    assert.equal(runtime.selectFactory(bad).ok, false);
    assert.equal(runtime.queueRun(bad, 1).ok, false);
    assert.equal(runtime.setSchematic(bad, 's1').ok, false);
    assert.equal(runtime.applyMessage({ type: 'HarvesterStatus', id: bad, power: 10 }), false);
    assert.equal(runtime.applyMessage({ type: 'FactoryStatus', id: bad }), false);
  }

  // Non-finite numbers safely dropped/clamped
  runtime.applyMessage({
    type: 'SurveyHeatmap',
    points: [
      { x: NaN, z: 0, efficiency: 0.5 },
      { x: 0, z: Infinity, efficiency: 0.5 },
      { x: 1, z: 2, efficiency: NaN },
      { x: 10, z: 10, efficiency: 1.8 },
      { x: 20, z: 20, efficiency: -0.5 },
      { x: 30, z: 30, efficiency: 0.4 },
    ],
  });
  // Capped at maxSurveyPoints = 3 (first 3 items were skipped due to non-finite)
  assert.equal(runtime.getSnapshot().survey.points.length, 0);

  runtime.applyMessage({
    type: 'SurveyHeatmap',
    points: [
      { x: 10, z: 10, efficiency: 1.8 },
      { x: 20, z: 20, efficiency: -0.5 },
      { x: 30, z: 30, efficiency: 0.4 },
      { x: 40, z: 40, efficiency: 0.9 },
    ],
  });
  const pts = runtime.getSnapshot().survey.points;
  assert.equal(pts.length, 3);
  assert.equal(pts[0].efficiency, 1);
  assert.equal(pts[1].efficiency, 0);
  assert.equal(pts[2].efficiency, 0.4);

  // Bounded caps for resources, harvesters, factories
  runtime.applyMessage({
    type: 'ResourceListForSurveyMessage',
    data: [
      { resourceId: 'r1', resourceName: 'A', parentClassName: 'p' },
      { resourceId: 'r2', resourceName: 'B', parentClassName: 'p' },
      { resourceId: 'r3', resourceName: 'C', parentClassName: 'p' },
    ],
    surveyType: 'gas',
    surveyToolId: '1',
  });
  assert.equal(runtime.getSnapshot().survey.resources.length, 2);

  for (const id of ['h1', 'h2', 'h3']) {
    runtime.applyMessage({ type: 'HarvesterStatus', id, power: 10, maintenance: 10, resourceId: 'r1' });
  }
  assert.equal(runtime.getSnapshot().harvesters.list.length, 2);

  for (const id of ['f1', 'f2', 'f3']) {
    runtime.applyMessage({ type: 'FactoryStatus', id });
  }
  assert.equal(runtime.getSnapshot().factories.list.length, 2);

  // Malformed & unknown packets never throw
  assert.equal(runtime.applyPacket(null), false);
  assert.equal(runtime.applyPacket(new Uint8Array([1, 2])), false);
  assert.equal(runtime.applyPacket(wireMessage('SurveyMessage', 2, u32(9999))), false);
  assert.equal(runtime.applyPacket(wireMessage('UnknownFutureMessage', 1)), false);
  assert.ok(runtime.getSnapshot().stats.packetsInvalid >= 3);
  assert.equal(runtime.getSnapshot().stats.unknownPackets, 1);
  assert.ok(HARVESTER_FACTORY_LIMITS.maxSurveyPointsCap >= 1024);
});

test('UI panel mounts with dataset, switches tabs, draws guarded Canvas2D & fallback, blocks XSS, and destroys idempotently', () => {
  const runtime = createHarvesterFactoryRuntime();
  const xssName = '<img src=x onerror=alert(1)>';
  const xssFactory = '<script>alert(2)</script>Mill';

  runtime.applyMessage({
    type: 'ResourceListForSurveyMessage',
    data: [{ resourceId: 'r1', resourceName: xssName, parentClassName: 'metal' }],
    surveyType: 'mineral',
    surveyToolId: '7',
  });
  runtime.applyMessage({
    type: 'SurveyHeatmap',
    points: [
      { x: 0, z: 0, efficiency: 0.75 },
      { x: 32, z: -32, efficiency: 0.35 },
    ],
  });
  runtime.applyMessage({
    type: 'HarvesterStatus',
    id: 'h1',
    name: `Harv ${xssName}`,
    power: 40,
    powerMax: 100,
    maintenance: 80,
    maintenanceMax: 100,
    hopperCurrent: 250,
    hopperMax: 1000,
    extractionRate: 12.5,
    resourceId: 'r1',
    resourceName: xssName,
  });
  runtime.applyMessage({
    type: 'FactoryStatus',
    id: 'f1',
    name: xssFactory,
    outputCrateCount: 3,
    maxOutputCrates: 10,
    schematics: [{
      schematicId: 's1',
      name: xssName,
      outputPerRun: 2,
      ingredients: [{ resourceId: 'r1', name: xssName, quantity: 5 }],
    }],
    inputHopper: [{ resourceId: 'r1', name: xssName, current: 20, max: 100 }],
  });

  // 1. Mount WITH Canvas2D context
  const domWithCanvas = makeMockDocument({ withCanvas2d: true });
  const container1 = domWithCanvas.createElement('div');
  const sentPackets = [];
  const panel1 = mountHarvesterFactoryPanel(container1, runtime, {
    document: domWithCanvas.document,
    onSendPacket: (pkt) => sentPackets.push(pkt),
  });
  assert.equal(Object.isFrozen(panel1), true);
  assert.equal(panel1.el.dataset.parityFeature, 'harvester-factory');
  assert.equal(panel1.el.getAttribute('data-parity-feature'), 'harvester-factory');
  assert.ok(domWithCanvas.canvasCalls.some((c) => c[0] === 'clearRect'));
  assert.ok(domWithCanvas.canvasCalls.some((c) => c[0] === 'arc'));
  assert.ok(domWithCanvas.canvasCalls.some((c) => c[0] === 'strokeRect'));

  // XSS rendered strictly as textContent
  const allText = collectText(panel1.el);
  assert.ok(allText.includes(xssName));
  assert.ok(allText.includes(xssFactory));

  // Tab switching
  const tabBtns = findAll(panel1.el, (n) => n.dataset.tab !== undefined);
  assert.deepEqual(tabBtns.map((b) => b.textContent), ['Survey Heatmap', 'Harvesters', 'Factories']);
  const harvTab = tabBtns.find((b) => b.dataset.tab === 'harvesters');
  const facTab = tabBtns.find((b) => b.dataset.tab === 'factories');
  harvTab.dispatchEvent('click');
  assert.equal(harvTab.getAttribute('aria-selected'), 'true');
  assert.equal(findAll(panel1.el, (n) => n.dataset.panel === 'harvesters')[0].hidden, false);
  assert.equal(findAll(panel1.el, (n) => n.dataset.panel === 'survey')[0].hidden, true);

  // Harvester toggle button fires packet
  const toggleBtn = findAll(panel1.el, (n) => n.dataset.role === 'harvester-toggle')[0];
  assert.equal(toggleBtn.textContent, 'Activate');
  toggleBtn.dispatchEvent('click');
  assert.equal(sentPackets.length, 1);
  assert.equal(runtime.getSnapshot().harvesters.selected.active, true);
  const toggleBtnAfter = findAll(panel1.el, (n) => n.dataset.role === 'harvester-toggle')[0];
  assert.equal(toggleBtnAfter.textContent, 'Deactivate');

  // Switch to Factories and queue a run
  facTab.dispatchEvent('click');
  const qtyInput = findAll(panel1.el, (n) => n.dataset.role === 'run-qty-input')[0];
  qtyInput.value = '4';
  const queueBtn = findAll(panel1.el, (n) => n.dataset.role === 'queue-run-button')[0];
  queueBtn.dispatchEvent('click');
  assert.equal(runtime.getSnapshot().factories.selected.runQueue, 4);

  // Power/maintenance/hopper gauge bar widths present
  assert.equal(findAll(panel1.el, (n) => n.dataset.role === 'power-bar-fill')[0].style.width, '40%');
  assert.equal(findAll(panel1.el, (n) => n.dataset.role === 'maintenance-bar-fill')[0].style.width, '80%');
  assert.equal(findAll(panel1.el, (n) => n.dataset.role === 'hopper-bar-fill')[0].style.width, '25%');

  // Idempotent destroy & post-destroy no-op update
  panel1.destroy();
  panel1.destroy();
  assert.equal(container1.children.length, 0);
  panel1.update(runtime.getSnapshot());

  // 2. Mount WITHOUT Canvas2D context (fallback grid rendered safely)
  const domNoCanvas = makeMockDocument({ withCanvas2d: false });
  const container2 = domNoCanvas.createElement('div');
  const panel2 = mountHarvesterFactoryPanel(container2, runtime, {
    document: domNoCanvas.document,
    heatmapSize: 4,
  });
  const canvas2 = findAll(panel2.el, (n) => n.dataset.role === 'heatmap-canvas')[0];
  const fallback2 = findAll(panel2.el, (n) => n.dataset.role === 'heatmap-fallback')[0];
  assert.equal(canvas2.hidden, true);
  assert.equal(fallback2.hidden, false);
  assert.equal(findAll(fallback2, (n) => n.dataset.role === 'heatmap-cell').length, 16);
  panel2.destroy();
});

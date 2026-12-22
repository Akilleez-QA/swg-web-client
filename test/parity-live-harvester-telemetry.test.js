import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode, Reader } from '../lib/login.js';
import { CM_FLAGS, OBJ_CONTROLLER_MESSAGE_OPCODE } from '../lib/parity/controller-messages.js';
import {
  HARVESTER_TELEMETRY_CM_CODES,
  HARVESTER_TELEMETRY_LIMITS,
  createHarvesterTelemetryRuntime,
  decodeResourceEmptyHopper,
  encodeHarvesterListen,
  encodeHarvesterStopListening,
  encodeHarvesterGetResourceData,
  encodeResourceEmptyHopper,
  parseHarvesterListen,
  parseHarvesterStopListening,
  parseHarvesterGetResourceData,
} from '../lib/parity/live-harvester-telemetry.js';
import { mountHarvesterTelemetryPanel } from '../public/parity-harvester-telemetry.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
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

function text(s = '') {
  const raw = encoder.encode(s);
  return concatBytes(u16(raw.byteLength), raw);
}

function asciiTag(tag) {
  return new Uint8Array([
    tag.charCodeAt(0),
    tag.charCodeAt(1),
    tag.charCodeAt(2),
    tag.charCodeAt(3),
  ]);
}

function buildObjControllerPacket(code, target, payload, flags = CM_FLAGS.SEND | CM_FLAGS.RELIABLE | CM_FLAGS.DEST_AUTH_CLIENT) {
  return concatBytes(
    u16(5),
    u32(OBJ_CONTROLLER_MESSAGE_OPCODE),
    u32(flags),
    i32(code),
    id64(target),
    f32(0),
    payload,
  );
}

function readObjControllerEnvelope(packet) {
  const r = new Reader(packet);
  assert.equal(r.u16(), 5);
  assert.equal(r.u32(), OBJ_CONTROLLER_MESSAGE_OPCODE);
  const flags = r.u32();
  const code = r.int();
  const target = r.id();
  const value = r.float();
  return { flags, code, target, value, reader: r };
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
}

function makeMockDocument() {
  return {
    createElement(tag) {
      return new MockElement(tag, this);
    },
  };
}

function findAll(root, pred, out = []) {
  if (pred(root)) out.push(root);
  for (const c of root.children) findAll(c, pred, out);
  return out;
}

function collectText(root) {
  let out = root.textContent || '';
  for (const c of root.children) out += ` ${collectText(c)}`;
  return out;
}

test('CM 231/232/233/237 codec round-trips and runtime packet wiring', () => {
  let now = 1_000;
  const rt = createHarvesterTelemetryRuntime({
    playerId: '7001',
    clock: () => now,
  });

  // Seed two harvesters
  assert.equal(rt.applyMessage({
    type: 'HarvesterStatus',
    id: '1001',
    name: 'Mineral Rig Alpha',
    active: true,
    resourceId: '5001',
    resourceName: 'Iron Ore',
    extractionRate: 10,
    hopperCurrent: 400,
    hopperMax: 1000,
    power: 500,
    powerMax: 1000,
    powerRate: 50,
    maintenance: 2000,
    maintenanceMax: 5000,
    maintenanceRate: 100,
  }), true);

  assert.equal(rt.applyMessage({
    type: 'HarvesterStatus',
    id: '1002',
    name: 'Gas Rig Beta',
    active: false,
    resourceId: '5002',
    resourceName: 'Reactive Gas',
    extractionRate: 20,
    hopperCurrent: 250,
    hopperMax: 1000,
    power: 800,
    powerMax: 1000,
    powerRate: 40,
    maintenance: 3000,
    maintenanceMax: 5000,
    maintenanceRate: 120,
  }), true);

  // selectHarvester emits CM 231 (Listen) + CM 233 (GetResourceData), and CM 232 (StopListening) on switch
  const sel1 = rt.selectHarvester('1001');
  assert.equal(sel1.ok, true);
  assert.equal(sel1.listenCode, 231);
  assert.equal(sel1.getResourceDataCode, 233);
  assert.equal(sel1.stopListeningPacket, null);
  {
    const envListen = readObjControllerEnvelope(sel1.listenPacket);
    assert.equal(envListen.code, HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterListen);
    assert.equal(parseHarvesterListen(envListen.reader).id, '1001');
    const envGet = readObjControllerEnvelope(sel1.getResourceDataPacket);
    assert.equal(envGet.code, HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterGetResourceData);
    assert.equal(parseHarvesterGetResourceData(envGet.reader).id, '1001');
  }

  const sel2 = rt.selectHarvester('1002');
  assert.equal(sel2.ok, true);
  assert.equal(sel2.stopListeningCode, 232);
  {
    const envStop = readObjControllerEnvelope(sel2.stopListeningPacket);
    assert.equal(envStop.code, HARVESTER_TELEMETRY_CM_CODES.CM_clientResourceHarvesterStopListening);
    assert.equal(parseHarvesterStopListening(envStop.reader).id, '1001');
  }

  // Round-trip incoming CM 231, 232, 233 packets via applyPacket
  assert.equal(rt.applyPacket(buildObjControllerPacket(231, 1001n, encodeHarvesterListen({ id: '1001' }))), true);
  assert.deepEqual(rt.getSnapshot().listeningIds, ['1001', '1002']);
  assert.equal(rt.applyPacket(buildObjControllerPacket(232, 1002n, encodeHarvesterStopListening({ id: '1002' }))), true);
  assert.deepEqual(rt.getSnapshot().listeningIds, ['1001']);
  assert.equal(rt.applyPacket(buildObjControllerPacket(233, 1001n, encodeHarvesterGetResourceData({ id: '1001' }))), true);

  // CM 234 resource data packet
  const resDataPayload = concatBytes(
    id64(1001n),
    u32(1),
    id64(5001n),
    text('Dantooine Iron'),
    text('iron'),
    u8(88),
  );
  assert.equal(rt.applyPacket(buildObjControllerPacket(234, 1001n, resDataPayload)), true);
  const h1 = rt.getSnapshot().harvesters.find((h) => h.id === '1001');
  assert.equal(h1.resourceName, 'Dantooine Iron');
  assert.equal(h1.resourceEfficiency, 88);

  // CM 237 EmptyHopper round-trip
  const emptyCmd = rt.buildEmptyHopper('1001', '7099');
  assert.equal(emptyCmd.ok, true);
  assert.equal(emptyCmd.code, 237);
  assert.equal(emptyCmd.discard, false);
  assert.equal(emptyCmd.destId, '7099');
  assert.equal(emptyCmd.amount, 400);
  {
    const envEmpty = readObjControllerEnvelope(emptyCmd.packet);
    assert.equal(envEmpty.code, 237);
    const decoded = decodeResourceEmptyHopper(envEmpty.reader);
    assert.deepEqual(decoded, {
      playerId: '7099',
      harvesterId: '1001',
      resourceId: '5001',
      amount: 400,
      discard: false,
      sequenceId: emptyCmd.sequenceId,
    });
  }

  // Incoming CM 238 success empties hopper and records totalEmptied
  const respPayload = concatBytes(i32(10), u8(1), u8(emptyCmd.sequenceId));
  assert.equal(rt.applyPacket(buildObjControllerPacket(238, 1001n, respPayload)), true);
  const afterEmpty = rt.getSnapshot().harvesters.find((h) => h.id === '1001');
  assert.equal(afterEmpty.hopperCurrent, 0);
  assert.equal(afterEmpty.totalEmptied, 400);
  assert.equal(rt.buildEmptyHopper('1001').code, 'hopper_empty');

  // CM 237 DiscardHopper round-trip
  const discardCmd = rt.buildDiscardHopper('1002');
  assert.equal(discardCmd.ok, true);
  assert.equal(discardCmd.code, 237);
  assert.equal(discardCmd.discard, true);
  assert.equal(discardCmd.playerId, '7001');
  assert.equal(discardCmd.amount, 250);
  const incomingDiscard = buildObjControllerPacket(
    237,
    1002n,
    encodeResourceEmptyHopper({
      playerId: '7001',
      harvesterId: '1002',
      resourceId: '5002',
      amount: 100,
      discard: true,
      sequenceId: 77,
    }),
  );
  assert.equal(rt.applyPacket(incomingDiscard), true);
  assert.equal(rt.applyPacket(buildObjControllerPacket(238, 1002n, concatBytes(i32(11), u8(1), u8(77)))), true);
  const afterDiscard = rt.getSnapshot().harvesters.find((h) => h.id === '1002');
  assert.equal(afterDiscard.hopperCurrent, 150);
  assert.equal(afterDiscard.totalDiscarded, 100);

  // ResourceHarvesterActivatePageMessage::MESSAGE_TYPE wire packet
  const pagePacket = concatBytes(
    u16(2),
    u32(opcode('ResourceHarvesterActivatePageMessage::MESSAGE_TYPE')),
    id64(1001n),
  );
  assert.equal(rt.applyPacket(pagePacket), true);
  assert.equal(rt.getSnapshot().harvesterPageId, '1001');
  assert.equal(rt.getSnapshot().harvesterPage.active, true);

  // INSO package-7 (UI) BaselinesMessage wire packet round-trip via parseParityObjectMessage
  const emptyVec = concatBytes(u32(0), u32(0));
  const insoUiPayload = concatBytes(
    u16(15), // field count for INSO_UI (package 7)
    u8(1), // resourcePoolsModified
    emptyVec, // resourcePools
    emptyVec, // resourceTypesId
    emptyVec, // resourceTypesName
    emptyVec, // resourceTypesParent
    id64(5003n), // resourcePoolId
    u8(1), // active
    i32(30), // extractionRateMax
    f32(15), // extractionRateCur
    f32(18), // extractionRateInstalled
    f32(125), // hopperContentsCur
    i32(1000), // hopperContentsMax
    u8(1), // hopperContentsModified
    emptyVec, // hopperContents
    u8(90), // condition (int8)
  );
  const insoUiPacket = concatBytes(
    u16(5),
    u32(opcode('BaselinesMessage')),
    id64(1003n),
    asciiTag('OSNI'),
    u8(7),
    u32(insoUiPayload.byteLength),
    insoUiPayload,
  );
  assert.equal(rt.applyPacket(insoUiPacket), true);
  assert.equal(rt.applyMessage({
    type: 'DeltasMessage',
    objectType: 'INSO',
    target: '1003',
    updates: [
      { name: 'objectName', value: 'INSO Rig' },
      { name: 'power', value: 240 },
      { name: 'powerRate', value: 24 },
      { name: 'maxHitPoints', value: 100 },
    ],
  }), true);
  const h3 = rt.getSnapshot().harvesters.find((h) => h.id === '1003');
  assert.equal(h3.name, 'INSO Rig');
  assert.equal(h3.active, true);
  assert.equal(h3.resourceId, '5003');
  assert.equal(h3.power, 240);
  assert.equal(h3.powerRate, 24);
  assert.equal(h3.extractionRate, 15);
  assert.equal(h3.extractionRateInstalled, 18);
  assert.equal(h3.extractionRateMax, 30);
  assert.equal(h3.hopperCurrent, 125);
  assert.equal(h3.hopperMax, 1000);
});

test('depletion estimates, observed telemetry rate, tick shutdown, and power/maint builders', () => {
  let now = 0;
  const rt = createHarvesterTelemetryRuntime({
    clock: () => now,
    lowPowerRunwayMs: 12 * 3_600_000,
    lowMaintenanceRunwayMs: 24 * 3_600_000,
    hopperWarnRatio: 0.85,
  });

  rt.applyMessage({
    type: 'HarvesterStatus',
    id: '2001',
    name: 'Telemetry Rig',
    active: true,
    resourceId: '6001',
    extractionRate: 10, // 10/min reported
    hopperCurrent: 200,
    hopperMax: 1000,
    power: 100,
    powerMax: 500,
    powerRate: 10, // 10h power runway
    maintenance: 600,
    maintenanceMax: 1000,
    maintenanceRate: 20, // 30h maintenance runway
    condition: 20,
    maxCondition: 100,
  });

  const est0 = rt.estimateDepletion('2001');
  assert.equal(est0.reportedRatePerMin, 10);
  assert.equal(est0.observedRatePerMin, null);
  assert.equal(est0.effectiveRatePerMin, 10);
  assert.equal(est0.msToHopperFull, 80 * 60_000); // 800 remaining / 10/min
  assert.equal(est0.powerRunwayMs, 10 * 3_600_000);
  assert.equal(est0.maintenanceRunwayMs, 30 * 3_600_000);
  assert.equal(est0.limitingFactor, 'hopper');
  assert.equal(est0.estimatedStopMs, 80 * 60_000);
  assert.ok(est0.alerts.some((a) => a.code === 'power_low'));
  assert.ok(est0.alerts.some((a) => a.code === 'condition_low'));

  // Power & Maintenance command builders project updated runway without mutating current level
  const pCmd = rt.buildDepositPower('2001', 200);
  assert.equal(pCmd.ok, true);
  assert.equal(pCmd.projectedPower, 300);
  assert.equal(pCmd.projectedPowerRunwayHours, 30);
  assert.equal(rt.getSnapshot().harvesters[0].power, 100);

  const mCmd = rt.buildPayMaintenance('2001', 1000);
  assert.equal(mCmd.ok, true);
  assert.equal(mCmd.projectedMaintenance, 1000); // clamped to maintenanceMax
  assert.equal(mCmd.projectedMaintenanceRunwayHours, 50);

  // Applying a confirmed telemetry sample produces observed rate (200 units in 10 min = 20/min)
  now = 10 * 60_000;
  rt.applyMessage({
    type: 'HarvesterTelemetry',
    id: '2001',
    hopperCurrent: 400,
    timestampMs: now,
  });
  const estObs = rt.estimateDepletion('2001');
  assert.equal(estObs.observedRatePerMin, 20);
  assert.equal(estObs.effectiveRatePerMin, 20);
  assert.equal(estObs.msToHopperFull, 30 * 60_000); // 600 remaining / 20/min

  // Tick 10 hours forward -> power depletes, hopper caps at hopperMax, harvester shuts down
  now = 10 * 3_600_000;
  const afterTick = rt.tick(now);
  const h = afterTick.harvesters[0];
  assert.equal(h.power, 0);
  assert.equal(h.active, false);
  assert.equal(h.hopperCurrent, 1000);
  assert.equal(h.estimate.limitingFactor, 'depleted_power');
  assert.ok(h.estimate.alerts.some((a) => a.code === 'power_depleted'));
  assert.ok(h.estimate.alerts.some((a) => a.code === 'hopper_full'));

  // Confirmed deposit restores power
  assert.equal(rt.applyMessage({ type: 'PowerDeposit', harvesterId: '2001', units: 250 }), true);
  assert.equal(rt.getSnapshot().harvesters[0].power, 250);
  assert.equal(rt.applyMessage({ type: 'MaintenancePayment', harvesterId: '2001', credits: 100 }), true);
  assert.equal(rt.getSnapshot().harvesters[0].maintenance, 500);
});

test('prototype-key guards, non-finite guards, bounded caps, and deep-frozen snapshots', () => {
  const rt = createHarvesterTelemetryRuntime({
    maxHarvesters: 2,
    maxSamplesPerHarvester: 3,
    maxHistoryEvents: 4,
    initialNowMs: 100,
  });

  // Prototype-key rejection
  for (const badId of ['__proto__', 'constructor', 'prototype', '']) {
    assert.equal(rt.applyMessage({ type: 'HarvesterStatus', id: badId }), false);
    assert.equal(rt.selectHarvester(badId).ok, false);
    assert.equal(rt.buildEmptyHopper(badId).ok, false);
    assert.equal(rt.buildDiscardHopper(badId).ok, false);
    assert.equal(rt.buildDepositPower(badId, 100).ok, false);
    assert.equal(rt.buildPayMaintenance(badId, 100).ok, false);
    assert.equal(rt.estimateDepletion(badId), null);
  }
  assert.equal(rt.applyMessage({ type: '__proto__' }), false);

  // Non-finite & invalid numeric guards
  assert.equal(rt.applyMessage({
    type: 'HarvesterStatus',
    id: '3001',
    extractionRate: NaN,
    hopperCurrent: Infinity,
    hopperMax: -50,
    power: -10,
    maintenance: Number.NaN,
  }), true);
  const s3001 = rt.getSnapshot().harvesters[0];
  assert.equal(s3001.extractionRate, 0);
  assert.equal(s3001.hopperCurrent, 0);
  assert.equal(s3001.hopperMax, 0);
  assert.equal(s3001.power, 0);
  assert.equal(s3001.maintenance, 0);

  for (const badAmt of [NaN, Infinity, -Infinity, 0, -5, 1.5, '100', HARVESTER_TELEMETRY_LIMITS.maxPowerDeposit + 1]) {
    assert.equal(rt.buildDepositPower('3001', badAmt).ok, false);
    assert.equal(rt.buildPayMaintenance('3001', badAmt).ok, false);
  }

  // Bounded harvester & sample caps
  rt.applyMessage({ type: 'HarvesterStatus', id: '3002', timestampMs: 110 });
  rt.applyMessage({ type: 'HarvesterStatus', id: '3003', timestampMs: 120 });
  assert.equal(rt.getSnapshot().harvesters.length, 2);
  assert.deepEqual(rt.getSnapshot().harvesters.map((h) => h.id), ['3002', '3003']);

  for (let i = 1; i <= 6; i += 1) {
    rt.applyMessage({ type: 'HarvesterTelemetry', id: '3003', hopperCurrent: i * 10, timestampMs: 120 + i * 10 });
  }
  const h3003 = rt.getSnapshot().harvesters.find((h) => h.id === '3003');
  assert.equal(h3003.samples.length, 3);
  assert.ok(rt.getSnapshot().recentEvents.length <= 4);

  // Invalid packet inputs
  assert.equal(rt.applyPacket(null), false);
  assert.equal(rt.applyPacket(new Uint8Array([1, 2, 3])), false);

  // Deep immutability
  const snap = rt.getSnapshot();
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.summary), true);
  assert.equal(Object.isFrozen(snap.harvesters), true);
  assert.equal(Object.isFrozen(snap.harvesters[0]), true);
  assert.equal(Object.isFrozen(snap.harvesters[0].estimate), true);
  assert.equal(Object.isFrozen(snap.harvesters[0].estimate.alerts), true);
  assert.equal(Object.isFrozen(snap.stats), true);
  assert.throws(() => { snap.summary.activeCount = 999; }, TypeError);

  rt.reset();
  assert.equal(rt.getSnapshot().harvesters.length, 0);
  assert.equal(rt.getSnapshot().selected, null);
});

test('mock-DOM panel mount, telemetry cards, XSS safety, controls, and idempotent destroy', () => {
  const xss = '<img src=x onerror=alert(1)>';
  const rt = createHarvesterTelemetryRuntime({ playerId: '9001', initialNowMs: 0 });
  rt.applyMessage({
    type: 'HarvesterStatus',
    id: '4001',
    name: `Rig ${xss}`,
    active: true,
    resourceId: '8001',
    resourceName: xss,
    extractionRate: 12,
    hopperCurrent: 500,
    hopperMax: 1000,
    power: 300,
    powerMax: 1000,
    powerRate: 30,
    maintenance: 1200,
    maintenanceMax: 2400,
    maintenanceRate: 60,
    condition: 80,
    maxCondition: 100,
  });

  const doc = makeMockDocument();
  const container = doc.createElement('div');
  const sentPackets = [];
  const actions = [];
  const panel = mountHarvesterTelemetryPanel(container, rt, {
    document: doc,
    onSendPacket: (pkt, meta) => sentPackets.push({ pkt, meta }),
    onAction: (res) => actions.push(res),
  });

  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'harvester-telemetry');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'harvester-telemetry');

  // XSS rendered strictly as literal textContent
  const textContent = collectText(panel.el);
  assert.ok(textContent.includes(xss));
  assert.equal(findAll(panel.el, (n) => n.tagName === 'IMG').length, 0);

  // Runway gauge fills present
  assert.equal(findAll(panel.el, (n) => n.dataset.role === 'hopper-gauge-fill')[0].style.width, '50%');
  assert.equal(findAll(panel.el, (n) => n.dataset.role === 'power-gauge-fill')[0].style.width, '30%');
  assert.equal(findAll(panel.el, (n) => n.dataset.role === 'maintenance-gauge-fill')[0].style.width, '50%');
  assert.equal(findAll(panel.el, (n) => n.dataset.role === 'condition-gauge-fill')[0].style.width, '80%');

  // Empty hopper button
  const destInput = findAll(panel.el, (n) => n.dataset.role === 'dest-id-input')[0];
  destInput.value = '9055';
  const emptyBtn = findAll(panel.el, (n) => n.dataset.role === 'empty-hopper-btn')[0];
  emptyBtn.click();
  assert.equal(sentPackets.length, 1);
  assert.equal(sentPackets[0].meta.code, 237);
  assert.equal(sentPackets[0].meta.destId, '9055');
  assert.equal(sentPackets[0].meta.discard, false);

  // Discard hopper button
  const discardBtn = findAll(panel.el, (n) => n.dataset.role === 'discard-hopper-btn')[0];
  discardBtn.click();
  assert.equal(sentPackets.length, 2);
  assert.equal(sentPackets[1].meta.discard, true);

  // Power deposit button
  const powerInput = findAll(panel.el, (n) => n.dataset.role === 'power-amount-input')[0];
  powerInput.value = '400';
  findAll(panel.el, (n) => n.dataset.role === 'deposit-power-btn')[0].click();
  assert.equal(actions[actions.length - 1].action, 'deposit_power');
  assert.equal(actions[actions.length - 1].units, 400);

  // Maintenance payment button
  const maintInput = findAll(panel.el, (n) => n.dataset.role === 'maint-amount-input')[0];
  maintInput.value = '600';
  findAll(panel.el, (n) => n.dataset.role === 'pay-maint-btn')[0].click();
  assert.equal(actions[actions.length - 1].action, 'pay_maintenance');
  assert.equal(actions[actions.length - 1].credits, 600);

  // Idempotent destroy cleans up DOM & listeners
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(panel.el.totalListeners(), 0);
  panel.update(rt.getSnapshot());
});

test('static hygiene: zero unsafe HTML sinks, zero Node-only deps, zero forbidden terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-harvester-telemetry.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-harvester-telemetry.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-harvester-telemetry.test.js'), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), []);
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), []);

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|new\s+Function)\b/;
  assert.equal(unsafeSinkRe.test(uiSrc), false, 'public panel must contain no unsafe sinks');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false);
  assert.equal(hostPathRe.test(uiSrc), false);
  assert.equal(hostPathRe.test(testSrc), false);

  const bannedRe = new RegExp(`${'leg' + 'ends'}`, 'i');
  assert.equal(bannedRe.test(libSrc), false);
  assert.equal(bannedRe.test(uiSrc), false);
  assert.equal(bannedRe.test(testSrc), false);

  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false);
});

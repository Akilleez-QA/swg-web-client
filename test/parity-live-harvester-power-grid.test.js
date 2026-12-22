import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { OBJECT_TAGS, BASELINE_PACKAGE_IDS } from '../lib/parity/object-baselines.js';
import { EXT_OBJECT_SCHEMAS } from '../lib/parity/object-baselines-ext.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import {
  HARVESTER_POWER_GRID_LIMITS,
  HARVESTER_POWER_GRID_TABS,
  REFILL_STRATEGIES,
  SWG_INSO_SHARED_FIELDS,
  SWG_INSO_UI_FIELDS,
  createHarvesterPowerGridRuntime,
} from '../lib/parity/live-harvester-power-grid.js';
import { mountHarvesterPowerGridPanel } from '../public/parity-harvester-power-grid.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const HOUR_MS = 3_600_000;

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
    this.selected = false;
    this.style = {};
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

function buildInsoSharedDelta(targetId, activated, power, powerRate) {
  // Payload: u16 fieldCount=3, then fieldIndex(u16)+value for INSO_SHARED tail fields
  const sharedSchema = EXT_OBJECT_SCHEMAS[OBJECT_TAGS.INSO][BASELINE_PACKAGE_IDS.SHARED];
  const idxActivated = sharedSchema.findIndex(([name]) => name === 'activated');
  const idxPower = sharedSchema.findIndex(([name]) => name === 'power');
  const idxPowerRate = sharedSchema.findIndex(([name]) => name === 'powerRate');

  // payload: count(2) + (2+1) + (2+4) + (2+4) = 17 bytes
  const payload = new Uint8Array(17);
  const pv = new DataView(payload.buffer);
  let p = 0;
  pv.setUint16(p, 3, true); p += 2;
  pv.setUint16(p, idxActivated, true); p += 2;
  pv.setUint8(p, activated ? 1 : 0); p += 1;
  pv.setUint16(p, idxPower, true); p += 2;
  pv.setFloat32(p, power, true); p += 4;
  pv.setUint16(p, idxPowerRate, true); p += 2;
  pv.setFloat32(p, powerRate, true);

  // Envelope: u16 memberCount(5) + u32 cmd(DeltasMessage) + u64 targetId + 4B wireTag('OSNI') + u8 pkg(3) + u32 len + payload
  const out = new Uint8Array(2 + 4 + 8 + 4 + 1 + 4 + payload.length);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint16(o, 5, true); o += 2;
  dv.setUint32(o, opcode('DeltasMessage'), true); o += 4;
  dv.setBigUint64(o, BigInt(targetId), true); o += 8;
  for (let i = 0; i < 4; i += 1) {
    dv.setUint8(o + i, OBJECT_TAGS.INSO.charCodeAt(i));
  }
  o += 4;
  dv.setUint8(o, BASELINE_PACKAGE_IDS.SHARED); o += 1;
  dv.setUint32(o, payload.length, true); o += 4;
  out.set(payload, o);
  return out;
}

test('wires INSO baseline schema metadata and decodes INSO delta packets', () => {
  assert.deepEqual(HARVESTER_POWER_GRID_TABS, ['grid', 'refill', 'alerts']);
  assert.deepEqual(REFILL_STRATEGIES, ['equal', 'burn-rate', 'soonest-empty']);
  assert.equal(HARVESTER_POWER_GRID_LIMITS.insoWireTag, OBJECT_TAGS.INSO);
  assert.equal(HARVESTER_POWER_GRID_LIMITS.insoSupported, true);
  assert.ok(PARITY_OBJECT_TAGS.includes(OBJECT_TAGS.INSO));
  assert.ok(SWG_INSO_SHARED_FIELDS.includes('activated'));
  assert.ok(SWG_INSO_SHARED_FIELDS.includes('power'));
  assert.ok(SWG_INSO_SHARED_FIELDS.includes('powerRate'));
  assert.ok(SWG_INSO_UI_FIELDS.includes('condition'));

  const rt = createHarvesterPowerGridRuntime({ initialNowMs: 1_000 });
  const delta = buildInsoSharedDelta(123456n, true, 4200, 75);
  const added = rt.addUnit({
    id: 'inso-1',
    name: 'Fusion Solar',
    credits: 5000,
    maintenanceRatePerHour: 100,
    insoPacket: delta,
  });
  assert.equal(added.ok, true);
  assert.equal(added.unit.active, true);
  assert.equal(added.unit.power, 4200);
  assert.equal(added.unit.powerRatePerHour, 75);
  assert.equal(added.unit.wireTag, OBJECT_TAGS.INSO);
  assert.equal(rt.getSnapshot().schema.wireTag, OBJECT_TAGS.INSO);
  assert.equal(Object.isFrozen(rt), true);
  assert.equal(Object.isFrozen(rt.getSnapshot()), true);
  assert.equal(Object.isFrozen(rt.getSnapshot().units), true);
  assert.equal(Object.isFrozen(rt.getSnapshot().units[0]), true);

  // Reject malformed non-finite power inside INSO packet (rejected by Reader.float or non-finite guard)
  const badDelta = buildInsoSharedDelta(123457n, true, Number.NaN, 50);
  const badRes = rt.addUnit({ id: 'inso-bad', insoPacket: badDelta });
  assert.equal(badRes.ok, false);
  assert.ok(badRes.error === 'invalid-inso-packet' || badRes.error === 'invalid-inso-power');
  assert.equal(rt.getSnapshot().summary.unitCount, 1);
});

test('all 3 refill strategies satisfy exact integer conservation for credits and power', () => {
  const budgets = [1, 7, 100, 1000, 10003];

  for (const strategy of REFILL_STRATEGIES) {
    for (const budget of budgets) {
      const rt = createHarvesterPowerGridRuntime({
        initialNowMs: 0,
        units: [
          { id: 'h-a', name: 'Alpha', credits: 100, maintenanceRatePerHour: 10, power: 50, powerRatePerHour: 5 },
          { id: 'h-b', name: 'Beta', credits: 1000, maintenanceRatePerHour: 30, power: 900, powerRatePerHour: 25 },
          { id: 'h-c', name: 'Gamma', credits: 400, maintenanceRatePerHour: 60, power: 200, powerRatePerHour: 70 },
        ],
      });

      const crRes = rt.allocateCredits(budget, strategy);
      assert.equal(crRes.ok, true);
      assert.equal(crRes.totalAllocated, budget);
      assert.equal(crRes.remainder, 0);
      assert.equal(
        crRes.allocations.reduce((sum, r) => sum + r.added, 0),
        budget,
        `credits sum mismatch for ${strategy} budget=${budget}`,
      );
      assert.equal(
        crRes.snapshot.summary.totalCredits,
        1500 + budget,
        `credits total conservation failed for ${strategy} budget=${budget}`,
      );

      const pwRes = rt.allocatePower(budget, strategy);
      assert.equal(pwRes.ok, true);
      assert.equal(pwRes.totalAllocated, budget);
      assert.equal(pwRes.remainder, 0);
      assert.equal(
        pwRes.allocations.reduce((sum, r) => sum + r.added, 0),
        budget,
        `power sum mismatch for ${strategy} budget=${budget}`,
      );
      assert.equal(
        pwRes.snapshot.summary.totalPower,
        1150 + budget,
        `power total conservation failed for ${strategy} budget=${budget}`,
      );
    }
  }

  // Verify strategy behavioral distinction
  const eqRt = createHarvesterPowerGridRuntime({
    initialNowMs: 0,
    units: [
      { id: 'u1', name: 'Low', credits: 0, maintenanceRatePerHour: 10, power: 0, powerRatePerHour: 10 },
      { id: 'u2', name: 'High', credits: 1000, maintenanceRatePerHour: 90, power: 1000, powerRatePerHour: 90 },
    ],
  });
  const eqRes = eqRt.allocateCredits(101, 'equal');
  assert.deepEqual(eqRes.allocations.map((r) => [r.id, r.added]), [['u1', 51], ['u2', 50]]);

  const brRt = createHarvesterPowerGridRuntime({
    initialNowMs: 0,
    units: [
      { id: 'u1', name: 'Slow', credits: 100, maintenanceRatePerHour: 10, power: 100, powerRatePerHour: 10 },
      { id: 'u2', name: 'Fast', credits: 100, maintenanceRatePerHour: 90, power: 100, powerRatePerHour: 90 },
    ],
  });
  const brRes = brRt.allocateCredits(1000, 'burn-rate');
  assert.deepEqual(brRes.allocations.map((r) => [r.id, r.added]), [['u1', 100], ['u2', 900]]);

  const seRt = createHarvesterPowerGridRuntime({
    initialNowMs: 0,
    units: [
      { id: 'u1', name: 'Soonest', credits: 10, maintenanceRatePerHour: 10, power: 10, powerRatePerHour: 10 }, // 1h runway
      { id: 'u2', name: 'Later', credits: 500, maintenanceRatePerHour: 10, power: 500, powerRatePerHour: 10 }, // 50h runway
    ],
  });
  const seRes = seRt.allocateCredits(100, 'soonest-empty');
  assert.deepEqual(seRes.allocations.map((r) => [r.id, r.added]), [['u1', 100], ['u2', 0]]);
});

test('deterministic injectable clock advances burn, triggers alerts, and supports lookahead snapshot', () => {
  let simNow = 10_000;
  const rt = createHarvesterPowerGridRuntime({
    clock: () => simNow,
    alertThresholdHours: 10,
    units: [
      { id: 'h1', name: 'North Mine', credits: 120, maintenanceRatePerHour: 10, power: 200, powerRatePerHour: 10 },
      { id: 'h2', name: 'South Gas', credits: 500, maintenanceRatePerHour: 10, power: 50, powerRatePerHour: 10, active: false },
    ],
  });

  // Initial anchor tick (dt = 0)
  let snap = rt.tick();
  assert.equal(snap.summary.alertCount, 0);
  assert.equal(snap.summary.totalCredits, 620);

  // Pure lookahead snapshot at +5h must NOT mutate state
  const preview = rt.getSnapshot(simNow + 5 * HOUR_MS);
  assert.equal(preview.units.find((u) => u.id === 'h1').credits, 70);
  assert.equal(preview.alerts.length, 1);
  assert.equal(preview.alerts[0].severity, 'warn');
  assert.equal(rt.getSnapshot().units.find((u) => u.id === 'h1').credits, 120);

  // Advance clock by 5h: h1 credits -> 70 (7h runway <= 10h warn)
  simNow += 5 * HOUR_MS;
  snap = rt.tick();
  assert.equal(snap.units.find((u) => u.id === 'h1').credits, 70);
  assert.equal(snap.units.find((u) => u.id === 'h1').power, 150);
  // Inactive h2 burns maintenance credits but NOT power
  assert.equal(snap.units.find((u) => u.id === 'h2').credits, 450);
  assert.equal(snap.units.find((u) => u.id === 'h2').power, 50);
  assert.equal(snap.summary.warnCount, 1);
  assert.equal(snap.alertHistory.length, 1);

  // Advance clock by another 7h (12h total): h1 credits depleted -> critical
  simNow += 7 * HOUR_MS;
  snap = rt.tick();
  assert.equal(snap.units.find((u) => u.id === 'h1').credits, 0);
  assert.equal(snap.units.find((u) => u.id === 'h1').creditsDepleted, true);
  assert.equal(snap.summary.criticalCount, 1);

  // Raise threshold to 60h -> alerts fire for h1 power (8h) and h2 credits (38h) too
  const threshRes = rt.setAlertThresholdHours(60);
  assert.equal(threshRes.ok, true);
  assert.ok(threshRes.snapshot.summary.alertCount >= 3);

  // Clock regression must be ignored
  const beforeReg = rt.getSnapshot();
  const afterReg = rt.tick(simNow - HOUR_MS);
  assert.equal(afterReg.lastTickMs, beforeReg.lastTickMs);
  assert.equal(afterReg.summary.totalCredits, beforeReg.summary.totalCredits);

  // Reset clears fleet cleanly
  const resetSnap = rt.reset();
  assert.equal(resetSnap.summary.unitCount, 0);
  assert.equal(resetSnap.alertThresholdHours, 10);
});

test('prototype-key, non-finite, and bounded cap guards reject unsafe inputs', () => {
  const rt = createHarvesterPowerGridRuntime({ maxUnits: 2, maxListeners: 2, initialNowMs: 0 });

  assert.equal(rt.addUnit({ id: '__proto__', credits: 100 }).ok, false);
  assert.equal(rt.addUnit({ id: 'constructor', credits: 100 }).ok, false);
  assert.equal(rt.addUnit({ id: 'prototype', credits: 100 }).ok, false);
  assert.equal(rt.addUnit(JSON.parse('{"id":"ok1","__proto__":{"polluted":true}}')).ok, false);
  assert.equal(({}).polluted, undefined);

  assert.equal(rt.addUnit({ id: 'nan1', credits: Number.NaN }).ok, false);
  assert.equal(rt.addUnit({ id: 'inf1', powerRatePerHour: Number.POSITIVE_INFINITY }).ok, false);
  assert.equal(rt.addUnit({ id: 'neg1', credits: -10 }).ok, false);

  assert.equal(rt.allocateCredits(Number.NaN, 'equal').ok, false);
  assert.equal(rt.allocateCredits(10.5, 'equal').ok, false);
  assert.equal(rt.allocateCredits(-5, 'equal').ok, false);
  assert.equal(rt.allocateCredits(100, '__proto__').ok, false);
  assert.equal(rt.allocateCredits(100, 'unknown-strategy').ok, false);
  assert.equal(rt.setAlertThresholdHours(Number.NaN).ok, false);
  assert.equal(rt.setAlertThresholdHours(-1).ok, false);

  // Unit cap enforcement
  assert.equal(rt.addUnit({ id: 'u1', credits: 100, maintenanceRatePerHour: 5 }).ok, true);
  assert.equal(rt.addUnit({ id: 'u2', credits: 100, maintenanceRatePerHour: 5 }).ok, true);
  assert.equal(rt.addUnit({ id: 'u3', credits: 100, maintenanceRatePerHour: 5 }).ok, false);
  assert.equal(rt.addUnit({ id: 'u1', credits: 50 }).error, 'duplicate-unit');
  assert.equal(rt.removeUnit('__proto__').ok, false);
  assert.equal(rt.removeUnit('u2').ok, true);
  assert.equal(rt.getSnapshot().summary.unitCount, 1);

  // Snapshot immutability check
  const snap = rt.getSnapshot();
  assert.throws(() => { snap.summary.unitCount = 999; }, TypeError);
  assert.throws(() => { snap.units.push({}); }, TypeError);
});

test('UI panel mounts, switches tabs, handles refill/alerts/XSS safely, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const xssName = '<img src=x onerror="alert(1)"><script>boom()</script>';

  const rt = createHarvesterPowerGridRuntime({
    initialNowMs: 0,
    alertThresholdHours: 24,
    units: [
      { id: 'h-1', name: xssName, credits: 100, maintenanceRatePerHour: 10, power: 50, powerRatePerHour: 5 },
      { id: 'h-2', name: 'Rig Beta', credits: 800, maintenanceRatePerHour: 10, power: 400, powerRatePerHour: 5 },
    ],
  });

  const panel = mountHarvesterPowerGridPanel(container, rt, { document: doc });
  assert.equal(panel.el.dataset.parityFeature, 'harvester-power-grid');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'harvester-power-grid');
  assert.equal(container.children.length, 1);

  // XSS safety: literal text rendered, zero injected elements
  assert.ok(panel.el.allText().includes(xssName));
  assert.equal(panel.el.findAll((el) => el.tagName === 'IMG' || el.tagName === 'SCRIPT').length, 0);

  // Switch to Bulk Refill tab and execute allocation
  const refillTabBtn = panel.el.findAll((el) => el.dataset.tab === 'refill')[0];
  refillTabBtn.click();
  const stratSelect = panel.el.findAll((el) => el.dataset.role === 'strategy-select')[0];
  stratSelect.value = 'soonest-empty';
  stratSelect.dispatch('change');
  const creditsInput = panel.el.findAll((el) => el.dataset.role === 'refill-credits-input')[0];
  creditsInput.value = '200';
  const allocCrBtn = panel.el.findAll((el) => el.dataset.action === 'allocate-credits')[0];
  allocCrBtn.click();
  assert.equal(rt.getSnapshot().units.find((u) => u.id === 'h-1').credits, 300);

  // Switch to Alerts tab and change threshold
  const alertsTabBtn = panel.el.findAll((el) => el.dataset.tab === 'alerts')[0];
  alertsTabBtn.click();
  const threshInput = panel.el.findAll((el) => el.dataset.role === 'alert-threshold-input')[0];
  threshInput.value = '35';
  const threshBtn = panel.el.findAll((el) => el.dataset.action === 'set-threshold')[0];
  threshBtn.click();
  assert.equal(rt.getSnapshot().alertThresholdHours, 35);
  assert.ok(panel.el.findAll((el) => el.dataset.role === 'alert-item').length >= 1);

  // Back to Fleet Grid and remove a unit
  const gridTabBtn = panel.el.findAll((el) => el.dataset.tab === 'grid')[0];
  gridTabBtn.click();
  const removeBtn = panel.el.findAll((el) => el.dataset.action === 'remove-unit' && el.dataset.unitId === 'h-2')[0];
  removeBtn.click();
  assert.equal(rt.getSnapshot().summary.unitCount, 1);

  // Idempotent destroy
  const rootEl = panel.el;
  assert.ok(rootEl.totalListeners() > 0);
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(rootEl.totalListeners(), 0);
  panel.destroy();
  panel.update(rt.getSnapshot());
  rt.addUnit({ id: 'h-3', name: 'After Destroy', credits: 100 });
  assert.equal(container.children.length, 0);
});

test('static hygiene: zero unsafe sinks, zero Node-only APIs, zero Buffer, zero host paths, zero banned terms', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-harvester-power-grid.js'), 'utf8');
  const pubSrc = readFileSync(join(REPO_ROOT, 'public/parity-harvester-power-grid.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-harvester-power-grid.test.js'), 'utf8');

  const unsafeSinkRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b|\bnew\s+Function\b/;
  assert.equal(unsafeSinkRe.test(pubSrc), false, 'public module must have zero unsafe sinks');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must be free of Node-only APIs');
  assert.deepEqual(scanNodeOnlyUsage(pubSrc), [], 'public module must be free of Node-only APIs');
  assert.equal(/\bBuffer\b/.test(libSrc), false, 'lib module must not reference Buffer');
  assert.equal(/\bBuffer\b/.test(pubSrc), false, 'public module must not reference Buffer');
  assert.equal(/\bMath\.random\s*\(/.test(libSrc), false, 'lib module must not use Math.random');
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test module must not use Math.random');

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  assert.equal(hostPathRe.test(libSrc), false, 'lib module contains host path');
  assert.equal(hostPathRe.test(pubSrc), false, 'public module contains host path');
  assert.equal(hostPathRe.test(testSrc), false, 'test module contains host path');

  const bannedRe = new RegExp(`${'leg' + 'ends'}`, 'i');
  assert.equal(bannedRe.test(libSrc), false, 'lib module contains banned term');
  assert.equal(bannedRe.test(pubSrc), false, 'public module contains banned term');
  assert.equal(bannedRe.test(testSrc), false, 'test module contains banned term');
});

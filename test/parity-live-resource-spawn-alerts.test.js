import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { opcode } from '../lib/login.js';
import { ECONOMY_MESSAGE_NAMES } from '../lib/parity/economy-messages.js';
import { PARITY_WIRE_MESSAGE_NAMES, getParityWireOwner } from '../lib/parity/index.js';
import {
  DEFAULT_RANK_WEIGHTS,
  RESOURCE_ATTR_KEYS,
  RESOURCE_RULE_OPS,
  RESOURCE_SPAWN_LIMITS,
  RESOURCE_SPAWN_TABS,
  SWG_PLANETS,
  createResourceSpawnAlertsRuntime,
  extractSurveyResourceSpawns,
} from '../lib/parity/live-resource-spawn-alerts.js';
import { mountResourceSpawnAlertsPanel } from '../public/parity-resource-spawn-alerts.js';
import { scanNodeOnlyUsage } from '../tools/native-modules-check.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.type = '';
    this.placeholder = '';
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

  dispatch(event) {
    if (this.disabled && event === 'click') return;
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

  findOne(predicate) {
    return this.findAll(predicate)[0] ?? null;
  }

  allText() {
    let out = this.textContent || '';
    for (const child of this.children) out += ` ${child.allText()}`;
    return out;
  }
}

class MockDocument {
  createElement(tag) {
    return new MockElement(tag, this);
  }
}

function assertDeepFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `Expected object to be frozen: ${JSON.stringify(value)}`);
  if (Array.isArray(value)) {
    for (const item of value) assertDeepFrozen(item, seen);
  } else {
    for (const key of Object.keys(value)) assertDeepFrozen(value[key], seen);
  }
}

function encodeSurveyResourceListPacket({ resources, surveyType = 'mineral', surveyToolId = '9001' }) {
  const parts = [];
  const u16 = (v) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, true);
    parts.push(b);
  };
  const u32 = (v) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    parts.push(b);
  };
  const i64 = (v) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(v), true);
    parts.push(b);
  };
  const text = (s) => {
    const enc = new TextEncoder().encode(s);
    u16(enc.length);
    parts.push(enc);
  };

  u16(4);
  u32(opcode('ResourceListForSurveyMessage'));
  u32(resources.length);
  for (const r of resources) {
    text(r.resourceName);
    i64(r.resourceId);
    text(r.parentClassName);
  }
  text(surveyType);
  i64(surveyToolId);

  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

test('exports wire existing parity modules and extract ResourceListForSurveyMessage packets', () => {
  assert.deepEqual(RESOURCE_ATTR_KEYS, ['CR', 'CD', 'DR', 'FL', 'HR', 'MA', 'OQ', 'PE', 'SR', 'UT', 'ER']);
  assert.deepEqual(RESOURCE_SPAWN_TABS, ['spawns', 'rules', 'alerts']);
  assert.deepEqual(RESOURCE_RULE_OPS, ['>=', '>', '<=', '<', '==']);
  assert.deepEqual(DEFAULT_RANK_WEIGHTS, { OQ: 100 });
  assert.ok(SWG_PLANETS.includes('tatooine') && SWG_PLANETS.includes('dathomir'));

  assert.equal(RESOURCE_SPAWN_LIMITS.surveyMessageName, 'ResourceListForSurveyMessage');
  assert.equal(RESOURCE_SPAWN_LIMITS.surveyMessageRegistered, true);
  assert.equal(ECONOMY_MESSAGE_NAMES.includes('ResourceListForSurveyMessage'), true);
  assert.equal(PARITY_WIRE_MESSAGE_NAMES.includes('ResourceListForSurveyMessage'), true);
  assert.equal(RESOURCE_SPAWN_LIMITS.surveyMessageOwner, getParityWireOwner('ResourceListForSurveyMessage'));

  const pkt = encodeSurveyResourceListPacket({
    resources: [
      { resourceName: 'Zeola', resourceId: '1002', parentClassName: 'iron_doonium' },
      { resourceName: 'Alphaia', resourceId: '1001', parentClassName: 'copper_polysteel' },
    ],
    surveyType: 'mineral',
    surveyToolId: '555',
  });

  const extracted = extractSurveyResourceSpawns(pkt);
  assert.equal(extracted.ok, true);
  assert.equal(extracted.surveyType, 'mineral');
  assert.equal(extracted.surveyToolId, '555');
  assert.equal(extracted.spawns.length, 2);
  assert.equal(extracted.spawns[0].name, 'Alphaia');
  assert.equal(extracted.spawns[1].name, 'Zeola');
  assertDeepFrozen(extracted);

  const badSurvey = extractSurveyResourceSpawns({ type: 'WrongMessage', data: [] });
  assert.equal(badSurvey.ok, false);
});

test('spawn TTL expiration, non-mutating getSnapshot(nowMs), manual despawn, and bounded caps', () => {
  const rt = createResourceSpawnAlertsRuntime({ nowMs: 1000, maxSpawns: 3, maxRules: 2, maxAlerts: 2 });
  assert.equal(Object.isFrozen(rt), true);

  const s1 = rt.upsertSpawn({
    id: 'sp_iron',
    name: 'Doonium Iron',
    resourceClass: 'iron_doonium',
    planets: ['tatooine', 'naboo'],
    stats: { OQ: 950, SR: 820, MA: 710 },
    ttlMs: 5000,
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.spawn.expiresAtMs, 6000);
  assert.equal(s1.spawn.ttlRemainingMs, 5000);
  assert.equal(s1.spawn.active, true);

  rt.upsertSpawn({
    id: 'sp_copper',
    name: 'Polysteel Copper',
    resourceClass: 'copper_polysteel',
    planet: 'corellia',
    stats: { OQ: 800, CD: 920 },
    ttlMs: 20_000,
  });

  // getSnapshot(nowMs) projects expiration without mutating runtime state
  const futureSnap = rt.getSnapshot(7000);
  assert.equal(futureSnap.counts.activeSpawns, 1);
  assert.equal(futureSnap.counts.expiredSpawns, 1);
  assertDeepFrozen(futureSnap);

  const currentSnap = rt.getSnapshot();
  assert.equal(currentSnap.counts.activeSpawns, 2);
  assert.equal(currentSnap.counts.expiredSpawns, 0);

  // tick advances clock deterministically and expires sp_iron
  const tick1 = rt.tick(6000);
  assert.equal(tick1.ok, true);
  assert.deepEqual(tick1.expiredIds, ['sp_iron']);
  assert.equal(tick1.activeCount, 1);
  assert.equal(tick1.expiredCount, 1);

  // Monotonic clock does not rewind on older tick
  const tickBack = rt.tick(2000);
  assert.equal(tickBack.nowMs, 6000);

  // Manual despawn
  const desp = rt.despawn('sp_copper');
  assert.equal(desp.ok, true);
  assert.equal(desp.changed, true);
  assert.equal(desp.spawn.despawnReason, 'manual');
  assert.equal(rt.despawn('sp_copper').changed, false);
  assert.equal(rt.despawn('missing_id').ok, false);

  // Bounded maxSpawns (3) evicts oldest expired first
  rt.upsertSpawn({ id: 'sp_a', name: 'A', stats: { OQ: 500 }, ttlMs: 10_000 });
  rt.upsertSpawn({ id: 'sp_b', name: 'B', stats: { OQ: 600 }, ttlMs: 10_000 });
  const capped = rt.getSnapshot();
  assert.equal(capped.counts.totalSpawns, 3);
  assert.equal(capped.allSpawns.some((s) => s.id === 'sp_iron'), false);

  // Bounded maxRules (2)
  assert.equal(rt.addWatchRule({ id: 'r1', thresholds: { OQ: 400 } }).ok, true);
  assert.equal(rt.addWatchRule({ id: 'r2', thresholds: { OQ: 500 } }).ok, true);
  assert.equal(rt.addWatchRule({ id: 'r3', thresholds: { OQ: 600 } }).ok, false);
  assert.equal(rt.addWatchRule({ id: 'r3', thresholds: { OQ: 600 } }).error, 'rules_limit_reached');

  // Bounded maxAlerts (2)
  const snapWithAlerts = rt.getSnapshot();
  assert.equal(snapWithAlerts.counts.alerts, 2);
});

test('weighted ranking math across 11 attributes, missing-stat coverage, and planet filtering', () => {
  const rt = createResourceSpawnAlertsRuntime({ nowMs: 0 });

  rt.upsertSpawn({
    id: 'sp_full',
    name: 'Full Stat Steel',
    resourceClass: 'steel_duralloy',
    planets: ['dathomir', 'tatooine'],
    stats: { CR: 100, CD: 200, DR: 300, FL: 400, HR: 500, MA: 600, OQ: 900, PE: 700, SR: 800, UT: 850, ER: 650 },
    ttlMs: 100_000,
  });
  rt.upsertSpawn({
    id: 'sp_partial',
    name: 'Partial Stat Iron',
    resourceClass: 'iron_bronzium',
    planets: ['naboo'],
    stats: { OQ: 990 },
    ttlMs: 100_000,
  });

  // 50/50 OQ + SR:
  // sp_full = (900*50 + 800*50) / 100 = 850.00 (coverage 1)
  // sp_partial = (990*50 + 0*50) / 100 = 495.00 (coverage 0.5)
  const ranked = rt.rankForWeights({ OQ: 50, SR: 50 });
  assert.equal(ranked.ok, true);
  assert.equal(ranked.totalWeight, 100);
  assert.equal(ranked.rankings.length, 2);
  assert.equal(ranked.rankings[0].id, 'sp_full');
  assert.equal(ranked.rankings[0].score, 850);
  assert.equal(ranked.rankings[0].percent, 85);
  assert.equal(ranked.rankings[0].weightCoverage, 1);
  assert.equal(ranked.rankings[1].id, 'sp_partial');
  assert.equal(ranked.rankings[1].score, 495);
  assert.equal(ranked.rankings[1].weightCoverage, 0.5);

  // Planet filter restricts rankings & activeSpawns
  assert.equal(rt.setPlanetFilter('naboo').ok, true);
  const nabooSnap = rt.getSnapshot();
  assert.equal(nabooSnap.planetFilter, 'naboo');
  assert.equal(nabooSnap.rankings.length, 1);
  assert.equal(nabooSnap.rankings[0].id, 'sp_partial');

  // Clearing filter restores both
  rt.setPlanetFilter('all');
  assert.equal(rt.getSnapshot().rankings.length, 2);
});

test('watchlist rule triggering, operators, deduplication, and rule removal', () => {
  const rt = createResourceSpawnAlertsRuntime({ nowMs: 100 });
  const seenEvents = [];
  const unsub = rt.subscribe((snap) => seenEvents.push(snap.counts.alerts));

  // Rule added before spawns
  const rAdd = rt.addWatchRule({
    id: 'weapon_god',
    label: 'Weapon Steel Alert',
    thresholds: { OQ: 900, SR: 800 },
  });
  assert.equal(rAdd.ok, true);
  assert.equal(rAdd.rule.summary, 'OQ >= 900 && SR >= 800');

  // Spawn failing SR threshold does not trigger
  const miss = rt.upsertSpawn({
    id: 'sp_miss',
    name: 'Near Miss',
    planets: ['lok'],
    stats: { OQ: 950, SR: 799 },
    ttlMs: 10_000,
  });
  assert.equal(miss.triggeredAlerts.length, 0);

  // Spawn meeting both thresholds triggers immediately
  const hit = rt.upsertSpawn({
    id: 'sp_hit',
    name: 'Elite Steel',
    resourceClass: 'steel_thoranium',
    planets: ['lok', 'endor'],
    stats: { OQ: 920, SR: 840 },
    ttlMs: 10_000,
  });
  assert.equal(hit.triggeredAlerts.length, 1);
  assert.equal(hit.triggeredAlerts[0].ruleId, 'weapon_god');
  assert.deepEqual(hit.triggeredAlerts[0].matchedStats, { OQ: 920, SR: 840 });

  // Repeated tick() must not duplicate the same (ruleId, spawnId) alert
  const tRes = rt.tick(500);
  assert.equal(tRes.triggeredAlerts.length, 0);
  assert.equal(rt.getSnapshot().counts.alerts, 1);

  // Rule with explicit operators added after spawn triggers retroactively
  const opRule = rt.addWatchRule({
    id: 'exact_and_range',
    label: 'Exact Range Rule',
    planet: 'lok',
    conditions: [
      { stat: 'OQ', op: '>', value: 900 },
      { stat: 'SR', op: '<=', value: 840 },
      { stat: 'OQ', op: '==', value: 920 },
    ],
  });
  assert.equal(opRule.ok, true);
  assert.equal(opRule.triggeredAlerts.length, 1);
  assert.equal(opRule.triggeredAlerts[0].spawnId, 'sp_hit');

  // Remove rule
  assert.equal(rt.removeWatchRule('weapon_god').ok, true);
  assert.equal(rt.removeWatchRule('weapon_god').ok, false);
  assert.equal(rt.getSnapshot().counts.rules, 1);

  unsub();
  const countBefore = seenEvents.length;
  rt.reset();
  assert.equal(seenEvents.length, countBefore);
  assert.equal(rt.getSnapshot().counts.totalSpawns, 0);
  assert.equal(rt.getSnapshot().counts.rules, 0);
  assert.equal(rt.getSnapshot().counts.alerts, 0);
});

test('prototype-key and non-finite guards reject hostile inputs', () => {
  const rt = createResourceSpawnAlertsRuntime({ nowMs: 0 });

  const protoSpawn = JSON.parse('{"id":"p1","name":"Bad","stats":{"__proto__":900}}');
  assert.equal(rt.upsertSpawn(protoSpawn).ok, false);
  assert.equal(rt.upsertSpawn(protoSpawn).error, 'forbidden_key');

  const protoRule = JSON.parse('{"id":"r1","thresholds":{"constructor":500}}');
  assert.equal(rt.addWatchRule(protoRule).ok, false);
  assert.equal(rt.addWatchRule(protoRule).error, 'forbidden_key');

  assert.equal(rt.upsertSpawn({ id: '__proto__', name: 'X', stats: { OQ: 500 } }).ok, false);
  assert.equal(rt.upsertSpawn({ id: 'ok1', name: 'X', stats: { OQ: NaN } }).ok, false);
  assert.equal(rt.upsertSpawn({ id: 'ok2', name: 'X', stats: { OQ: Infinity } }).ok, false);
  assert.equal(rt.upsertSpawn({ id: 'ok3', name: 'X', stats: { OQ: 1001 } }).ok, false);
  assert.equal(rt.upsertSpawn({ id: 'ok4', name: 'X', stats: { OQ: -1 } }).ok, false);
  assert.equal(rt.upsertSpawn({ id: 'ok5', name: 'X', stats: { BAD: 500 } }).ok, false);
  assert.equal(rt.upsertSpawn({ id: 'ok6', name: 'X', stats: { OQ: 500 }, ttlMs: -50 }).ok, false);
  assert.equal(rt.upsertSpawn({ id: 'ok7', name: 'X', stats: { OQ: 500 }, ttlMs: Infinity }).ok, false);

  assert.equal(rt.rankForWeights({ OQ: NaN }).ok, false);
  assert.equal(rt.rankForWeights({ OQ: Infinity }).ok, false);
  assert.equal(rt.rankForWeights({ OQ: -10 }).ok, false);
  assert.equal(rt.rankForWeights({ OQ: 0 }).ok, false);
  assert.equal(rt.rankForWeights(JSON.parse('{"prototype":10}')).ok, false);

  assert.equal(rt.setPlanetFilter('__proto__').ok, false);
  assert.equal(rt.setPlanetFilter('bad planet!').ok, false);
  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(Infinity).ok, false);
  assert.equal(rt.despawn('constructor').ok, false);
  assert.equal(rt.removeWatchRule('prototype').ok, false);

  assert.equal(rt.getSnapshot().counts.totalSpawns, 0);
  assert.equal(rt.getSnapshot().counts.rules, 0);
});

test('mock-DOM panel mount, tab interactions, XSS safety, and idempotent destroy', () => {
  const doc = new MockDocument();
  const container = doc.createElement('div');
  const rt = createResourceSpawnAlertsRuntime({ nowMs: 1000 });

  const xssName = '<script>alert("xss")</script> Steel';
  const xssRule = '<img src=x onerror=alert(1)>';

  rt.upsertSpawn({
    id: 'sp_xss',
    name: xssName,
    resourceClass: 'steel_carbonite',
    planets: ['tatooine'],
    stats: { OQ: 980, SR: 870 },
    ttlMs: 86_400_000,
  });
  rt.addWatchRule({
    id: 'rule_xss',
    label: xssRule,
    thresholds: { OQ: 900, SR: 800 },
  });

  const panel = mountResourceSpawnAlertsPanel(container, rt, { document: doc });
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'resource-spawn-alerts');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'resource-spawn-alerts');

  // Verify no script/img elements were ever created (XSS rendered strictly as textContent)
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(panel.el.allText().includes(xssName));

  // Switch to Watch Rules tab and add a rule via UI
  const rulesTab = panel.el.findOne((n) => n.dataset.tab === 'rules');
  rulesTab.click();
  assert.ok(panel.el.allText().includes(xssRule));

  const idInput = panel.el.findOne((n) => n.dataset.role === 'rule-id-input');
  const labelInput = panel.el.findOne((n) => n.dataset.role === 'rule-label-input');
  const valInput = panel.el.findOne((n) => n.dataset.role === 'rule-value-input');
  const addRuleBtn = panel.el.findOne((n) => n.dataset.action === 'add-rule');
  idInput.value = 'ui_rule';
  labelInput.value = 'UI High OQ';
  valInput.value = '850';
  addRuleBtn.click();
  assert.equal(rt.getSnapshot().counts.rules, 2);

  // Switch to Triggered Alerts tab
  const alertsTab = panel.el.findOne((n) => n.dataset.tab === 'alerts');
  alertsTab.click();
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'alerts-table'));
  assert.equal(panel.el.findAll((n) => n.tagName === 'SCRIPT' || n.tagName === 'IMG').length, 0);
  assert.ok(panel.el.allText().includes(xssName));
  assert.ok(panel.el.allText().includes(xssRule));

  // Switch back to Active Spawns tab, test planet filter & weight preset
  const spawnsTab = panel.el.findOne((n) => n.dataset.tab === 'spawns');
  spawnsTab.click();

  const weaponPreset = panel.el.findOne((n) => n.dataset.preset === 'weapon');
  weaponPreset.click();
  assert.equal(rt.getSnapshot().activeWeights.SR, 50);

  const planetSelect = panel.el.findOne((n) => n.dataset.role === 'planet-filter');
  planetSelect.value = 'naboo';
  planetSelect.dispatch('change');
  assert.ok(panel.el.findOne((n) => n.dataset.role === 'empty-spawns'));

  planetSelect.value = 'tatooine';
  planetSelect.dispatch('change');
  const despawnBtn = panel.el.findOne((n) => n.dataset.action === 'despawn');
  assert.ok(despawnBtn);
  despawnBtn.click();
  assert.equal(rt.getSnapshot().counts.activeSpawns, 0);

  // Idempotent destroy removes all listeners and detaches element
  assert.ok(panel.el.totalListeners() > 0);
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.totalListeners(), 0);
  assert.equal(container.children.length, 0);

  // Mutations after destroy do not throw or mutate detached UI
  rt.upsertSpawn({ id: 'after_destroy', name: 'Ignored', stats: { OQ: 700 } });
  panel.update(rt.getSnapshot());
});

test('static checks: zero unsafe sinks, zero Node-only deps, and clean branding across all 3 files', () => {
  const libSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-resource-spawn-alerts.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-resource-spawn-alerts.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-resource-spawn-alerts.test.js'), 'utf8');

  assert.deepEqual(scanNodeOnlyUsage(libSrc), [], 'lib module must have zero Node-only usage');
  assert.deepEqual(scanNodeOnlyUsage(uiSrc), [], 'public panel must have zero Node-only usage');

  const unsafeSinks = [
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
    'document.write',
    'eval(',
    'new Function',
  ];
  for (const sink of unsafeSinks) {
    assert.equal(uiSrc.includes(sink), false, `public panel must not use unsafe sink: ${sink}`);
  }

  const forbiddenBrand = ['leg', 'ends'].join('');
  for (const [label, src] of [
    ['lib', libSrc],
    ['public', uiSrc],
    ['test', testSrc],
  ]) {
    assert.equal(
      src.toLowerCase().includes(forbiddenBrand),
      false,
      `${label} file must not contain forbidden brand term`,
    );
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OBJECT_TAGS } from '../lib/parity/object-baselines.js';
import {
  BUIO_SHARED_SCHEMA_FIELDS,
  BUIO_TAG,
  CAMP_KITS,
  CAMP_KIT_KEYS,
  CAMP_MODULES,
  CAMP_MODULE_KEYS,
  SCOUT_CAMP_LIMITS,
  createScoutCampTrackingRuntime,
} from '../lib/parity/live-scout-camp-tracking.js';
import { mountScoutCampTrackingPanel } from '../public/parity-scout-camp-tracking.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.className = '';
    this.type = '';
    this.value = '';
    this.placeholder = '';
    this.min = '';
    this.max = '';
    this.disabled = false;
    this.hidden = false;
    this.dataset = {};
    this.attributes = new Map();
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this._textContent = '';
    this._listeners = new Map();
    const self = this;
    this.classList = {
      toggle(name, force) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        const shouldAdd = force !== undefined ? Boolean(force) : !set.has(name);
        if (shouldAdd) set.add(name);
        else set.delete(name);
        self.className = [...set].join(' ');
      },
    };
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get textContent() {
    return this._textContent;
  }
  set textContent(v) {
    this._textContent = String(v ?? '');
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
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
  addEventListener(event, handler) {
    if (!this._listeners.has(event)) this._listeners.set(event, []);
    this._listeners.get(event).push(handler);
  }
  removeEventListener(event, handler) {
    const list = this._listeners.get(event);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx !== -1) list.splice(idx, 1);
  }
  dispatchEvent(event) {
    const list = this._listeners.get(event) ?? [];
    for (const fn of [...list]) fn({ type: event, target: this });
  }
  listenerCount(event) {
    return (this._listeners.get(event) ?? []).length;
  }
  findOne(pred) {
    if (pred(this)) return this;
    for (const child of this.children) {
      const found = child.findOne(pred);
      if (found) return found;
    }
    return null;
  }
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const child of this.children) child.findAll(pred, out);
    return out;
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

test('camp deployment, BUIO parity metadata, duration countdown, expiry, and disband', () => {
  let clock = 10_000;
  const rt = createScoutCampTrackingRuntime({ now: () => clock, skillLevel: 85 });

  assert.equal(BUIO_TAG, OBJECT_TAGS.BUIO);
  assert.ok(BUIO_SHARED_SCHEMA_FIELDS.length > 0);
  assert.deepEqual(CAMP_KIT_KEYS, ['basic', 'multiperson', 'high-tech', 'field-base']);
  assert.deepEqual(CAMP_MODULE_KEYS, ['healing', 'entertainer', 'crafting', 'cloning', 'shuttle']);

  const initial = rt.getSnapshot();
  assert.equal(initial.camp, null);
  assert.equal(initial.parity.objectTag, BUIO_TAG);
  assert.equal(initial.parity.buioFieldCount, BUIO_SHARED_SCHEMA_FIELDS.length);
  assert.ok(initial.parity.wireMessages > 0);

  const deploy = rt.deployCamp('basic', { planet: 'tatooine', x: 100, y: 5, z: -200 });
  assert.equal(deploy.ok, true);
  assert.equal(deploy.objectTag, BUIO_TAG);
  assert.equal(deploy.expiresAtMs, 10_000 + CAMP_KITS.basic.durationMs);

  // Duplicate deployment blocked while active
  assert.equal(rt.deployCamp('multiperson', { x: 10, y: 0, z: 10 }).reason, 'camp_already_deployed');

  // Countdown advances deterministically with injected clock
  clock = 10_000 + 600_000;
  const midTick = rt.tick(clock);
  assert.equal(midTick.expired, false);
  assert.equal(midTick.remainingMs, CAMP_KITS.basic.durationMs - 600_000);
  assert.equal(rt.getSnapshot().camp.remainingMs, 1_200_000);

  // Add visitor before expiry so XP is captured in expiry summary
  assert.equal(rt.addVisitor('visitor-1').ok, true);

  // Expire camp
  clock = 10_000 + CAMP_KITS.basic.durationMs;
  const expTick = rt.tick(clock);
  assert.equal(expTick.expired, true);
  assert.equal(rt.getSnapshot().camp, null);
  assert.equal(rt.getSnapshot().lastCampSummary.reason, 'expired');
  assert.equal(rt.getSnapshot().lastCampSummary.totalXp, CAMP_KITS.basic.baseXpPerVisitor);
  assert.equal(rt.getSnapshot().stats.campsExpired, 1);

  // Redeploy and disband manually
  assert.equal(rt.deployCamp('field-base', { planet: 'naboo', x: 0, y: 0, z: 0 }).ok, true);
  assert.equal(rt.toggleModule('shuttle', true).ok, true);
  assert.equal(rt.addVisitor('ranger-1').ok, true);
  const disband = rt.disbandCamp();
  assert.equal(disband.ok, true);
  assert.equal(disband.summary.reason, 'disbanded');
  assert.equal(disband.summary.totalXp, CAMP_KITS['field-base'].baseXpPerVisitor + CAMP_MODULES.shuttle.xpBonus);
  assert.equal(rt.getSnapshot().camp, null);
  assert.equal(rt.disbandCamp().reason, 'no_active_camp');
});

test('module toggles enforce kit support and aggregate bonuses accurately', () => {
  let clock = 0;
  const rt = createScoutCampTrackingRuntime({ now: () => clock });

  assert.equal(rt.toggleModule('healing', true).reason, 'no_active_camp');

  assert.equal(rt.deployCamp('basic', { x: 0, y: 0, z: 0 }).ok, true);
  assert.equal(rt.toggleModule('healing', true).ok, true);
  assert.equal(rt.toggleModule('shuttle', true).reason, 'module_not_supported');
  assert.equal(rt.toggleModule('healing', 'yes').reason, 'invalid_toggle');

  assert.equal(rt.disbandCamp().ok, true);
  assert.equal(rt.deployCamp('high-tech', { x: 0, y: 0, z: 0 }).ok, true);
  assert.equal(rt.toggleModule('healing', true).ok, true);
  assert.equal(rt.toggleModule('entertainer', true).ok, true);
  assert.equal(rt.toggleModule('crafting', true).ok, true);
  assert.equal(rt.toggleModule('cloning', true).ok, true);
  assert.equal(rt.toggleModule('shuttle', true).reason, 'module_not_supported');

  const snap = rt.getSnapshot();
  assert.equal(snap.bonuses.woundHealBonus, 25);
  assert.equal(snap.bonuses.mindHealBonus, 30);
  assert.equal(snap.bonuses.craftingQualityBonus, 15);
  assert.equal(snap.bonuses.bindAllowed, true);
  assert.equal(snap.bonuses.travelCooldownReductionPct, 0);
  assert.equal(snap.counts.activeModules, 4);
  assert.equal(snap.bonuses.xpBonus, 40 + 45 + 50 + 65);
});

test('visitor tracking deduplicates, enforces capacity, and preserves lifetime XP', () => {
  let clock = 0;
  const rt = createScoutCampTrackingRuntime({ now: () => clock, maxVisitorsCap: 3 });

  assert.equal(rt.addVisitor('v1').reason, 'no_active_camp');
  assert.equal(rt.deployCamp('basic', { x: 0, y: 0, z: 0 }).ok, true);
  assert.equal(rt.toggleModule('healing', true).ok, true);

  assert.equal(rt.addVisitor('v1').ok, true);
  const dup = rt.addVisitor('v1');
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.visitorCount, 1);

  assert.equal(rt.addVisitor('v2').ok, true);
  assert.equal(rt.addVisitor('v3').ok, true);
  assert.equal(rt.addVisitor('v4').reason, 'camp_full');

  const removed = rt.removeVisitor('v2');
  assert.equal(removed.ok, true);
  assert.equal(removed.visitorCount, 2);
  assert.equal(removed.lifetimeVisitors, 3);
  assert.equal(removed.totalXp, 3 * (CAMP_KITS.basic.baseXpPerVisitor + CAMP_MODULES.healing.xpBonus));
  assert.equal(rt.removeVisitor('v2').reason, 'visitor_not_found');
});

test('area tracking scan scales range with skill, computes bearings, masking, and bounds history', () => {
  let clock = 500;
  const rt = createScoutCampTrackingRuntime({
    now: () => clock,
    maxScanHistory: 2,
    wildlife: [
      { id: 'c-near', name: 'Near Dewback', species: 'dewback', planet: 'tatooine', x: 0, y: 0, z: 50, threat: 'low', awareness: 30, harvestable: 'hide' },
      { id: 'c-far', name: 'Far Krayt', species: 'krayt', planet: 'tatooine', x: 250, y: 0, z: 0, threat: 'high', awareness: 85, harvestable: 'bone' },
      { id: 'c-other', name: 'Naboo Peko', species: 'peko', planet: 'naboo', x: 5, y: 0, z: 5, threat: 'low', awareness: 20, harvestable: 'meat' },
    ],
  });

  // Low skill misses far creature
  const lowScan = rt.scanArea({ planet: 'tatooine', x: 0, y: 0, z: 0 }, 0);
  assert.equal(lowScan.ok, true);
  assert.equal(lowScan.scan.range, SCOUT_CAMP_LIMITS.minScanRange);
  assert.equal(lowScan.scan.contactCount, 1);
  assert.equal(lowScan.scan.contacts[0].id, 'c-near');
  assert.equal(lowScan.scan.contacts[0].cardinal, 'N');
  assert.equal(lowScan.scan.masking.status, 'unmasked');
  assert.equal(lowScan.scan.contacts[0].maskedFromTarget, false);

  // Deploy field-base and scan at high skill
  assert.equal(rt.deployCamp('field-base', { planet: 'tatooine', x: 0, y: 0, z: 0 }).ok, true);
  const highScan = rt.scanArea({ planet: 'tatooine', x: 0, y: 0, z: 0 }, 100);
  assert.equal(highScan.ok, true);
  assert.equal(highScan.scan.range, SCOUT_CAMP_LIMITS.maxScanRange);
  assert.equal(highScan.scan.contactCount, 2);
  assert.equal(highScan.scan.contacts[1].cardinal, 'E');
  assert.equal(highScan.scan.masking.status, 'hidden');
  assert.equal(highScan.scan.contacts[0].maskedFromTarget, true);
  assert.equal(highScan.scan.contacts[1].maskedFromTarget, true);

  // History bounded to 2
  const thirdScan = rt.scanArea({ planet: 'tatooine', x: 0, y: 0, z: 0 }, 50);
  assert.equal(thirdScan.ok, true);
  assert.equal(rt.getSnapshot().scanHistory.length, 2);
  assert.equal(rt.getSnapshot().lastScan.id, thirdScan.scan.id);
});

test('prototype-key guards, non-finite guards, immutability, subscribe, and reset', () => {
  let clock = 0;
  const rt = createScoutCampTrackingRuntime({ now: () => clock });

  for (const bad of ['__proto__', 'constructor', 'prototype', 'toString']) {
    assert.equal(rt.deployCamp(bad, { x: 0, y: 0, z: 0 }).ok, false);
    assert.equal(rt.addVisitor(bad).ok, false);
    assert.equal(rt.removeVisitor(bad).ok, false);
    assert.equal(rt.toggleModule(bad, true).ok, false);
  }

  assert.equal(rt.deployCamp('basic', { x: Number.NaN, y: 0, z: 0 }).ok, false);
  assert.equal(rt.deployCamp('basic', { x: Number.POSITIVE_INFINITY, y: 0, z: 0 }).ok, false);
  assert.equal(rt.scanArea({ x: 0, y: Number.NEGATIVE_INFINITY, z: 0 }, 50).ok, false);
  assert.equal(rt.scanArea({ x: 0, y: 0, z: 0 }, Number.NaN).ok, false);
  assert.equal(rt.tick(Number.NaN).ok, false);
  assert.equal(rt.tick(-1).ok, false);

  // Clamping extreme coords & skills
  assert.equal(rt.deployCamp('basic', { x: 999999, y: -999999, z: 10 }).ok, true);
  const snap = rt.getSnapshot();
  assert.equal(snap.camp.position.x, SCOUT_CAMP_LIMITS.maxCoordsAbs);
  assert.equal(snap.camp.position.y, -SCOUT_CAMP_LIMITS.maxCoordsAbs);

  // Deep freeze immutability
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.camp), true);
  assert.equal(Object.isFrozen(snap.camp.position), true);
  assert.equal(Object.isFrozen(snap.modules), true);
  assert.equal(Object.isFrozen(snap.bonuses), true);
  assert.equal(Object.isFrozen(rt), true);

  let notified = 0;
  const unsub = rt.subscribe(() => { notified += 1; });
  rt.reset();
  assert.equal(notified, 1);
  assert.equal(rt.getSnapshot().camp, null);
  unsub();
  unsub();
  rt.deployCamp('basic', { x: 0, y: 0, z: 0 });
  assert.equal(notified, 1);
});

test('mock-DOM mount, tabs, controls, XSS safety, and idempotent destroy', () => {
  let clock = 0;
  const xssName = '<img src=x onerror=alert(1)>';
  const rt = createScoutCampTrackingRuntime({
    now: () => clock,
    wildlife: [
      { id: 'xss-mob', name: xssName, species: 'dewback', planet: 'tatooine', x: 10, y: 0, z: 10, threat: 'low', awareness: 20, harvestable: 'hide' },
    ],
  });

  const doc = createMockDocument();
  const container = doc.createElement('div');
  const panel = mountScoutCampTrackingPanel(container, rt, { document: doc });

  assert.equal(panel.el.dataset.parityFeature, 'scout-camp-tracking');
  assert.equal(panel.el.getAttribute('data-parity-feature'), 'scout-camp-tracking');

  // Tab switching
  const statusTab = panel.el.findOne((n) => n.dataset?.tabPanel === 'status');
  const modulesTab = panel.el.findOne((n) => n.dataset?.tabPanel === 'modules');
  const trackingTab = panel.el.findOne((n) => n.dataset?.tabPanel === 'tracking');
  assert.equal(statusTab.hidden, false);
  assert.equal(modulesTab.hidden, true);
  assert.equal(trackingTab.hidden, true);

  panel.el.findOne((n) => n.dataset?.tab === 'modules').dispatchEvent('click');
  assert.equal(modulesTab.hidden, false);
  assert.equal(statusTab.hidden, true);

  panel.el.findOne((n) => n.dataset?.tab === 'tracking').dispatchEvent('click');
  assert.equal(trackingTab.hidden, false);
  assert.equal(modulesTab.hidden, true);

  // Deploy via UI button
  const deployBtn = panel.el.findOne((n) => n.dataset?.role === 'deploy-camp');
  const disbandBtn = panel.el.findOne((n) => n.dataset?.role === 'disband-camp');
  assert.equal(deployBtn.disabled, false);
  assert.equal(disbandBtn.disabled, true);
  deployBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().camp.kit, 'basic');
  assert.equal(deployBtn.disabled, true);
  assert.equal(disbandBtn.disabled, false);

  // Toggle healing module via UI button
  const healingToggle = panel.el.findOne((n) => n.dataset?.role === 'toggle-module' && n.dataset?.module === 'healing');
  healingToggle.dispatchEvent('click');
  assert.equal(rt.getSnapshot().bonuses.woundHealBonus, 25);

  // Add visitor via UI
  const visitorInput = panel.el.findOne((n) => n.dataset?.role === 'visitor-input');
  visitorInput.value = 'scout-7';
  panel.el.findOne((n) => n.dataset?.role === 'add-visitor').dispatchEvent('click');
  assert.equal(rt.getSnapshot().counts.activeVisitors, 1);

  // Scan via UI and verify XSS payload is rendered strictly as textContent
  panel.el.findOne((n) => n.dataset?.role === 'scan-area').dispatchEvent('click');
  const contactName = panel.el.findOne((n) => n.className === 'parity-sc-contact-name');
  assert.equal(contactName.textContent, xssName);
  assert.equal(contactName.children.length, 0);

  // Disband via UI
  disbandBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().camp, null);

  // Idempotent destroy
  panel.destroy();
  panel.destroy();
  assert.equal(panel.el.parentNode, null);
  assert.equal(deployBtn.listenerCount('click'), 0);
  panel.update(rt.getSnapshot());
});

test('static audit: zero unsafe sinks, zero node:* or Buffer deps, zero host paths, and clean terminology', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-scout-camp-tracking.js'), 'utf8');
  const panelSrc = readFileSync(join(REPO_ROOT, 'public/parity-scout-camp-tracking.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-scout-camp-tracking.test.js'), 'utf8');
  const disallowedWord = new RegExp(['leg', 'ends'].join(''), 'i');

  for (const [name, src] of [
    ['lib/parity/live-scout-camp-tracking.js', runtimeSrc],
    ['public/parity-scout-camp-tracking.js', panelSrc],
  ]) {
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    assert.equal(/['"]node:/.test(codeOnly), false, `${name} must not import node:*`);
    assert.equal(/\bBuffer\b/.test(codeOnly), false, `${name} must not reference Buffer`);
    assert.equal(/(?:\/home\/|\/mnt\/|\/Users\/)[A-Za-z0-9_-]+/.test(src), false, `${name} must not contain host paths`);
  }

  for (const [name, src] of [
    ['lib/parity/live-scout-camp-tracking.js', runtimeSrc],
    ['public/parity-scout-camp-tracking.js', panelSrc],
    ['test/parity-live-scout-camp-tracking.test.js', testSrc],
  ]) {
    assert.equal(disallowedWord.test(src), false, `${name} contains disallowed term`);
  }

  const unsafeSinks = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const re of unsafeSinks) {
    assert.equal(re.test(panelSrc), false, `public/parity-scout-camp-tracking.js matched unsafe sink ${re}`);
  }
});

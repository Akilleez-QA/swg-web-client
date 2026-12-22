import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CHASSIS_PAINT_CATALOG,
  DECAL_CATALOG,
  DECAL_SLOTS,
  PAINT_PRESETS,
  PAINT_SLOTS,
  PAINT_SLOT_KEYS,
  SPACE_CHASSIS_PAINT_LIMITS,
  buildAppearanceSummary,
  createSpaceChassisPaintRuntime,
  parsePaintColor,
} from '../lib/parity/live-space-chassis-paint.js';
import { SHIP_OBJECT_TAGS } from '../lib/parity/object-baselines-ship.js';
import { PARITY_OBJECT_TAGS, getParityCoverageSummary } from '../lib/parity/index.js';
import { SAFE_KEY_RE } from '../lib/parity/ui-mediators.js';
import { mountSpaceChassisPaintPanel } from '../public/parity-space-chassis-paint.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

class MockElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.disabled = false;
    this.hidden = false;
    this.type = '';
    this.style = {};
    this._listeners = new Map();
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
    if (idx >= 0) {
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

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  addEventListener(eventName, handler) {
    let list = this._listeners.get(eventName);
    if (!list) {
      list = [];
      this._listeners.set(eventName, list);
    }
    list.push(handler);
  }

  removeEventListener(eventName, handler) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  listenerCount(eventName) {
    return (this._listeners.get(eventName) ?? []).length;
  }

  dispatchEvent(eventName) {
    const list = [...(this._listeners.get(eventName) ?? [])];
    const evt = { type: eventName, target: this };
    for (const fn of list) fn(evt);
  }

  queryAll(predicate, out = []) {
    if (predicate(this)) out.push(this);
    for (const child of this.children) child.queryAll(predicate, out);
    return out;
  }

  queryOne(predicate) {
    return this.queryAll(predicate)[0] ?? null;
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

function assertDeeplyFrozen(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, 'Expected object/array to be frozen');
  for (const key of Object.keys(value)) {
    assertDeeplyFrozen(value[key], seen);
  }
}

test('wires existing parity modules and exposes expected catalog metadata', () => {
  const rt = createSpaceChassisPaintRuntime();
  assert.equal(Object.isFrozen(rt), true);

  const snap = rt.getSnapshot();
  assert.equal(snap.schema.shipWireTag, SHIP_OBJECT_TAGS.SHIP);
  assert.equal(snap.schema.shipObjectType, 'SHIP');
  assert.equal(snap.schema.hasAppearanceDataField, true);
  assert.equal(snap.schema.hasChassisTypeField, true);
  assert.equal(snap.schema.hasFactionField, true);
  assert.equal(snap.schema.hasWingNameField, true);
  assert.equal(snap.schema.parityObjectTagsCount, PARITY_OBJECT_TAGS.length);
  assert.deepEqual(snap.schema.coverage, getParityCoverageSummary());

  const chassisIds = CHASSIS_PAINT_CATALOG.map((c) => c.id);
  for (const expected of ['xwing', 'tie_interceptor', 'z95', 'ywing', 'dunelizard', 'kimogila', 'yt1300', 'vt49']) {
    assert.ok(chassisIds.includes(expected), `Missing chassis ${expected}`);
    assert.match(expected, SAFE_KEY_RE);
  }
  assert.deepEqual(PAINT_SLOT_KEYS, ['primary', 'secondary', 'trim', 'engine_glow', 'cockpit_tint']);
  assert.equal(PAINT_SLOTS.length, 5);
  assert.equal(DECAL_SLOTS.length, 3);
  assert.ok(DECAL_CATALOG.length >= 6);
  assert.ok(PAINT_PRESETS.some((p) => p.faction === 'rebel'));
  assert.ok(PAINT_PRESETS.some((p) => p.faction === 'imperial'));
  assert.ok(PAINT_PRESETS.some((p) => p.faction === 'neutral'));
});

test('paint color parsing & slot validation handle hex, RGB, and invalid inputs', () => {
  const h6 = parsePaintColor('#A1b2C3');
  assert.equal(h6.ok, true);
  assert.equal(h6.color.hex, '#a1b2c3');
  assert.deepEqual(h6.color.rgb, { r: 161, g: 178, b: 195 });

  const h3 = parsePaintColor('#f0A');
  assert.equal(h3.ok, true);
  assert.equal(h3.color.hex, '#ff00aa');
  assert.deepEqual(h3.color.rgb, { r: 255, g: 0, b: 170 });

  const rgb = parsePaintColor({ r: 10, g: 200, b: 42 });
  assert.equal(rgb.ok, true);
  assert.equal(rgb.color.hex, '#0ac82a');

  assert.equal(parsePaintColor('#zzzzzz').ok, false);
  assert.equal(parsePaintColor('#12345').ok, false);
  assert.equal(parsePaintColor({ r: -1, g: 0, b: 0 }).ok, false);
  assert.equal(parsePaintColor({ r: 256, g: 0, b: 0 }).ok, false);
  assert.equal(parsePaintColor({ r: NaN, g: 0, b: 0 }).ok, false);
  assert.equal(parsePaintColor({ r: Infinity, g: 0, b: 0 }).ok, false);
  assert.equal(parsePaintColor({ r: 1.5, g: 0, b: 0 }).ok, false);
  assert.equal(parsePaintColor(null).ok, false);

  const rt = createSpaceChassisPaintRuntime();
  assert.equal(rt.setPaintSlot('primary', '#112233').ok, true);
  assert.equal(rt.getSnapshot().colors.primary.hex, '#112233');
  assert.equal(rt.setPaintSlot('trim', { r: 250, g: 100, b: 5 }).ok, true);
  assert.equal(rt.getSnapshot().colors.trim.hex, '#fa6405');
  assert.equal(rt.setPaintSlot('unknown_slot', '#ffffff').ok, false);
  assert.equal(rt.setPaintSlot('primary', 'not-a-color').ok, false);
  assert.equal(rt.getSnapshot().stats.rejectedOps, 2);
});

test('selectChassis preserves per-chassis paint state and resetPaint restores defaults', () => {
  const rt = createSpaceChassisPaintRuntime({ initialChassisId: 'xwing' });
  const defaultXwingPrimary = rt.getSnapshot().colors.primary.hex;

  assert.equal(rt.setPaintSlot('primary', '#00ff88').ok, true);
  assert.equal(rt.selectChassis('tie_interceptor').ok, true);
  assert.equal(rt.getSnapshot().selectedChassisId, 'tie_interceptor');
  assert.notEqual(rt.getSnapshot().colors.primary.hex, '#00ff88');

  assert.equal(rt.selectChassis('xwing').ok, true);
  assert.equal(rt.getSnapshot().colors.primary.hex, '#00ff88');

  assert.equal(rt.resetPaint().ok, true);
  assert.equal(rt.getSnapshot().colors.primary.hex, defaultXwingPrimary);
  assert.equal(rt.selectChassis('nonexistent').ok, false);
});

test('presets and decals apply cleanly and enforce opacity bounds', () => {
  const rt = createSpaceChassisPaintRuntime();
  assert.equal(rt.applyPreset('imperial_royal_guard').ok, true);
  let snap = rt.getSnapshot();
  assert.equal(snap.activePresetId, 'imperial_royal_guard');
  assert.equal(snap.colors.primary.hex, '#7a161b');
  assert.equal(snap.decals.tail_fin.decalId, 'imperial_crest');
  assert.equal(snap.decals.tail_fin.opacity, 1);

  assert.equal(rt.applyPreset('missing_preset').ok, false);

  assert.equal(rt.setDecal('wing_upper', 'rebel_starbird', 0.45).ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.decals.wing_upper.decalId, 'rebel_starbird');
  assert.equal(snap.decals.wing_upper.opacity, 0.45);
  assert.match(snap.appearanceSummary, /wing_upper:rebel_starbird@0\.45/);

  assert.equal(rt.setDecal('wing_upper', 'rebel_starbird', -0.01).ok, false);
  assert.equal(rt.setDecal('wing_upper', 'rebel_starbird', 1.01).ok, false);
  assert.equal(rt.setDecal('wing_upper', 'rebel_starbird', NaN).ok, false);
  assert.equal(rt.setDecal('wing_upper', 'rebel_starbird', Infinity).ok, false);
  assert.equal(rt.setDecal('bad_slot', 'rebel_starbird', 0.5).ok, false);
  assert.equal(rt.setDecal('wing_upper', 'bad_decal', 0.5).ok, false);

  assert.equal(rt.setDecal('wing_upper', null, 1).ok, true);
  assert.equal(rt.getSnapshot().decals.wing_upper.decalId, 'none');

  const summary = buildAppearanceSummary('xwing', snap.colors, snap.decals);
  assert.match(summary, /^wire:PIHS;chassis:xwing;/);
});

test('custom scheme CRUD, deterministic clock, monotonic tick, and bounded caps work', () => {
  let fakeNow = 1000;
  const rt = createSpaceChassisPaintRuntime({
    clock: () => fakeNow,
    initialNowMs: 1000,
    maxCustomSchemes: 2,
  });

  assert.equal(rt.getSnapshot().nowMs, 1000);
  assert.equal(rt.tick(500).advanced, false);
  assert.equal(rt.getSnapshot().nowMs, 1000);
  assert.equal(rt.tick(NaN).ok, false);
  assert.equal(rt.tick(-5).ok, false);
  assert.equal(rt.tick(Infinity).ok, false);

  const tRes = rt.tick(1500);
  assert.equal(tRes.ok, true);
  assert.equal(tRes.advanced, true);
  assert.equal(rt.getSnapshot().nowMs, 1500);
  assert.equal(rt.getSnapshot().tickCount, 1);

  fakeNow = 2000;
  assert.equal(rt.saveCustomScheme('   ').ok, false);
  const s1 = rt.saveCustomScheme('Squad Alpha');
  assert.equal(s1.ok, true);
  assert.equal(s1.scheme.id, 'scheme_1');
  assert.equal(s1.scheme.createdAtMs, 2000);

  fakeNow = 2500;
  const s2 = rt.saveCustomScheme('Squad Beta');
  assert.equal(s2.ok, true);
  assert.equal(s2.scheme.id, 'scheme_2');

  const s3 = rt.saveCustomScheme('Squad Gamma');
  assert.equal(s3.ok, false);
  assert.equal(s3.code, 'scheme_limit_reached');

  assert.equal(rt.deleteCustomScheme('scheme_1').ok, true);
  assert.equal(rt.deleteCustomScheme('scheme_1').ok, false);
  assert.equal(rt.getSnapshot().savedSchemes.length, 1);
  assert.equal(rt.getSnapshot().maxCustomSchemes, 2);

  assert.equal(rt.reset().ok, true);
  assert.equal(rt.getSnapshot().savedSchemes.length, 0);
  assert.equal(rt.getSnapshot().nowMs, 1000);
  assert.equal(rt.getSnapshot().tickCount, 0);
  assert.equal(SPACE_CHASSIS_PAINT_LIMITS.maxCustomSchemes, 16);
});

test('prototype-key guards and deep-freeze snapshot immutability hold', () => {
  const rt = createSpaceChassisPaintRuntime();
  for (const badKey of ['__proto__', 'constructor', 'prototype', 'hasOwnProperty']) {
    assert.equal(rt.selectChassis(badKey).ok, false);
    assert.equal(rt.setPaintSlot(badKey, '#112233').ok, false);
    assert.equal(rt.applyPreset(badKey).ok, false);
    assert.equal(rt.setDecal(badKey, 'rebel_starbird', 0.5).ok, false);
    assert.equal(rt.setDecal('wing_upper', badKey, 0.5).ok, false);
    assert.equal(rt.deleteCustomScheme(badKey).ok, false);
    assert.equal(rt.saveCustomScheme('Bad Id', { id: badKey }).ok, false);
  }

  const poisoned = JSON.parse('{"r":10,"g":20,"b":30,"__proto__":{"polluted":true}}');
  assert.equal(parsePaintColor(poisoned).ok, false);

  const snap = rt.getSnapshot();
  assertDeeplyFrozen(snap);
  assert.throws(() => {
    snap.colors.primary.hex = '#000000';
  }, TypeError);
  assert.throws(() => {
    snap.savedSchemes.push({});
  }, TypeError);

  assert.throws(() => rt.subscribe('not-a-fn'), TypeError);
});

test('DOM panel mounts, switches 3 tabs, escapes XSS via textContent, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createSpaceChassisPaintRuntime();
  const xssName = '<img src=x onerror=alert(1)><script>evil()</script>';
  assert.equal(rt.saveCustomScheme(xssName).ok, true);

  const panel = mountSpaceChassisPaintPanel(container, rt);
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'space-chassis-paint');
  assert.equal(container.children.length, 1);

  assert.equal(panel.el.queryOne((n) => n.tagName === 'IMG'), null);
  assert.equal(panel.el.queryOne((n) => n.tagName === 'SCRIPT'), null);

  const tabChassis = panel.el.queryOne((n) => n.getAttribute('data-scp-tab') === 'chassis');
  const tabPresets = panel.el.queryOne((n) => n.getAttribute('data-scp-tab') === 'presets');
  const tabSchemes = panel.el.queryOne((n) => n.getAttribute('data-scp-tab') === 'schemes');
  const paneChassis = panel.el.queryOne((n) => n.getAttribute('data-scp-panel') === 'chassis');
  const panePresets = panel.el.queryOne((n) => n.getAttribute('data-scp-panel') === 'presets');
  const paneSchemes = panel.el.queryOne((n) => n.getAttribute('data-scp-panel') === 'schemes');

  assert.equal(tabChassis.textContent, 'Chassis & Slots');
  assert.equal(tabPresets.textContent, 'Presets & Decals');
  assert.equal(tabSchemes.textContent, 'Saved Schemes');

  assert.equal(paneChassis.hidden, false);
  assert.equal(panePresets.hidden, true);
  assert.equal(paneSchemes.hidden, true);

  // Switch chassis & apply slot color
  const ytBtn = panel.el.queryOne((n) => n.getAttribute('data-scp-chassis') === 'yt1300');
  assert.ok(ytBtn);
  ytBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().selectedChassisId, 'yt1300');

  const primaryInput = panel.el.queryOne((n) => n.getAttribute('data-scp-slot-input') === 'primary');
  const primaryApply = panel.el.queryOne(
    (n) => n.getAttribute('data-scp-action') === 'apply-slot' && n.getAttribute('data-slot-key') === 'primary',
  );
  primaryInput.value = '#334455';
  primaryApply.dispatchEvent('click');
  assert.equal(rt.getSnapshot().colors.primary.hex, '#334455');

  // Presets & Decals tab
  tabPresets.dispatchEvent('click');
  assert.equal(panePresets.hidden, false);
  assert.equal(paneChassis.hidden, true);

  const blackSunBtn = panel.el.queryOne((n) => n.getAttribute('data-scp-preset') === 'neutral_black_sun');
  blackSunBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().activePresetId, 'neutral_black_sun');

  const decalSlot = panel.el.queryOne((n) => n.getAttribute('data-scp-control') === 'decal-slot');
  const decalId = panel.el.queryOne((n) => n.getAttribute('data-scp-control') === 'decal-id');
  const decalOpacity = panel.el.queryOne((n) => n.getAttribute('data-scp-control') === 'decal-opacity');
  const applyDecalBtn = panel.el.queryOne((n) => n.getAttribute('data-scp-action') === 'apply-decal');
  decalSlot.value = 'tail_fin';
  decalId.value = 'bounty_mark';
  decalOpacity.value = '0.7';
  applyDecalBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().decals.tail_fin.decalId, 'bounty_mark');
  assert.equal(rt.getSnapshot().decals.tail_fin.opacity, 0.7);

  // Saved Schemes tab
  tabSchemes.dispatchEvent('click');
  assert.equal(paneSchemes.hidden, false);
  const schemeNameNode = panel.el.queryOne((n) => n.className === 'parity-scp-scheme-name');
  assert.ok(schemeNameNode);
  assert.match(schemeNameNode.textContent, /<img src=x onerror=alert\(1\)>/);

  const schemeNameInput = panel.el.queryOne((n) => n.getAttribute('data-scp-control') === 'scheme-name');
  const saveSchemeBtn = panel.el.queryOne((n) => n.getAttribute('data-scp-action') === 'save-scheme');
  schemeNameInput.value = 'Nighthawk';
  saveSchemeBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().savedSchemes.length, 2);

  const deleteFirst = panel.el.queryOne(
    (n) => n.getAttribute('data-scp-action') === 'delete-scheme' && n.getAttribute('data-scheme-id') === 'scheme_1',
  );
  deleteFirst.dispatchEvent('click');
  assert.equal(rt.getSnapshot().savedSchemes.length, 1);

  // Idempotent destroy
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(tabChassis.listenerCount('click'), 0);
  assert.equal(saveSchemeBtn.listenerCount('click'), 0);
  assert.equal(applyDecalBtn.listenerCount('click'), 0);

  rt.selectChassis('xwing');
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static security, zero-Node-dep, determinism, host-path, and branding checks pass for all 3 new files', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-space-chassis-paint.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-space-chassis-paint.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-space-chassis-paint.test.js'), 'utf8');

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(sink), false, `UI panel must not contain ${sink}`);
    assert.equal(runtimeSrc.includes(sink), false, `Runtime module must not contain ${sink}`);
  }

  for (const [label, src] of [['runtime', runtimeSrc], ['ui', uiSrc]]) {
    assert.equal(/['"]node:/.test(src), false, `${label} must not import node:* modules`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
    assert.equal(new RegExp('\\bDate\\.' + 'now\\s*\\(').test(src), false, `${label} must not use clock fallback`);
    assert.equal(new RegExp('\\bMath\\.' + 'random\\s*\\(').test(src), false, `${label} must not use non-deterministic RNG`);
  }

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandA = new RegExp('leg' + 'ends', 'i');
  const forbiddenBrandB = new RegExp('ledg' + 'end', 'i');
  for (const [label, src] of [['runtime', runtimeSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} must not contain host path`);
    assert.equal(forbiddenBrandA.test(src), false, `${label} must not contain forbidden branding term`);
    assert.equal(forbiddenBrandB.test(src), false, `${label} must not contain forbidden branding term`);
  }
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test must be deterministic (no Math.random)');
});

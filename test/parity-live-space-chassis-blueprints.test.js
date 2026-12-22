import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CHASSIS_BLUEPRINTS,
  RE_LEVEL_REQUIREMENTS,
  SPACE_CHASSIS_BLUEPRINTS_LIMITS,
  compareParts,
  computeRePreview,
  createSpaceChassisBlueprintsRuntime,
  validateChassisBlueprint,
} from '../lib/parity/live-space-chassis-blueprints.js';
import { SHIP_OBJECT_TAGS } from '../lib/parity/object-baselines-ship.js';
import { PARITY_OBJECT_TAGS } from '../lib/parity/index.js';
import { mountSpaceChassisBlueprintsPanel } from '../public/parity-space-chassis-blueprints.js';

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

function makeWeaponPart(id, overrides = {}) {
  return {
    id,
    name: `Blaster ${id}`,
    kind: 'weapon',
    reLevel: 1,
    maker: 'Corellia Arms',
    mass: 3000,
    energyDrain: 1400,
    armor: 500,
    maxArmor: 500,
    hitpoints: 600,
    maxHitpoints: 600,
    damageMin: 200,
    damageMax: 300,
    vsShields: 0.9,
    vsArmor: 0.6,
    energyPerShot: 40,
    refireRate: 0.5,
    ...overrides,
  };
}

test('exports wire cleanly to existing parity SHIP schema and index metadata', () => {
  const rt = createSpaceChassisBlueprintsRuntime();
  const snap = rt.getSnapshot();

  assert.equal(snap.schema.shipWireTag, SHIP_OBJECT_TAGS.SHIP);
  assert.equal(snap.schema.shipWireTag, 'PIHS');
  assert.equal(snap.schema.parityRegistered, PARITY_OBJECT_TAGS.includes(SHIP_OBJECT_TAGS.SHIP));
  assert.equal(snap.schema.parityRegistered, true);
  assert.ok(snap.schema.packageFieldCounts[1] > 20);
  assert.ok(snap.schema.componentFieldNames.includes('componentMass'));
  assert.ok(snap.schema.componentFieldNames.includes('weaponDamageMaximum'));
  assert.equal(RE_LEVEL_REQUIREMENTS.length, 10);
  assert.equal(CHASSIS_BLUEPRINTS.length >= 5, true);
});

test('RE bit matching validates empty, insufficient, excess, exact, and kind mismatch across levels 1..10', () => {
  for (let level = 1; level <= 10; level += 1) {
    const req = RE_LEVEL_REQUIREMENTS[level - 1];
    assert.equal(req.level, level);
    assert.equal(req.requiredBits, level + 1);

    const empty = computeRePreview([], level);
    assert.equal(empty.canCommit, false);
    assert.equal(empty.bitMatch, 'empty');

    const shortParts = Array.from({ length: req.requiredBits - 1 }, (_, i) =>
      makeWeaponPart(`short_${level}_${i}`, { reLevel: level }),
    );
    const shortRes = computeRePreview(shortParts, level);
    assert.equal(shortRes.canCommit, false);
    assert.equal(shortRes.bitMatch, 'insufficient');
    assert.equal(shortRes.errors[0].code, 'insufficient_bits');

    const exactParts = Array.from({ length: req.requiredBits }, (_, i) =>
      makeWeaponPart(`exact_${level}_${i}`, { reLevel: level }),
    );
    const exactRes = computeRePreview(exactParts, level);
    assert.equal(exactRes.canCommit, true);
    assert.equal(exactRes.bitMatch, 'exact');
    assert.equal(exactRes.kindMatch, true);
    assert.equal(exactRes.allLevelsMatch, true);

    const excessParts = Array.from({ length: req.requiredBits + 1 }, (_, i) =>
      makeWeaponPart(`excess_${level}_${i}`, { reLevel: level }),
    );
    const excessRes = computeRePreview(excessParts, level);
    assert.equal(excessRes.canCommit, false);
    assert.equal(excessRes.bitMatch, 'excess');
    assert.equal(excessRes.errors[0].code, 'excess_bits');
  }

  // Kind mismatch blocks commit
  const mixed = computeRePreview(
    [
      makeWeaponPart('mix_w1', { kind: 'weapon' }),
      makeWeaponPart('mix_e1', { kind: 'engine', engineSpeed: 90 }),
    ],
    1,
  );
  assert.equal(mixed.canCommit, false);
  assert.equal(mixed.kindMatch, false);
  assert.equal(mixed.errors.some((e) => e.code === 'kind_mismatch'), true);
});

test('RE deterministic stat combination math scales monotonically across levels 1..10', () => {
  let prevDamageMax = 0;
  let prevMass = Infinity;
  let prevDrain = Infinity;
  let prevRefire = Infinity;

  for (let level = 1; level <= 10; level += 1) {
    const req = RE_LEVEL_REQUIREMENTS[level - 1];
    const parts = Array.from({ length: req.requiredBits }, (_, i) =>
      makeWeaponPart(`p_${level}_${i}`, {
        reLevel: level,
        damageMax: i === 0 ? 400 : 320,
        mass: i === 0 ? 2800 : 3200,
        energyDrain: i === 0 ? 1200 : 1400,
        refireRate: i === 0 ? 0.4 : 0.5,
      }),
    );
    const preview = computeRePreview(parts, level);
    assert.equal(preview.canCommit, true);
    assert.ok(preview.output);

    // Check exact formula for damageMax: (best*0.75 + mean*0.25) * bonusMultiplier * (1 + synergyBonus)
    const meanDmg = parts.reduce((s, p) => s + p.damageMax, 0) / parts.length;
    const expectedDmg = Math.round(((400 * 0.75 + meanDmg * 0.25) * req.bonusMultiplier * (1 + req.synergyBonus)) * 10) / 10;
    assert.equal(preview.output.damageMax, expectedDmg);

    // Monotonic improvement across levels 1..10
    assert.ok(preview.output.damageMax > prevDamageMax, `L${level} damageMax should exceed L${level - 1}`);
    assert.ok(preview.output.mass < prevMass, `L${level} mass should be lower than L${level - 1}`);
    assert.ok(preview.output.energyDrain < prevDrain, `L${level} drain should be lower than L${level - 1}`);
    assert.ok(preview.output.refireRate < prevRefire, `L${level} refireRate should be lower than L${level - 1}`);

    prevDamageMax = preview.output.damageMax;
    prevMass = preview.output.mass;
    prevDrain = preview.output.energyDrain;
    prevRefire = preview.output.refireRate;
  }
});

test('commitReCombine consumes inputs, adds synthesized part, logs history, and rejects invalid state', () => {
  const rt = createSpaceChassisBlueprintsRuntime({ includeDefaults: false });
  assert.equal(rt.addPart(makeWeaponPart('w1', { damageMax: 300, mass: 3200 })).ok, true);
  assert.equal(rt.addPart(makeWeaponPart('w2', { damageMax: 360, mass: 2900 })).ok, true);

  assert.equal(rt.setReLevel(1).ok, true);
  // Not enough bits yet
  const failEmpty = rt.commitReCombine();
  assert.equal(failEmpty.ok, false);
  assert.equal(failEmpty.code, 'empty_inputs');

  assert.equal(rt.toggleReInput('w1').ok, true);
  const failShort = rt.commitReCombine();
  assert.equal(failShort.ok, false);
  assert.equal(failShort.code, 'insufficient_bits');

  assert.equal(rt.toggleReInput('w2').ok, true);
  const preview = rt.previewReOutput();
  assert.equal(preview.canCommit, true);
  assert.ok(preview.output.damageMax > 360);

  const combined = rt.commitReCombine();
  assert.equal(combined.ok, true);
  assert.equal(combined.part.isReOutput, true);
  assert.equal(combined.part.reLevel, 1);
  assert.deepEqual(combined.consumedIds, ['w1', 'w2']);

  const snap = rt.getSnapshot();
  assert.equal(snap.partCount, 1);
  assert.equal(snap.parts[0].id, combined.part.id);
  assert.equal(snap.re.inputIds.length, 0);
  assert.equal(snap.re.history.length, 1);
  assert.equal(snap.re.totalCombines, 1);
});

test('part diffing computes +/- deltas, better flags, and ShipComponentModel chassis fit & overload', () => {
  const rt = createSpaceChassisBlueprintsRuntime({ blueprintId: 'bp_z95' });
  assert.equal(rt.setComparePair('wpn_borstel_a', 'wpn_borstel_b').ok, true);

  const snap = rt.getSnapshot();
  assert.equal(snap.compare.ok, true);
  assert.equal(snap.compare.sameKind, true);

  const dmgDiff = snap.compare.diffs.find((d) => d.key === 'damageMax');
  assert.ok(dmgDiff);
  assert.equal(dmgDiff.delta, 25);
  assert.equal(dmgDiff.sign, '+');
  assert.equal(dmgDiff.better, 'b');

  const massDiff = snap.compare.diffs.find((d) => d.key === 'mass');
  assert.ok(massDiff);
  assert.equal(massDiff.delta, -150);
  assert.equal(massDiff.sign, '-');
  assert.equal(massDiff.better, 'b'); // lower mass is better

  // Overload detection via ShipComponentModel
  assert.equal(rt.addPart(makeWeaponPart('heavy_overload', { mass: 120_000, energyDrain: 20_000 })).ok, true);
  const overloadCmp = compareParts(
    rt.getSnapshot().parts.find((p) => p.id === 'wpn_borstel_a'),
    rt.getSnapshot().parts.find((p) => p.id === 'heavy_overload'),
    CHASSIS_BLUEPRINTS.find((b) => b.id === 'bp_z95'),
  );
  assert.equal(overloadCmp.fitA.massOverload, false);
  assert.equal(overloadCmp.fitB.massOverload, true);
  assert.equal(overloadCmp.fitB.reactorOverload, true);
});

test('chassis blueprints validate certifications, materials, and switching', () => {
  const rt = createSpaceChassisBlueprintsRuntime({
    playerCerts: ['cert_trader_engineering_1', 'cert_pilot_novice'],
  });

  // Z-95 requires only Trader: Engineering I + novice pilot
  assert.equal(rt.selectChassisBlueprint('bp_z95').ok, true);
  let snap = rt.getSnapshot();
  assert.equal(snap.blueprints.selectedId, 'bp_z95');
  assert.equal(snap.blueprints.validation.hasAllCerts, true);
  assert.equal(snap.blueprints.validation.missingCerts.length, 0);
  assert.ok(snap.blueprints.selected.materials.length >= 3);

  // YT-1300 requires Master Trader: Engineering + freighter pilot
  assert.equal(rt.selectChassisBlueprint('bp_yt1300').ok, true);
  snap = rt.getSnapshot();
  assert.equal(snap.blueprints.validation.hasAllCerts, false);
  assert.equal(snap.blueprints.validation.missingCerts.length, 2);

  // Direct helper validation with all certs granted
  const yt = CHASSIS_BLUEPRINTS.find((b) => b.id === 'bp_yt1300');
  const fullCertCheck = validateChassisBlueprint(yt, yt.requiredCerts.map((c) => c.id));
  assert.equal(fullCertCheck.hasAllCerts, true);
});

test('guards reject prototype-polluting keys, non-finite stats, and enforce bounded caps', () => {
  const rt = createSpaceChassisBlueprintsRuntime({ includeDefaults: false, maxParts: 3, maxReInputs: 2 });

  // Prototype keys
  assert.equal(rt.addPart(makeWeaponPart('__proto__')).code, 'invalid_part_id');
  assert.equal(rt.addPart(makeWeaponPart('constructor')).code, 'invalid_part_id');
  assert.equal(rt.addPart(makeWeaponPart('prototype')).code, 'invalid_part_id');
  const polluted = JSON.parse('{"id":"ok_id","kind":"weapon","__proto__":{"polluted":true}}');
  assert.equal(rt.addPart(polluted).code, 'forbidden_key');
  assert.equal(rt.selectChassisBlueprint('__proto__').code, 'unknown_blueprint');
  assert.equal(rt.setComparePair('__proto__', 'constructor').code, 'invalid_part_id');

  // Non-finite numbers and invalid levels
  assert.equal(rt.addPart(makeWeaponPart('bad_nan', { mass: NaN })).code, 'invalid_number');
  assert.equal(rt.addPart(makeWeaponPart('bad_inf', { damageMax: Infinity })).code, 'invalid_number');
  assert.equal(rt.addPart(makeWeaponPart('bad_neg', { energyDrain: -5 })).code, 'invalid_number');
  assert.equal(rt.addPart(makeWeaponPart('bad_str', { armor: '500' })).code, 'invalid_number');
  assert.equal(rt.setReLevel(0).code, 'invalid_re_level');
  assert.equal(rt.setReLevel(11).code, 'invalid_re_level');
  assert.equal(rt.setReLevel(NaN).code, 'invalid_re_level');
  assert.equal(rt.setReLevel(2.5).code, 'invalid_re_level');

  // Bounded caps
  assert.equal(rt.addPart(makeWeaponPart('cap_1')).ok, true);
  assert.equal(rt.addPart(makeWeaponPart('cap_2')).ok, true);
  assert.equal(rt.addPart(makeWeaponPart('cap_3')).ok, true);
  assert.equal(rt.addPart(makeWeaponPart('cap_4')).code, 'parts_limit_reached');
  assert.equal(rt.toggleReInput('cap_1').ok, true);
  assert.equal(rt.toggleReInput('cap_2').ok, true);
  assert.equal(rt.toggleReInput('cap_3').code, 're_input_limit_reached');

  // Global constants sanity
  assert.ok(SPACE_CHASSIS_BLUEPRINTS_LIMITS.maxParts >= 16);
});

test('snapshots are deep-frozen, subscribe/unsubscribe and reset work cleanly', () => {
  const rt = createSpaceChassisBlueprintsRuntime();
  const snap = rt.getSnapshot();

  assert.equal(Object.isFrozen(snap), true);
  assert.equal(Object.isFrozen(snap.parts), true);
  assert.equal(Object.isFrozen(snap.parts[0]), true);
  assert.equal(Object.isFrozen(snap.re), true);
  assert.equal(Object.isFrozen(snap.re.levels), true);
  assert.equal(Object.isFrozen(snap.compare), true);
  assert.equal(Object.isFrozen(snap.compare.diffs), true);
  assert.equal(Object.isFrozen(snap.blueprints), true);
  assert.equal(Object.isFrozen(snap.blueprints.selected.materials), true);

  assert.throws(() => { snap.parts.push({}); }, TypeError);
  assert.throws(() => { snap.blueprints.selected.materials[0].quantity = 0; }, TypeError);

  const seen = [];
  const unsub = rt.subscribe((s) => seen.push(s.seq));
  rt.setReLevel(3);
  rt.selectChassisBlueprint('bp_yt1300');
  unsub();
  rt.setReLevel(5);
  assert.deepEqual(seen, [1, 2]);

  rt.reset();
  const resetSnap = rt.getSnapshot();
  assert.equal(resetSnap.re.level, 1);
  assert.equal(resetSnap.re.inputIds.length, 0);
  assert.equal(resetSnap.blueprints.selectedId, CHASSIS_BLUEPRINTS[0].id);
});

test('mountSpaceChassisBlueprintsPanel renders tabbed pure DOM, handles interactions, escapes XSS, and destroys idempotently', () => {
  const doc = createMockDocument();
  const container = doc.createElement('div');
  const rt = createSpaceChassisBlueprintsRuntime();

  // Add an XSS payload part name & maker
  const xssName = '<img src=x onerror=alert(1)>';
  assert.equal(rt.addPart(makeWeaponPart('xss_part', { name: xssName, maker: '<script>evil()</script>' })).ok, true);

  const panel = mountSpaceChassisBlueprintsPanel(container, rt);
  assert.equal(Object.isFrozen(panel), true);
  assert.equal(panel.el.dataset.parityFeature, 'space-chassis-blueprints');
  assert.equal(container.children.length, 1);

  // Verify XSS payload stayed inside textContent, never created an IMG or SCRIPT element
  assert.equal(panel.el.queryOne((n) => n.tagName === 'IMG'), null);
  assert.equal(panel.el.queryOne((n) => n.tagName === 'SCRIPT'), null);
  const xssRow = panel.el.queryOne((n) => n.getAttribute('data-part-id') === 'xss_part' && n.className === 'parity-scb-part-row');
  assert.ok(xssRow);
  assert.match(xssRow.children[0].textContent, /<img src=x onerror=alert\(1\)>/);

  // Tab switching
  const tabRe = panel.el.queryOne((n) => n.getAttribute('data-scb-tab') === 're');
  const tabCompare = panel.el.queryOne((n) => n.getAttribute('data-scb-tab') === 'compare');
  const tabBp = panel.el.queryOne((n) => n.getAttribute('data-scb-tab') === 'blueprints');
  const paneRe = panel.el.queryOne((n) => n.getAttribute('data-scb-panel') === 're');
  const paneCompare = panel.el.queryOne((n) => n.getAttribute('data-scb-panel') === 'compare');
  const paneBp = panel.el.queryOne((n) => n.getAttribute('data-scb-panel') === 'blueprints');

  assert.equal(paneRe.hidden, false);
  assert.equal(paneCompare.hidden, true);
  tabCompare.dispatchEvent('click');
  assert.equal(paneCompare.hidden, false);
  assert.equal(paneRe.hidden, true);

  // Part Compare dropdown change & diff badges (+/-)
  const selectA = panel.el.queryOne((n) => n.getAttribute('data-scb-control') === 'compare-a');
  const selectB = panel.el.queryOne((n) => n.getAttribute('data-scb-control') === 'compare-b');
  selectA.value = 'wpn_borstel_a';
  selectB.value = 'wpn_borstel_b';
  selectB.dispatchEvent('change');
  const posBadge = panel.el.queryOne((n) => n.getAttribute('data-diff-sign') === 'pos');
  const negBadge = panel.el.queryOne((n) => n.getAttribute('data-diff-sign') === 'neg');
  assert.ok(posBadge && posBadge.textContent.startsWith('+'));
  assert.ok(negBadge && negBadge.textContent.startsWith('-'));

  // Chassis Blueprints tab
  tabBp.dispatchEvent('click');
  assert.equal(paneBp.hidden, false);
  const ytBtn = panel.el.queryOne((n) => n.getAttribute('data-scb-blueprint') === 'bp_yt1300');
  assert.ok(ytBtn);
  ytBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().blueprints.selectedId, 'bp_yt1300');
  const missingCert = panel.el.queryOne((n) => n.getAttribute('data-cert-met') === 'false');
  assert.ok(missingCert);

  // Back to RE Workbench: toggle 2 weapon bits, change level, combine
  tabRe.dispatchEvent('click');
  const levelSelect = panel.el.queryOne((n) => n.getAttribute('data-scb-control') === 're-level');
  levelSelect.value = '2';
  levelSelect.dispatchEvent('change');
  assert.equal(rt.getSnapshot().re.level, 2);

  levelSelect.value = '1';
  levelSelect.dispatchEvent('change');
  const toggleA = panel.el.queryOne((n) => n.getAttribute('data-scb-action') === 'toggle-re' && n.getAttribute('data-part-id') === 'wpn_borstel_a');
  toggleA.dispatchEvent('click');
  const toggleB = panel.el.queryOne((n) => n.getAttribute('data-scb-action') === 'toggle-re' && n.getAttribute('data-part-id') === 'wpn_borstel_b');
  toggleB.dispatchEvent('click');

  const combineBtn = panel.el.queryOne((n) => n.getAttribute('data-scb-action') === 'combine');
  assert.equal(combineBtn.disabled, false);
  combineBtn.dispatchEvent('click');
  assert.equal(rt.getSnapshot().re.totalCombines, 1);

  // Idempotent destroy
  panel.destroy();
  panel.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(tabRe.listenerCount('click'), 0);
  assert.equal(combineBtn.listenerCount('click'), 0);
  assert.equal(selectA.listenerCount('change'), 0);

  // Post-destroy mutations do not throw or re-attach
  rt.setReLevel(4);
  panel.update(rt.getSnapshot());
  assert.equal(container.children.length, 0);
});

test('static security, zero-Node-dep, host-path, and branding checks pass for all 3 new files', () => {
  const runtimeSrc = readFileSync(join(REPO_ROOT, 'lib/parity/live-space-chassis-blueprints.js'), 'utf8');
  const uiSrc = readFileSync(join(REPO_ROOT, 'public/parity-space-chassis-blueprints.js'), 'utf8');
  const testSrc = readFileSync(join(REPO_ROOT, 'test/parity-live-space-chassis-blueprints.test.js'), 'utf8');

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.equal(uiSrc.includes(sink), false, `UI panel must not contain ${sink}`);
    assert.equal(runtimeSrc.includes(sink), false, `Runtime module must not contain ${sink}`);
  }

  for (const [label, src] of [['runtime', runtimeSrc], ['ui', uiSrc]]) {
    assert.equal(/['"]node:/.test(src), false, `${label} must not import node:* modules`);
    assert.equal(/\bBuffer\b/.test(src), false, `${label} must not reference Buffer`);
  }

  const hostPathRe = new RegExp(`(?:${'/ho' + 'me/'}|${'/mn' + 't/'}|${'/Us' + 'ers/'})[A-Za-z0-9_-]+`, 'i');
  const forbiddenBrandRe = new RegExp('leg' + 'ends', 'i');
  for (const [label, src] of [['runtime', runtimeSrc], ['ui', uiSrc], ['test', testSrc]]) {
    assert.equal(hostPathRe.test(src), false, `${label} must not contain host path`);
    assert.equal(forbiddenBrandRe.test(src), false, `${label} must not contain forbidden branding term`);
  }
  assert.equal(/\bMath\.random\s*\(/.test(testSrc), false, 'test must be deterministic (no Math.random)');
});
